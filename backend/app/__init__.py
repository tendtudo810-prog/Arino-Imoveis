
import hmac
import os
from time import perf_counter
from uuid import uuid4

from flask import Flask, g, request
from flask_cors import CORS

from app.database.connection import conectar, cursor_com_tempo, fechar_recursos
from app.services.diagnosticos import log_exception_safely
from app.routes.imoveis import imoveis_bp
from app.routes.usuarios import usuarios_bp
from app.routes.auth import auth_bp


def create_app():
    app = Flask(__name__)

    app.config["MAX_CONTENT_LENGTH"] = 410 * 1024 * 1024

    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": [
                    "http://127.0.0.1:5500",
                    "http://localhost:5500",
                    "http://127.0.0.1:5502",
                    "https://www.arinoimoveis.com.br",
                    "https://arinoimoveis.com.br"
                ]
            }
        },
        supports_credentials=True
    )

    app.register_blueprint(usuarios_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(imoveis_bp)

    @app.before_request
    def iniciar_medicao_requisicao():
        g.arino_request_id = uuid4().hex
        g.arino_request_started_at = perf_counter()

    @app.after_request
    def registrar_tempo_total_requisicao(resposta):
        request_id = g.arino_request_id
        endpoint = request.endpoint or "unknown"
        duracao_ms = (perf_counter() - g.arino_request_started_at) * 1000
        resposta.headers["X-Request-ID"] = request_id
        print(
            "[request-performance] event=request_complete "
            f"request_id={request_id} method={request.method} "
            f"endpoint={endpoint} status={resposta.status_code} "
            f"duration_ms={duracao_ms:.2f}"
        )
        return resposta

    @app.after_request
    def renovar_cookie_de_sessao(resposta):
        sessao_cookie = getattr(g, "arino_auth_cookie", None)

        if sessao_cookie:
            from app.routes.auth import configurar_cookie

            token, tipo_conta = sessao_cookie
            configurar_cookie(resposta, token, tipo_conta)

        return resposta

    @app.route("/", methods=["GET"])
    def home():
        return {
            "mensagem": "API da Arino Imóveis está online!"
        }, 200

    @app.route("/api/status", methods=["GET"])
    def status():
        return {
            "mensagem": "Backend da Arino Imóveis funcionando!"
        }, 200

    @app.route("/api/health", methods=["GET"])
    def health():
        conexao = conectar()

        if conexao is None:
            return {
                "api": "online",
                "database": "offline"
            }, 503

        cursor = None
        try:
            cursor = cursor_com_tempo(conexao)
            token_esperado = os.environ.get("ARINO_DB_DIAGNOSTIC_TOKEN")
            token_recebido = request.headers.get(
                "X-Arino-DB-Diagnostic-Token",
                ""
            )
            if token_esperado and token_recebido and hmac.compare_digest(
                token_esperado.encode("utf-8"),
                token_recebido.encode("utf-8")
            ):
                try:
                    cursor.execute(
                        """
                        SELECT
                            DATABASE() AS database_name,
                            @@hostname AS hostname,
                            VERSION() AS version,
                            CONNECTION_ID() AS connection_id
                        """
                    )
                    banco, hostname, versao, connection_id = cursor.fetchone()
                    resposta = {
                        "api": "online",
                        "database": "online",
                        "database_name": banco,
                        "hostname": hostname,
                        "version": versao,
                        "connection_id": connection_id
                    }

                    try:
                        cursor.execute("SHOW TABLES")
                        resposta["database_tables"] = [
                            linha[0] for linha in cursor.fetchall()
                        ]
                    except Exception as erro:
                        app.logger.warning(
                            "Falha ao listar tabelas do banco "
                            "tipo=%s",
                            type(erro).__name__
                        )

                    return resposta, 200
                except Exception as erro:
                    app.logger.warning(
                        "Falha no diagnóstico detalhado do banco "
                        "tipo=%s",
                        type(erro).__name__
                    )

            cursor.execute("SELECT DATABASE()")
            banco = cursor.fetchone()[0]
            return {
                "api": "online",
                "database": "online",
                "database_name": banco
            }, 200

        except Exception as erro:
            log_exception_safely(
                app.logger,
                "Falha no teste de conexão com o banco",
                erro
            )
            return {
                "api": "online",
                "database": "offline"
            }, 503

        finally:
            fechar_recursos(conexao, cursor)

    return app
