from flask import Blueprint, request, jsonify, make_response
from mysql.connector.errors import IntegrityError
from werkzeug.security import generate_password_hash

from app.database.connection import conectar
from app.routes.auth import NOME_COOKIE
from app.services.autenticacao import obter_sessao

usuarios_bp = Blueprint("usuarios", __name__)


def _sessao_usuario():
    sessao = obter_sessao(request.cookies.get(NOME_COOKIE))
    if sessao is None:
        return None, (jsonify({"erro": "Autenticação necessária."}), 401)
    if sessao.get("tipo_conta") != "usuario":
        return None, (jsonify({"erro": "Esta operação é exclusiva da conta de usuário."}), 403)
    return sessao, None


def _perfil(cursor, id_usuario):
    cursor.execute(
        """SELECT id_usuario AS id, nome_usuario AS nome,
                  email_usuario AS email, telefone_usuario AS telefone
           FROM tbl_usuarios WHERE id_usuario = %s""",
        (id_usuario,),
    )
    return cursor.fetchone()


def _resposta_autenticada(payload, status, sessao):
    payload["expira_em"] = sessao.get("expira_em")
    return make_response(jsonify(payload), status)


@usuarios_bp.route("/api/usuarios", methods=["POST"])
def cadastrar_usuario():
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400
    nome, email, senha = dados.get("nome"), dados.get("email"), dados.get("senha")
    if not all(isinstance(valor, str) for valor in (nome, email, senha)):
        return jsonify({"erro": "Preencha todos os campos corretamente."}), 400
    nome, email = nome.strip(), email.strip().lower()
    if not nome or not email or not senha or len(senha) < 8:
        return jsonify({"erro": "Preencha os campos; a senha precisa ter pelo menos 8 caracteres."}), 400
    if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        return jsonify({"erro": "Informe um e-mail válido."}), 400

    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = conexao.cursor()
        cursor.execute(
            """INSERT INTO tbl_usuarios (nome_usuario, email_usuario, senha_hash)
               VALUES (%s, %s, %s)""",
            (nome, email, generate_password_hash(senha)),
        )
        conexao.commit()
        return jsonify({"mensagem": "Cadastro realizado com sucesso."}), 201
    except IntegrityError:
        conexao.rollback()
        return jsonify({"erro": "Este e-mail já está cadastrado."}), 409
    except Exception as erro:
        conexao.rollback()
        print("Erro ao cadastrar usuário:", erro)
        return jsonify({"erro": "Ocorreu um erro ao realizar o cadastro."}), 500
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()


@usuarios_bp.route("/api/usuarios/me", methods=["GET", "PATCH"])
def minha_conta():
    sessao, erro = _sessao_usuario()
    if erro:
        return erro
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = conexao.cursor(dictionary=True)
        if request.method == "GET":
            perfil = _perfil(cursor, sessao["id"])
            if perfil is None:
                return jsonify({"erro": "Conta não encontrada."}), 404
            return _resposta_autenticada({"usuario": perfil}, 200, sessao)

        dados = request.get_json(silent=True)
        if not isinstance(dados, dict) or set(dados) - {"nome", "email", "telefone"}:
            return jsonify({"erro": "Envie somente nome, e-mail e telefone."}), 400
        nome = dados.get("nome", sessao["nome"])
        email = dados.get("email", sessao["email"])
        telefone = dados.get("telefone", sessao.get("telefone"))
        if not all(isinstance(valor, str) for valor in (nome, email)) or (telefone is not None and not isinstance(telefone, str)):
            return jsonify({"erro": "Nome, e-mail e telefone devem ser textos."}), 400
        nome, email = nome.strip(), email.strip().lower()
        telefone = telefone.strip() if telefone is not None else None
        if not nome or "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            return jsonify({"erro": "Informe nome e e-mail válidos."}), 400
        cursor.execute(
            """UPDATE tbl_usuarios
               SET nome_usuario = %s, email_usuario = %s, telefone_usuario = %s
               WHERE id_usuario = %s""",
            (nome, email, telefone, sessao["id"]),
        )
        conexao.commit()
        perfil = _perfil(cursor, sessao["id"])
        return _resposta_autenticada({"mensagem": "Dados atualizados.", "usuario": perfil}, 200, sessao)
    except IntegrityError:
        conexao.rollback()
        return jsonify({"erro": "Este e-mail já está cadastrado."}), 409
    except Exception as erro:
        conexao.rollback()
        print("Erro na área do usuário:", erro)
        return jsonify({"erro": "Não foi possível acessar sua conta."}), 500
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()
