
from flask import Flask
from flask_cors import CORS

from app.routes.usuarios import usuarios_bp


def create_app():
    app = Flask(__name__)

    # Permite comunicação com o frontend durante o desenvolvimento
    CORS(app, resources={
        r"/api/*": {
            "origins": [
                "http://127.0.0.1:5500",
                "http://localhost:5500",
                "http://127.0.0.1:5502"
            ]
        }
    })

    # Registra as rotas
    app.register_blueprint(usuarios_bp)

    @app.route("/api/status", methods=["GET"])
    def status():
        return {
            "mensagem": "Backend da Arino Imóveis funcionando!"
        }, 200

    return app
