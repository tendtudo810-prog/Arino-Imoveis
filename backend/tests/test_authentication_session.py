import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.services.autenticacao as autenticacao


class FakeConnection:
    def __init__(self):
        self.commits = 0
        self.rollbacks = 0

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


class FakeCursor:
    def __init__(self, session):
        self.session = session
        self.queries = []

    def execute(self, query, parameters=()):
        self.queries.append((query, parameters))

    def fetchone(self):
        return self.session


def customer_session(seconds_remaining):
    return {
        "id_sessao": 12,
        "id_usuario": 34,
        "id_administrador": None,
        "expira_em_timestamp": 1_800_000_000,
        "proxima_expiracao_usuario": 1_900_000_000,
        "segundos_ate_expiracao": seconds_remaining,
        "requer_renovacao_administrador": 0,
        "nome_usuario": "Cliente",
        "email_usuario": "cliente@example.test",
        "telefone_usuario": None,
        "status_usuario": "ativo",
        "nome_administrador": None,
        "email_administrador": None,
        "status_administrador": None,
    }


class AuthenticationSessionTests(unittest.TestCase):
    def run_session(self, session):
        connection = FakeConnection()
        cursor = FakeCursor(session)
        with (
            patch.object(autenticacao, "conectar", return_value=connection),
            patch.object(autenticacao, "cursor_com_tempo", return_value=cursor),
            patch.object(autenticacao, "fechar_recursos") as close_resources,
        ):
            result = autenticacao.obter_sessao("opaque-test-token")
        close_resources.assert_called_once_with(connection, cursor)
        return result, connection, cursor

    def test_active_customer_session_does_not_write_until_renewal_window(self):
        result, connection, cursor = self.run_session(
            customer_session(20 * 24 * 60 * 60)
        )

        self.assertEqual(result["expira_em"], 1_800_000_000)
        self.assertEqual(len(cursor.queries), 1)
        self.assertEqual(connection.commits, 0)
        self.assertEqual(connection.rollbacks, 0)

    def test_customer_session_is_renewed_inside_renewal_window(self):
        result, connection, cursor = self.run_session(
            customer_session(10 * 24 * 60 * 60)
        )

        self.assertEqual(result["expira_em"], 1_900_000_000)
        self.assertEqual(len(cursor.queries), 2)
        self.assertIn("DATE_ADD(NOW(), INTERVAL 30 DAY)", cursor.queries[1][0])
        self.assertEqual(cursor.queries[1][1], (12,))
        self.assertEqual(connection.commits, 1)

    def test_nonexpiring_admin_session_does_not_write_on_validation(self):
        admin = {
            "id_sessao": 56,
            "id_usuario": None,
            "id_administrador": 78,
            "expira_em_timestamp": None,
            "proxima_expiracao_usuario": None,
            "segundos_ate_expiracao": None,
            "requer_renovacao_administrador": 0,
            "nome_usuario": None,
            "email_usuario": None,
            "telefone_usuario": None,
            "status_usuario": None,
            "nome_administrador": "Admin",
            "email_administrador": "admin@example.test",
            "status_administrador": "ativo",
        }

        result, connection, cursor = self.run_session(admin)

        self.assertEqual(result["tipo_conta"], "administrador")
        self.assertEqual(len(cursor.queries), 1)
        self.assertEqual(connection.commits, 0)
