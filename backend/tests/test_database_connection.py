import io
import os
import sys
import threading
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

from flask import g
from mysql.connector.errors import PoolError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import connection as database
import app as application


class DatabaseConnectionTests(unittest.TestCase):
    def test_default_pool_matches_gunicorn_thread_capacity(self):
        with patch.dict(os.environ, {}, clear=True):
            configuration = database._obter_configuracao_pool()

        self.assertEqual(configuration["pool_size"], 4)

    def test_connections_reuse_configured_pool_and_return_leases(self):
        class FakeLease:
            def __init__(self, pool):
                self.pool = pool

            def close(self):
                self.pool.returned += 1

        class FakePool:
            def __init__(self, **options):
                self.options = options
                self.acquired = 0
                self.returned = 0

            def get_connection(self):
                self.acquired += 1
                return FakeLease(self)

        output = io.StringIO()
        with (
            patch.object(database, "_connection_pool", None),
            patch.dict(os.environ, {
                "DATABASE_URL": "mysql://test_user:test_password@test-db/arino_test",
                "DB_SSL_CA": "",
                "DB_SSL_ENABLED": "false",
                "DB_POOL_SIZE": "2",
            }),
            patch.object(database, "_obter_parametros_conexao", return_value={
                "host": "test-db",
                "port": 3306,
                "database": "arino_test",
                "user": "test_user",
                "password": "test_password",
            }),
            patch.object(
                database,
                "MySQLConnectionPool",
                side_effect=FakePool
            ) as pool_factory,
            redirect_stdout(output),
        ):
            with application.create_app().test_request_context("/api/health"):
                g.arino_request_id = "pool-test-request"
                first = database.conectar()
                first.close()
                second = database.conectar()
                second.close()

            pool_factory.assert_called_once()
            pool = database._connection_pool
            self.assertEqual(pool.acquired, 2)
            self.assertEqual(pool.returned, 2)
            self.assertEqual(pool.options["pool_size"], 2)
            self.assertTrue(pool.options["pool_reset_session"])
            self.assertTrue(pool.options["use_pure"])
            self.assertEqual(pool.options["connection_timeout"], 10)
            self.assertEqual(pool.options["read_timeout"], 10)
            self.assertEqual(pool.options["write_timeout"], 10)
            self.assertNotIn("ssl_verify_cert", pool.options)
            self.assertNotIn("ssl_verify_identity", pool.options)

        self.assertIn("event=pool_init", output.getvalue())
        self.assertIn("event=pool_init request_id=pool-test-request", output.getvalue())
        self.assertEqual(output.getvalue().count("event=pool_acquire"), 2)
        self.assertEqual(output.getvalue().count("request_id=pool-test-request"), 3)

    def test_two_concurrent_acquisitions_share_available_pool(self):
        class FakeLease:
            def __init__(self, pool):
                self.pool = pool

            def close(self):
                with self.pool.lock:
                    self.pool.available += 1

        class FakePool:
            def __init__(self):
                self.available = 2
                self.lock = threading.Lock()
                self.acquired = 0

            def get_connection(self):
                with self.lock:
                    if self.available == 0:
                        raise PoolError("pool exhausted")
                    self.available -= 1
                    self.acquired += 1
                    return FakeLease(self)

        pool = FakePool()
        barrier = threading.Barrier(2)
        results = []

        def worker():
            barrier.wait()
            connection = database.conectar()
            if connection is not None:
                results.append(connection)
                connection.close()

        with (
            patch.object(database, "_obter_pool", return_value=pool),
            patch.dict(os.environ, {
                "DB_POOL_ACQUIRE_TIMEOUT": "1",
                "DB_POOL_RETRY_INTERVAL": "0.01",
            }),
        ):
            threads = [
                threading.Thread(target=worker),
                threading.Thread(target=worker),
            ]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()

        self.assertEqual(pool.acquired, 2)
        self.assertEqual(len(results), 2)
        self.assertEqual(pool.available, 2)

    def test_pool_exhaustion_times_out_and_is_logged_without_message(self):
        class ExhaustedPool:
            def get_connection(self):
                raise PoolError("pool exhausted")

        output = io.StringIO()
        with (
            patch.object(database, "_obter_pool", return_value=ExhaustedPool()),
            patch.dict(os.environ, {
                "DB_POOL_ACQUIRE_TIMEOUT": "0.02",
                "DB_POOL_RETRY_INTERVAL": "0.005",
            }),
            redirect_stdout(output),
        ):
            connection = database.conectar()

        self.assertIsNone(connection)
        self.assertIn("event=pool_acquire", output.getvalue())
        self.assertIn("tipo=PoolError", output.getvalue())
        self.assertIn("result=timeout", output.getvalue())
        self.assertNotIn("pool exhausted", output.getvalue())

    def test_tls_configuration_is_explicit_and_verifies_certificates(self):
        parametros = {}
        with patch.dict(os.environ, {
            "DB_SSL_ENABLED": "true",
            "DB_SSL_CA": "certificates/ca.pem",
        }):
            database._configurar_tls(parametros)

        self.assertIn("ssl_ca", parametros)
        self.assertTrue(parametros["ssl_verify_cert"])
        self.assertTrue(parametros["ssl_verify_identity"])

    def test_tls_configuration_can_be_disabled_for_local_mysql(self):
        parametros = {}
        with patch.dict(os.environ, {
            "DB_SSL_ENABLED": "false",
            "DB_SSL_CA": "",
        }):
            database._configurar_tls(parametros)

        self.assertNotIn("ssl_ca", parametros)
        self.assertNotIn("ssl_verify_cert", parametros)
        self.assertNotIn("ssl_verify_identity", parametros)

    def test_connection_is_closed_even_if_cursor_close_raises(self):
        cursor = Mock()
        cursor.close.side_effect = RuntimeError("cursor close failed")
        connection = Mock()
        output = io.StringIO()

        with redirect_stdout(output):
            with self.assertRaisesRegex(RuntimeError, "business operation failed"):
                try:
                    raise RuntimeError("business operation failed")
                finally:
                    database.fechar_recursos(connection, cursor)

        connection.close.assert_called_once_with()
        cursor.close.assert_called_once_with()
        self.assertIn("event=cursor_close", output.getvalue())
        self.assertIn("tipo=RuntimeError", output.getvalue())

    def test_connection_close_failure_does_not_escape_cleanup(self):
        cursor = Mock()
        connection = Mock()
        connection.close.side_effect = RuntimeError("connection close failed")
        output = io.StringIO()

        with redirect_stdout(output):
            database.fechar_recursos(connection, cursor)

        connection.close.assert_called_once_with()
        cursor.close.assert_called_once_with()
        self.assertIn("event=connection_close", output.getvalue())
        self.assertIn("tipo=RuntimeError", output.getvalue())

    def test_sql_timing_logs_endpoint_without_query_parameters(self):
        raw_cursor = Mock()
        measured_cursor = database.CursorMedido(
            raw_cursor,
            "usuarios.listar_favoritos"
        )
        output = io.StringIO()

        with redirect_stdout(output):
            measured_cursor.execute(
                "SELECT * FROM tbl_usuarios WHERE email = %s",
                ("private@example.test",),
            )
            measured_cursor.fetchall()

        raw_cursor.execute.assert_called_once()
        self.assertIn("endpoint=usuarios.listar_favoritos", output.getvalue())
        self.assertIn("event=sql", output.getvalue())
        self.assertIn("event=sql_fetch", output.getvalue())
        self.assertNotIn("private@example.test", output.getvalue())

    def test_request_id_correlates_database_and_total_request_events(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        connection.cursor.return_value = raw_cursor
        output = io.StringIO()

        with (
            patch.object(application, "conectar", return_value=connection),
            redirect_stdout(output),
        ):
            response = app.test_client().get(
                "/api/health?private=private@example.test"
            )

        request_id = response.headers["X-Request-ID"]
        log_output = output.getvalue()
        self.assertRegex(request_id, r"^[0-9a-f]{32}$")
        self.assertEqual(response.status_code, 200)
        for evento in (
            "sql",
            "sql_fetch",
            "cursor_close",
            "pool_release",
            "request_complete",
        ):
            self.assertIn(f"event={evento} request_id={request_id}", log_output)
        self.assertIn("includes_reset_session=true", log_output)
        self.assertNotIn("private@example.test", log_output)
        self.assertNotIn("SELECT DATABASE()", log_output)

    def test_health_hostname_diagnostic_requires_matching_token(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = (
            "arino_test",
            "tidb-node",
            "TiDB-v8.5.0",
            48291,
        )
        raw_cursor.fetchall.return_value = [
            ("tbl_imoveis",),
            ("tbl_usuarios",),
        ]
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": "expected"}),
        ):
            response = app.test_client().get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": "expected"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
            "hostname": "tidb-node",
            "version": "TiDB-v8.5.0",
            "connection_id": 48291,
            "database_tables": ["tbl_imoveis", "tbl_usuarios"],
        })
        self.assertNotIn("expected", response.get_data(as_text=True))
        self.assertEqual(raw_cursor.execute.call_args_list, [
            unittest.mock.call(
                """
                        SELECT
                            DATABASE() AS database_name,
                            @@hostname AS hostname,
                            VERSION() AS version,
                            CONNECTION_ID() AS connection_id
                        """
            ),
            unittest.mock.call("SHOW TABLES"),
        ])
        raw_cursor.fetchall.assert_called_once_with()
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_hostname_diagnostic_is_skipped_without_valid_token(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": "expected"}),
        ):
            response = app.test_client().get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": "incorrect"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
        })
        raw_cursor.execute.assert_called_once_with("SELECT DATABASE()")
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_hostname_diagnostic_is_skipped_without_header(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": "expected"}),
        ):
            response = app.test_client().get("/api/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
        })
        raw_cursor.execute.assert_called_once_with("SELECT DATABASE()")
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_hostname_diagnostic_skips_without_configured_token(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": ""}),
        ):
            response = app.test_client().get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": "expected"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
        })
        raw_cursor.execute.assert_called_once_with("SELECT DATABASE()")
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_hostname_diagnostic_token_is_not_logged(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        token = "diagnostic-token-must-not-appear-in-logs"
        raw_cursor.execute.side_effect = [RuntimeError(token), None]
        connection.cursor.return_value = raw_cursor
        output = io.StringIO()

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": token}),
            redirect_stdout(output),
            self.assertLogs(app.logger, level="WARNING") as captured_logs,
        ):
            response = app.test_client().get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": token},
            )

        self.assertEqual(response.status_code, 200)
        self.assertNotIn(token, response.get_data(as_text=True))
        self.assertNotIn(token, "\n".join(captured_logs.output))
        self.assertNotIn(token, output.getvalue())
        self.assertEqual(raw_cursor.execute.call_count, 2)
        self.assertEqual(
            raw_cursor.execute.call_args_list[1],
            unittest.mock.call("SELECT DATABASE()"),
        )
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_hostname_query_failure_preserves_healthy_response(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = ("arino_test",)
        raw_cursor.execute.side_effect = [
            RuntimeError("diagnostic query failed"),
            None,
        ]
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": "expected"}),
            app.test_client() as client,
        ):
            response = client.get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": "expected"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
        })
        self.assertEqual(raw_cursor.execute.call_count, 2)
        self.assertEqual(
            raw_cursor.execute.call_args_list[1],
            unittest.mock.call("SELECT DATABASE()"),
        )
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_health_table_listing_failure_preserves_healthy_response(self):
        app = application.create_app()
        connection = Mock()
        raw_cursor = Mock()
        raw_cursor.fetchone.return_value = (
            "arino_test",
            "tidb-node",
            "TiDB-v8.5.0",
            48291,
        )
        error_message = "table listing failure detail"
        raw_cursor.fetchall.side_effect = RuntimeError(error_message)
        connection.cursor.return_value = raw_cursor

        with (
            patch.object(application, "conectar", return_value=connection),
            patch.dict(os.environ, {"ARINO_DB_DIAGNOSTIC_TOKEN": "expected"}),
            self.assertLogs(app.logger, level="WARNING") as logs,
        ):
            response = app.test_client().get(
                "/api/health",
                headers={"X-Arino-DB-Diagnostic-Token": "expected"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {
            "api": "online",
            "database": "online",
            "database_name": "arino_test",
            "hostname": "tidb-node",
            "version": "TiDB-v8.5.0",
            "connection_id": 48291,
        })
        self.assertEqual(raw_cursor.execute.call_count, 2)
        raw_cursor.execute.assert_any_call("SHOW TABLES")
        self.assertIn("tipo=RuntimeError", "\n".join(logs.output))
        self.assertNotIn(error_message, "\n".join(logs.output))
        connection.close.assert_called_once_with()
        raw_cursor.close.assert_called_once_with()

    def test_sql_timing_preserves_execution_errors(self):
        raw_cursor = Mock()
        raw_cursor.execute.side_effect = RuntimeError("query failed")
        measured_cursor = database.CursorMedido(raw_cursor, "test.route")
        output = io.StringIO()

        with redirect_stdout(output):
            with self.assertRaisesRegex(RuntimeError, "query failed"):
                measured_cursor.execute("SELECT 1")

        self.assertIn("result=erro", output.getvalue())


if __name__ == "__main__":
    unittest.main()
