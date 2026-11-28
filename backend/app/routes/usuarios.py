
from flask import Blueprint, request, jsonify
from werkzeug.security import generate_password_hash
from mysql.connector.errors import IntegrityError

from app.database.connection import conectar


# Cria o grupo de rotas de usuários
usuarios_bp = Blueprint("usuarios", __name__)


@usuarios_bp.route("/api/usuarios", methods=["POST"])
def cadastrar_usuario():

    # Recebe os dados enviados pelo JavaScript
    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400

    nome = dados.get("nome")
    email = dados.get("email")
    senha = dados.get("senha")

    # Verifica os tipos e a existência dos campos
    if not all(isinstance(valor, str) for valor in [nome, email, senha]):
        return jsonify({"erro": "Preencha todos os campos corretamente."}), 400

    nome = nome.strip()
    email = email.strip().lower()

    if not nome or not email or not senha:
        return jsonify({"erro": "Preencha todos os campos."}), 400

    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400

    # Estabelece conexão com o banco
    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Não foi possível conectar ao banco de dados."}), 503

    cursor = None

    try:
        cursor = conexao.cursor()

        # Gera o hash da senha
        senha_hash = generate_password_hash(senha)

        # Insere o usuário no banco
        comando = """
            INSERT INTO tbl_usuarios
            (nome_usuario, email_usuario, senha_hash)
            VALUES (%s, %s, %s)
        """

        cursor.execute(comando, (nome, email, senha_hash))

        conexao.commit()

        return jsonify({
            "mensagem": "Cadastro realizado com sucesso!"
        }), 201

    except IntegrityError:
        conexao.rollback()

        return jsonify({
            "erro": "Este e-mail já está cadastrado."
        }), 409

    except Exception as erro:
        conexao.rollback()
        print("Erro ao cadastrar usuário:", erro)

        return jsonify({
            "erro": "Ocorreu um erro ao realizar o cadastro."
        }), 500

    finally:
        if cursor is not None:
            cursor.close()

        conexao.close()
