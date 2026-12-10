
import hashlib
import secrets
from datetime import timedelta

from flask import Blueprint, request, jsonify, make_response
from werkzeug.security import check_password_hash

from app.database.connection import conectar
from app.services.autenticacao import obter_sessao


auth_bp = Blueprint("auth", __name__)

# Duração das sessões
TEMPO_INATIVIDADE = timedelta(days=30)
TEMPO_ABSOLUTO = timedelta(days=365)

# Cookie administrativo renovável.
# Navegadores modernos podem limitar sua duração efetiva.
TEMPO_COOKIE_ADMIN = timedelta(days=400)

# Nome do cookie
NOME_COOKIE = "arino_session"


def gerar_hash(token):
    """Gera o hash SHA-256 do token."""
    return hashlib.sha256(token.encode()).hexdigest()


def configurar_cookie(resposta, token, tipo_conta):
    """Envia o cookie de autenticação conforme o tipo da conta."""

    if tipo_conta == "administrador":
        duracao = TEMPO_COOKIE_ADMIN
    else:
        duracao = TEMPO_INATIVIDADE

    protocolo_proxy = request.headers.get("X-Forwarded-Proto", "").split(",", 1)[0].strip().lower()
    seguro = request.is_secure or protocolo_proxy == "https"
    resposta.set_cookie(
        NOME_COOKIE, token,
        max_age=int(duracao.total_seconds()),
        httponly=True, secure=seguro,
        samesite="None" if seguro else "Lax", path="/"
    )

    return resposta


def remover_cookie(resposta):
    """Remove o cookie de autenticação."""

    protocolo_proxy = request.headers.get("X-Forwarded-Proto", "").split(",", 1)[0].strip().lower()
    seguro = request.is_secure or protocolo_proxy == "https"
    resposta.delete_cookie(
        NOME_COOKIE, path="/", httponly=True,
        secure=seguro, samesite="None" if seguro else "Lax"
    )

    return resposta


def verificar_credenciais(cursor, email, senha):
    """Procura primeiro um administrador e depois um usuário."""

    cursor.execute("""
        SELECT
            id_administrador AS id,
            nome_administrador AS nome,
            email_administrador AS email,
            senha_hash,
            status_administrador AS status
        FROM tbl_administradores
        WHERE email_administrador = %s
    """, (email,))

    administrador = cursor.fetchone()

    if administrador is not None:
        if (
            administrador["status"] == "ativo"
            and administrador["senha_hash"]
            and check_password_hash(
                administrador["senha_hash"], senha
            )
        ):
            return administrador, "administrador"

        return None, None

    cursor.execute("""
        SELECT
            id_usuario AS id,
            nome_usuario AS nome,
            email_usuario AS email,
            senha_hash,
            status_usuario AS status,
            data_cadastro, status_ativacao, data_ativacao,
            CASE WHEN status_ativacao = 'pendente'
                      AND DATE_ADD(data_cadastro, INTERVAL 30 DAY) <= NOW()
                 THEN 1 ELSE 0 END AS ativacao_expirada
        FROM tbl_usuarios
        WHERE email_usuario = %s
    """, (email,))

    usuario = cursor.fetchone()

    if usuario is None:
        return None, None

    if (
        usuario["status"] != "ativo"
        or not usuario["senha_hash"]
        or not check_password_hash(
            usuario["senha_hash"], senha
        )
    ):
        return None, None

    return usuario, "usuario"


@auth_bp.route("/api/auth/login", methods=["POST"])
def login():

    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400

    email = dados.get("email")
    senha = dados.get("senha")

    if not isinstance(email, str) or not isinstance(senha, str):
        return jsonify({
            "erro": "Preencha o e-mail e a senha."
        }), 400

    email = email.strip().lower()

    if not email or not senha:
        return jsonify({
            "erro": "Preencha o e-mail e a senha."
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 503

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        conta, tipo_conta = verificar_credenciais(
            cursor, email, senha
        )

        if conta is None:
            return jsonify({
                "erro": "E-mail ou senha incorretos."
            }), 401

        if tipo_conta == "usuario" and (
            conta.get("status_ativacao") == "expirada" or conta.get("ativacao_expirada")
        ):
            cursor.execute("UPDATE tbl_usuarios SET status_ativacao = 'expirada' WHERE id_usuario = %s AND status_ativacao = 'pendente'", (conta["id"],))
            conexao.commit()
            return jsonify({"codigo": "ATIVACAO_EXPIRADA", "motivo": "ativacao_expirada", "erro": "O prazo de 30 dias para ativar sua conta terminou. Entre em contato com a Arino Imóveis."}), 403

        token = secrets.token_urlsafe(32)
        token_hash = gerar_hash(token)

        id_usuario = (
            conta["id"] if tipo_conta == "usuario" else None
        )

        id_administrador = (
            conta["id"] if tipo_conta == "administrador" else None
        )

        if tipo_conta == "administrador":
            # Administrador não possui expiração automática.
            cursor.execute("""
                INSERT INTO tbl_sessoes
                (
                    id_usuario,
                    id_administrador,
                    token_hash,
                    endereco_ip,
                    user_agent,
                    expira_em
                )
                VALUES (
                    %s, %s, %s, %s, %s,
                    '9999-12-31 23:59:59'
                )
            """, (
                id_usuario,
                id_administrador,
                token_hash,
                request.remote_addr,
                request.headers.get("User-Agent", "")[:500]
            ))

            cursor.execute("""
                UPDATE tbl_administradores
                SET ultimo_acesso = NOW()
                WHERE id_administrador = %s
            """, (conta["id"],))

        else:
            # Cliente continua com 30 dias de inatividade.
            cursor.execute("""
                INSERT INTO tbl_sessoes
                (
                    id_usuario,
                    id_administrador,
                    token_hash,
                    endereco_ip,
                    user_agent,
                    expira_em
                )
                VALUES (
                    %s, %s, %s, %s, %s,
                    DATE_ADD(NOW(), INTERVAL 30 DAY)
                )
            """, (
                id_usuario,
                id_administrador,
                token_hash,
                request.remote_addr,
                request.headers.get("User-Agent", "")[:500]
            ))

            cursor.execute("""
                UPDATE tbl_usuarios
                SET ultimo_acesso = NOW()
                WHERE id_usuario = %s
            """, (conta["id"],))

        conexao.commit()

        resposta = make_response(jsonify({
            "mensagem": "Login realizado com sucesso!",
            "tipo_conta": tipo_conta,
            "usuario": {
                "id": conta["id"], "nome": conta["nome"], "email": conta["email"],
                "data_cadastro": conta.get("data_cadastro"),
                "status_ativacao": conta.get("status_ativacao") if tipo_conta == "usuario" else None,
                "data_ativacao": conta.get("data_ativacao") if tipo_conta == "usuario" else None
            }
        }), 200)

        configurar_cookie(resposta, token, tipo_conta)

        return resposta

    except Exception as erro:
        conexao.rollback()
        print("Erro no login:", erro)

        return jsonify({
            "erro": "Ocorreu um erro ao realizar o login."
        }), 500

    finally:
        if cursor is not None:
            cursor.close()

        conexao.close()


@auth_bp.route("/api/auth/me", methods=["GET"])
def verificar_sessao():

    token = request.cookies.get(NOME_COOKIE)

    if not token:
        return jsonify({"autenticado": False}), 401

    try:
        sessao = obter_sessao(token)

        if sessao is None:
            resposta = make_response(jsonify({"autenticado": False}), 401)
            remover_cookie(resposta)
            return resposta
        if sessao.get("autenticado") is False:
            resposta = make_response(jsonify(sessao), 403)
            remover_cookie(resposta)
            return resposta

        resposta = make_response(jsonify({
            "autenticado": True,
            "tipo_conta": sessao["tipo_conta"],
            "usuario": {
                "id": sessao["id"], "nome": sessao["nome"], "email": sessao["email"],
                "data_cadastro": sessao.get("data_cadastro"),
                "status_ativacao": sessao.get("status_ativacao"),
                "data_ativacao": sessao.get("data_ativacao")
            }
        }), 200)

        configurar_cookie(
            resposta,
            token,
            sessao["tipo_conta"]
        )

        return resposta

    except Exception as erro:
        print("Erro ao verificar sessão:", erro)

        return jsonify({
            "erro": "Não foi possível verificar a sessão."
        }), 500


@auth_bp.route("/api/auth/logout", methods=["POST"])
def logout():

    token = request.cookies.get(NOME_COOKIE)

    if token:
        conexao = conectar()

        if conexao is None:
            return jsonify({
                "erro": "Não foi possível encerrar a sessão."
            }), 503

        cursor = None

        try:
            cursor = conexao.cursor()

            cursor.execute("""
                UPDATE tbl_sessoes
                SET revogada_em = NOW()
                WHERE token_hash = %s
                  AND revogada_em IS NULL
            """, (gerar_hash(token),))

            conexao.commit()

        except Exception as erro:
            conexao.rollback()
            print("Erro ao encerrar sessão:", erro)

            return jsonify({
                "erro": "Não foi possível encerrar a sessão."
            }), 500

        finally:
            if cursor is not None:
                cursor.close()

            conexao.close()

    resposta = make_response(jsonify({
        "mensagem": "Sessão encerrada."
    }), 200)

    remover_cookie(resposta)

    return resposta
