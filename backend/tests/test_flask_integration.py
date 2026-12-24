"""Real Flask + MySQL/TiDB integration tests. Never falls back to backend/.env."""
import os
import re
import unittest
import uuid
from urllib.parse import unquote, urlsplit


def _parse_mysql_url(value):
    parsed = urlsplit(value or "")
    if parsed.scheme.lower() != "mysql" or not parsed.hostname or not parsed.path.strip("/"):
        raise RuntimeError("ARINO_TEST_DATABASE_URL precisa ser uma URL mysql:// completa.")
    return parsed.hostname.lower(), parsed.port or 3306, unquote(parsed.path.strip("/"))


def setUpModule():
    test_url = os.environ.get("ARINO_TEST_DATABASE_URL", "").strip()
    if not test_url:
        raise RuntimeError(
            "Teste integrado bloqueado: configure ARINO_TEST_DATABASE_URL para um schema isolado terminado em _test (ou iniciado por test_)."
        )
    test_host, test_port, test_schema = _parse_mysql_url(test_url)
    if not re.fullmatch(r"(?:test_[A-Za-z0-9_]+|[A-Za-z0-9_]+_test)", test_schema, re.I):
        raise RuntimeError("Por segurança, o schema de teste deve começar por test_ ou terminar em _test.")
    if test_schema.lower() in {"imoveis_arino", "arino_imoveis"}:
        raise RuntimeError("O schema informado corresponde ao banco de produção conhecido; testes recusados.")

    production_urls = [os.environ.get("DATABASE_URL", "")]
    production_hosts = set()
    env_path = os.path.join(os.path.dirname(__file__), "..", ".env")
    dotenv_values = {}
    try:
        with open(os.path.abspath(env_path), encoding="utf-8") as env_file:
            for line in env_file:
                match = re.match(r"\s*(DATABASE_URL|DB_HOST|DB_PORT|DB_NAME)\s*=\s*(['\"]?)(.*?)\2\s*(?:#.*)?$", line)
                if match:
                    dotenv_values[match.group(1)] = match.group(3).strip()
                    if match.group(1) == "DATABASE_URL":
                        production_urls.append(match.group(3).strip())
    except FileNotFoundError:
        pass
    configured_db_host = os.environ.get("DB_HOST") or dotenv_values.get("DB_HOST")
    configured_db_port = os.environ.get("DB_PORT") or dotenv_values.get("DB_PORT") or "3306"
    if configured_db_host:
        production_hosts.add((configured_db_host.lower(), int(configured_db_port)))
    for value in production_urls:
        if value:
            try:
                production_destination = _parse_mysql_url(value)
                if production_destination == (test_host, test_port, test_schema):
                    raise RuntimeError("ARINO_TEST_DATABASE_URL aponta para o mesmo destino de DATABASE_URL; testes recusados.")
                production_hosts.add(production_destination[:2])
            except RuntimeError as error:
                if "aponta para o mesmo" in str(error):
                    raise
                # Ignore malformed/non-MySQL production values; the test URL remains explicit.
    if (test_host, test_port) in production_hosts:
        raise RuntimeError("ARINO_TEST_DATABASE_URL usa o host/porta configurado para a aplicação; use uma instância MySQL/TiDB isolada.")

    # Prevent the connection module's dotenv loader from selecting regular app credentials.
    os.environ["DATABASE_URL"] = test_url
    os.environ.pop("DB_HOST", None)
    os.environ.pop("DB_PORT", None)
    os.environ.pop("DB_NAME", None)
    os.environ.pop("DB_USER", None)
    os.environ.pop("DB_PASSWORD", None)

    try:
        import sys
        sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
        from app import create_app
        from app.database.connection import conectar
        from app.routes.auth import gerar_hash
        from app.services.autenticacao import EXPIRACAO_ADMINISTRADOR
        from werkzeug.security import generate_password_hash
    except ImportError as error:
        raise RuntimeError(f"Dependência do backend ausente: {error}. Instale backend/requirements.txt.") from error

    globals().update({
        "create_app": create_app,
        "conectar": conectar,
        "gerar_hash": gerar_hash,
        "EXPIRACAO_ADMINISTRADOR": EXPIRACAO_ADMINISTRADOR,
        "generate_password_hash": generate_password_hash,
        "TEST_SCHEMA": test_schema,
    })


def _connection():
    connection = conectar()
    if connection is None:
        raise RuntimeError("Não foi possível conectar a ARINO_TEST_DATABASE_URL.")
    return connection


class FlaskAuthFavoritesIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("SELECT VERSION()")
            cls.db_version = cursor.fetchone()[0]
            cursor.execute("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")
            tables = {row[0] for row in cursor.fetchall()}
            required = {"tbl_usuarios", "tbl_administradores", "tbl_sessoes", "tbl_imoveis", "tbl_favoritos"}
            missing = required - tables
            if missing:
                raise RuntimeError("Schema de teste incompleto; faltam: " + ", ".join(sorted(missing)))
            cls._verify_favorites_schema(cursor)
            cls.property_id = os.environ.get("ARINO_TEST_PROPERTY_ID", "")
            if not cls.property_id.isdigit():
                raise RuntimeError("Configure ARINO_TEST_PROPERTY_ID para um imóvel descartável/publicado existente no banco de teste.")
            cursor.execute(
                "SELECT id_imovel FROM tbl_imoveis WHERE id_imovel = %s AND status_imovel = 'disponivel' AND status_publicacao = 'publicado'",
                (int(cls.property_id),),
            )
            if cursor.fetchone() is None:
                raise RuntimeError("ARINO_TEST_PROPERTY_ID não corresponde a imóvel disponível e publicado no schema de teste.")
        finally:
            cursor.close()
            connection.close()

    @classmethod
    def _verify_favorites_schema(cls, cursor):
        cursor.execute("""SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY
                          FROM information_schema.COLUMNS
                          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('tbl_usuarios','tbl_imoveis','tbl_favoritos')""")
        columns = {(r[0], r[1]): r[2:] for r in cursor.fetchall()}
        user_col = columns.get(("tbl_usuarios", "id_usuario"))
        property_col = columns.get(("tbl_imoveis", "id_imovel"))
        fav_user = columns.get(("tbl_favoritos", "id_usuario"))
        fav_property = columns.get(("tbl_favoritos", "id_imovel"))
        if not all((user_col, property_col, fav_user, fav_property)):
            raise RuntimeError("Não foi possível validar as colunas de tbl_favoritos e suas tabelas pai.")
        if user_col[1] != "NO" or user_col[2] not in ("PRI", "UNI"):
            raise RuntimeError("tbl_usuarios.id_usuario não é chave única NOT NULL.")
        if property_col[1] != "NO" or property_col[2] not in ("PRI", "UNI"):
            raise RuntimeError("tbl_imoveis.id_imovel não é chave única NOT NULL.")
        if user_col[0].lower() != fav_user[0].lower() or property_col[0].lower() != fav_property[0].lower():
            raise RuntimeError("Tipos de tbl_favoritos não correspondem exatamente às chaves referenciadas.")
        if fav_user[1] != "NO" or fav_property[1] != "NO":
            raise RuntimeError("As duas colunas de tbl_favoritos precisam ser NOT NULL.")
        cursor.execute("""SELECT COLUMN_NAME, SEQ_IN_INDEX FROM information_schema.STATISTICS
                          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tbl_favoritos' AND INDEX_NAME = 'PRIMARY'
                          ORDER BY SEQ_IN_INDEX""")
        if cursor.fetchall() != [("id_usuario", 1), ("id_imovel", 2)]:
            raise RuntimeError("tbl_favoritos precisa da chave primária composta (id_usuario, id_imovel).")
        cursor.execute("""SELECT k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
                                 r.DELETE_RULE
                          FROM information_schema.KEY_COLUMN_USAGE k
                          JOIN information_schema.REFERENTIAL_CONSTRAINTS r
                            ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
                           AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
                          WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME = 'tbl_favoritos'
                            AND k.REFERENCED_TABLE_NAME IS NOT NULL""")
        foreign_keys = {(r[0], r[1], r[2], r[3].upper()) for r in cursor.fetchall()}
        expected = {
            ("id_usuario", "tbl_usuarios", "id_usuario", "CASCADE"),
            ("id_imovel", "tbl_imoveis", "id_imovel", "CASCADE"),
        }
        if not expected.issubset(foreign_keys):
            raise RuntimeError("As FKs de favoritos devem apontar às chaves corretas com ON DELETE CASCADE.")
        cursor.execute("SHOW CREATE TABLE tbl_favoritos")
        create_statement = str(cursor.fetchone()[1]).upper()
        if "FOREIGN KEY INVALID" in create_statement:
            raise RuntimeError("TiDB lista FKs inválidas/inativas em SHOW CREATE TABLE; ON DELETE CASCADE não está garantido.")
        version = str(cls.db_version)
        match = re.search(r"(?:TiDB-v|^)(\d+)\.(\d+)", version, re.I)
        if "tidb" in version.lower():
            if not match:
                raise RuntimeError(f"Não foi possível interpretar a versão TiDB retornada: {version!r}.")
            if (int(match.group(1)), int(match.group(2))) < (6, 6):
                raise RuntimeError(f"Versão TiDB {version} anterior ao suporte efetivo de FK; migração incompatível.")

    def setUp(self):
        self.app = create_app()
        self.app.config.update(TESTING=True)
        self.client = self.app.test_client()
        # Browser-like HTTPS origin so Secure cookies are actually sent back.
        self.client.environ_base["wsgi.url_scheme"] = "https"
        self.client.environ_base["HTTP_HOST"] = "www.arinoimoveis.com.br"
        self.email = f"itest-{uuid.uuid4().hex}@example.test"
        self.other_email = f"other-{uuid.uuid4().hex}@example.test"
        self.admin_email = f"admin-{uuid.uuid4().hex}@example.test"
        self.password = "Integracao!2026"
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("INSERT INTO tbl_usuarios (nome_usuario,email_usuario,senha_hash) VALUES (%s,%s,%s)",
                           ("Cliente Integração", self.email, generate_password_hash(self.password)))
            self.user_id = cursor.lastrowid
            cursor.execute("INSERT INTO tbl_usuarios (nome_usuario,email_usuario,senha_hash) VALUES (%s,%s,%s)",
                           ("Outro Cliente", self.other_email, generate_password_hash(self.password)))
            self.other_user_id = cursor.lastrowid
            cursor.execute("INSERT INTO tbl_administradores (nome_administrador,email_administrador,senha_hash,status_administrador,data_criacao) VALUES (%s,%s,%s,'ativo',NOW())",
                           ("Admin Integração", self.admin_email, generate_password_hash(self.password)))
            self.admin_id = cursor.lastrowid
            connection.commit()
        finally:
            cursor.close()
            connection.close()

    def tearDown(self):
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("DELETE FROM tbl_favoritos WHERE id_usuario = %s", (self.user_id,))
            cursor.execute("DELETE FROM tbl_favoritos WHERE id_usuario = %s", (self.other_user_id,))
            cursor.execute("DELETE FROM tbl_sessoes WHERE id_usuario = %s OR id_administrador = %s", (self.user_id, self.admin_id))
            cursor.execute("DELETE FROM tbl_sessoes WHERE id_usuario = %s", (self.other_user_id,))
            cursor.execute("DELETE FROM tbl_usuarios WHERE id_usuario = %s", (self.user_id,))
            cursor.execute("DELETE FROM tbl_usuarios WHERE id_usuario = %s", (self.other_user_id,))
            cursor.execute("DELETE FROM tbl_administradores WHERE id_administrador = %s", (self.admin_id,))
            connection.commit()
        finally:
            cursor.close()
            connection.close()

    def _login(self, email, password=None, origin="https://www.arinoimoveis.com.br"):
        return self.client.post("/api/auth/login", json={"email": email, "senha": password or self.password},
                                headers={"Origin": origin, "X-Forwarded-Proto": "https"})

    def _token(self):
        cookie = self.client.get_cookie("arino_session")
        self.assertIsNotNone(cookie)
        return cookie.value

    def _session_expiry(self):
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("SELECT expira_em FROM tbl_sessoes WHERE token_hash = %s", (gerar_hash(self._token()),))
            row = cursor.fetchone()
            self.assertIsNotNone(row)
            return row[0]
        finally:
            cursor.close()
            connection.close()

    def test_registration_login_me_cookie_cors_renewal_and_logout(self):
        self.client.post("/api/auth/logout")
        new_email = f"new-{uuid.uuid4().hex}@example.test"
        response = self.client.post("/api/usuarios", json={"nome": "Novo Cliente", "email": new_email, "senha": self.password},
                                   headers={"Origin": "https://www.arinoimoveis.com.br", "X-Forwarded-Proto": "https"})
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertIn("Access-Control-Allow-Credentials", response.headers)
        self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), "https://www.arinoimoveis.com.br")
        cookie_header = response.headers.get("Set-Cookie", "")
        self.assertIn("HttpOnly", cookie_header)
        self.assertIn("Secure", cookie_header)
        self.assertIn("SameSite=None", cookie_header)
        created_id = response.get_json()["usuario"]["id"]
        self.addCleanup(self._cleanup_registered_user, created_id, gerar_hash(self._token()))
        token_hash = gerar_hash(self._token())
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("SELECT id_usuario, id_administrador, token_hash, expira_em FROM tbl_sessoes WHERE token_hash = %s", (token_hash,))
            session_row = cursor.fetchone()
            self.assertEqual(session_row[0:3], (created_id, None, token_hash))
            cursor.execute("SELECT status_usuario, provedor_login, id_provedor_externo FROM tbl_usuarios WHERE id_usuario = %s", (created_id,))
            user_row = cursor.fetchone()
            self.assertEqual(user_row[0], "ativo")
            self.assertEqual(user_row[1], "local")
            self.assertIsNone(user_row[2])
        finally:
            cursor.close()
            connection.close()
        self.assertEqual(self.client.get("/api/auth/me", headers={"Origin": "https://www.arinoimoveis.com.br"}).status_code, 200)
        expiry_after_me = self._session_expiry()
        self.assertEqual(expiry_after_me, session_row[3])
        logout = self.client.post("/api/auth/logout", headers={"X-Forwarded-Proto": "https"})
        self.assertEqual(logout.status_code, 200)
        self.assertIn("Max-Age=0", logout.headers.get("Set-Cookie", ""))
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("SELECT expira_em <= NOW() FROM tbl_sessoes WHERE token_hash = %s", (token_hash,))
            self.assertEqual(cursor.fetchone()[0], 1)
            cursor.execute("DELETE FROM tbl_sessoes WHERE token_hash = %s", (token_hash,))
            cursor.execute("DELETE FROM tbl_usuarios WHERE id_usuario = %s", (created_id,))
            connection.commit()
        finally:
            cursor.close()
            connection.close()
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def _cleanup_registered_user(self, user_id, token_hash):
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("DELETE FROM tbl_sessoes WHERE token_hash = %s", (token_hash,))
            cursor.execute("DELETE FROM tbl_usuarios WHERE id_usuario = %s", (user_id,))
            connection.commit()
        finally:
            cursor.close()
            connection.close()

    def test_customer_login_session_expiry_and_invalid_session_401(self):
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self._login(self.email, "wrong-password").status_code, 401)
        response = self._login(self.email)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertTrue(response.headers.get("Set-Cookie", "").startswith("arino_session="))
        self.assertEqual(self.client.get("/api/auth/me").get_json()["tipo_conta"], "usuario")
        token_hash = gerar_hash(self._token())
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute(
                "UPDATE tbl_sessoes SET expira_em = DATE_ADD(NOW(), INTERVAL 10 DAY) WHERE token_hash = %s",
                (token_hash,),
            )
            connection.commit()
        finally:
            cursor.close()
            connection.close()
        initial = self._session_expiry()
        self.client.get("/api/auth/me")
        self.assertGreater(self._session_expiry(), initial)
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("UPDATE tbl_sessoes SET expira_em = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE token_hash = %s", (token_hash,))
            connection.commit()
        finally:
            cursor.close()
            connection.close()
        expired = self.client.get("/api/auth/me", headers={"X-Forwarded-Proto": "https"})
        self.assertEqual(expired.status_code, 401)
        self.assertIn("Max-Age=0", expired.headers.get("Set-Cookie", ""))

    def test_admin_status_session_persistence_and_admin_property_access(self):
        response = self._login(self.admin_email)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["tipo_conta"], "administrador")
        self.assertIn("Secure", response.headers.get("Set-Cookie", ""))
        token_hash = gerar_hash(self._token())
        session_expiry = self._session_expiry()
        self.assertEqual(str(session_expiry), str(EXPIRACAO_ADMINISTRADOR))
        me = self.client.get("/api/auth/me")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.get_json()["tipo_conta"], "administrador")
        self.assertEqual(self.client.get("/api/admin/imoveis").status_code, 200)
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("UPDATE tbl_administradores SET status_administrador = 'inativo' WHERE id_administrador = %s", (self.admin_id,))
            connection.commit()
        finally:
            cursor.close()
            connection.close()
        rejected = self.client.get("/api/auth/me")
        self.assertEqual(rejected.status_code, 401)
        connection = _connection()
        cursor = connection.cursor()
        try:
            cursor.execute("SELECT expira_em <= NOW() FROM tbl_sessoes WHERE token_hash = %s", (token_hash,))
            self.assertEqual(cursor.fetchone()[0], 1)
        finally:
            cursor.close()
            connection.close()
        self.assertEqual(self._login(self.admin_email).status_code, 401)

    def test_favorites_auth_isolation_idempotency_and_lifecycle(self):
        base = "/api/usuarios/me/favoritos"
        self.assertEqual(self.client.get(base).status_code, 401)
        self._login(self.admin_email)
        self.assertEqual(self.client.post(f"{base}/{self.property_id}").status_code, 403)
        self.client.post("/api/auth/logout")
        self._login(self.email)
        added = self.client.post(f"{base}/{self.property_id}")
        self.assertEqual(added.status_code, 201, added.get_json())
        self.assertTrue(self.client.get(f"{base}/{self.property_id}").get_json()["favoritado"])
        duplicate = self.client.post(f"{base}/{self.property_id}")
        self.assertIn(duplicate.status_code, (200, 201))
        listed = self.client.get(base)
        self.assertEqual(listed.status_code, 200)
        self.assertIn(int(self.property_id), [int(item["id"]) for item in listed.get_json()["favoritos"]])
        self.client.post("/api/auth/logout")
        self._login(self.other_email)
        self.assertFalse(self.client.get(f"{base}/{self.property_id}").get_json()["favoritado"])
        self.assertEqual(self.client.delete(f"{base}/{self.property_id}").status_code, 200)
        self.client.post("/api/auth/logout")
        self._login(self.email)
        self.assertTrue(self.client.get(f"{base}/{self.property_id}").get_json()["favoritado"])
        self.assertEqual(self.client.delete(f"{base}/{self.property_id}").status_code, 200)
        self.assertFalse(self.client.get(f"{base}/{self.property_id}").get_json()["favoritado"])

    def test_cors_rejects_unlisted_origin(self):
        response = self.client.options("/api/auth/me", headers={
            "Origin": "https://untrusted.example", "Access-Control-Request-Method": "GET",
        })
        self.assertNotEqual(response.headers.get("Access-Control-Allow-Origin"), "https://untrusted.example")


if __name__ == "__main__":
    unittest.main(verbosity=2)
