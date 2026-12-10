from flask import Blueprint, request, jsonify, make_response
from mysql.connector.errors import IntegrityError
from werkzeug.security import generate_password_hash
from app.database.connection import conectar
from app.routes.auth import NOME_COOKIE, remover_cookie
from app.services.autenticacao import obter_sessao, eh_administrador

usuarios_bp = Blueprint("usuarios", __name__)


def _sessao_usuario():
    sessao = obter_sessao(request.cookies.get(NOME_COOKIE))
    if sessao and sessao.get("autenticado") is False:
        return None, (make_response(jsonify(sessao), 403), True)
    if sessao is None:
        return None, (jsonify({"erro": "Autenticação necessária."}), 401)
    if sessao.get("tipo_conta") != "usuario":
        return None, (jsonify({"erro": "Esta operação ? exclusiva da conta de usuário."}), 403)
    return sessao, None


def _sessao_administrador():
    sessao = obter_sessao(request.cookies.get(NOME_COOKIE))
    if sessao is None or sessao.get("autenticado") is False:
        return None, (jsonify({"erro": "Autenticação administrativa necessária."}), 401)
    if not eh_administrador(sessao):
        return None, (jsonify({"erro": "Acesso restrito a administradores."}), 403)
    return sessao, None


def _perfil(cursor, id_usuario):
    cursor.execute("""
        SELECT id_usuario AS id, nome_usuario AS nome, email_usuario AS email,
               data_cadastro, status_ativacao, data_ativacao
        FROM tbl_usuarios WHERE id_usuario = %s
    """, (id_usuario,))
    perfil = cursor.fetchone()
    if perfil:
        perfil["tipo_conta"] = "usuario"
    return perfil


@usuarios_bp.route("/api/usuarios", methods=["POST"])
def cadastrar_usuario():
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400
    nome, email, senha = dados.get("nome"), dados.get("email"), dados.get("senha")
    if not all(isinstance(v, str) for v in (nome, email, senha)):
        return jsonify({"erro": "Preencha todos os campos corretamente."}), 400
    nome, email = nome.strip(), email.strip().lower()
    if not nome or not email or not senha:
        return jsonify({"erro": "Preencha todos os campos."}), 400
    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400
    if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        return jsonify({"erro": "Informe um e-mail válido."}), 400
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Não foi possível conectar ao banco de dados."}), 503
    cursor = None
    try:
        cursor = conexao.cursor()
        cursor.execute("""
            INSERT INTO tbl_usuarios
                (nome_usuario, email_usuario, senha_hash, data_cadastro,
                 status_ativacao, data_ativacao)
            VALUES (%s, %s, %s, UTC_TIMESTAMP(), 'pendente', NULL)
        """, (nome, email, generate_password_hash(senha)))
        conexao.commit()
        return jsonify({"mensagem": "Cadastro realizado. Você pode entrar durante o prazo de ativação de 30 dias.", "status_ativacao": "pendente"}), 201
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
        resposta, limpar = erro
        if limpar:
            remover_cookie(resposta)
        return resposta
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = conexao.cursor(dictionary=True)
        if request.method == "GET":
            perfil = _perfil(cursor, sessao["id"])
            return (jsonify({"usuario": perfil}), 200) if perfil else (jsonify({"erro": "Conta não encontrada."}), 404)
        dados = request.get_json(silent=True)
        if not isinstance(dados, dict) or set(dados) - {"nome", "email"}:
            return jsonify({"erro": "Envie somente nome e e-mail."}), 400
        nome = dados.get("nome", sessao["nome"])
        email = dados.get("email", sessao["email"])
        if not isinstance(nome, str) or not isinstance(email, str):
            return jsonify({"erro": "Nome e e-mail devem ser textos."}), 400
        nome, email = nome.strip(), email.strip().lower()
        if not nome or "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            return jsonify({"erro": "Informe nome e e-mail válidos."}), 400
        cursor.execute("UPDATE tbl_usuarios SET nome_usuario = %s, email_usuario = %s WHERE id_usuario = %s", (nome, email, sessao["id"]))
        conexao.commit()
        return jsonify({"mensagem": "Dados atualizados.", "usuario": _perfil(cursor, sessao["id"])}), 200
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


@usuarios_bp.route("/api/admin/usuarios/pendentes", methods=["GET"])
def listar_usuarios_pendentes():
    _, erro = _sessao_administrador()
    if erro:
        return erro
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = conexao.cursor(dictionary=True)
        cursor.execute("""
            SELECT id_usuario AS id, nome_usuario AS nome, email_usuario AS email,
                   data_cadastro, status_ativacao,
                   CASE WHEN DATE_ADD(data_cadastro, INTERVAL 30 DAY) <= NOW()
                        THEN 1 ELSE 0 END AS prazo_expirado
            FROM tbl_usuarios
            WHERE status_ativacao IN ('pendente', 'expirada')
            ORDER BY data_cadastro ASC
        """)
        return jsonify({"usuarios": cursor.fetchall()}), 200
    except Exception as erro:
        print("Erro ao listar usuários pendentes:", erro)
        return jsonify({"erro": "Não foi possível listar usuários."}), 500
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()


@usuarios_bp.route("/api/admin/usuarios/<int:id_usuario>/ativacao", methods=["PATCH"])
def ativar_usuario(id_usuario):
    _, erro = _sessao_administrador()
    if erro:
        return erro
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = conexao.cursor()
        cursor.execute("UPDATE tbl_usuarios SET status_ativacao = 'ativada', data_ativacao = UTC_TIMESTAMP() WHERE id_usuario = %s AND status_ativacao IN ('pendente', 'expirada')", (id_usuario,))
        if cursor.rowcount == 0:
            conexao.rollback()
            return jsonify({"erro": "Usuário pendente não encontrado."}), 404
        cursor.execute("UPDATE tbl_sessoes SET revogada_em = NOW() WHERE id_usuario = %s AND revogada_em IS NULL", (id_usuario,))
        conexao.commit()
        return jsonify({"mensagem": "Conta ativada."}), 200
    except Exception as erro:
        conexao.rollback()
        print("Erro ao ativar usuário:", erro)
        return jsonify({"erro": "Não foi possível ativar a conta."}), 500
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()
