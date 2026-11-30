
from flask import Flask
from flask_cors import CORS

from app.routes.imoveis import imoveis_bp
from app.routes.usuarios import usuarios_bp
from app.routes.auth import auth_bp


def create_app():
    app = Flask(__name__)

    # Limite total de envio: 410 MB
    app.config["MAX_CONTENT_LENGTH"] = 410 * 1024 * 1024

    # Permite a comunicação com o frontend e o envio de cookies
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

    # Registra os grupos de rotas
    app.register_blueprint(usuarios_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(imoveis_bp)

    # Rota principal para o Health Check
    @app.route("/", methods=["GET"])
    def home():
        return {
            "mensagem": "API da Arino Imóveis está online!"
        }, 200

    # Verificação de status da API
    @app.route("/api/status", methods=["GET"])
    def status():
        return {
            "mensagem": "Backend da Arino Imóveis funcionando!"
        }, 200

    return app
