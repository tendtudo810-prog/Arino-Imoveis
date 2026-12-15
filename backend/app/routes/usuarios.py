import secrets

from flask import Blueprint, current_app, request, jsonify, make_response
from mysql.connector.errors import IntegrityError
from werkzeug.security import generate_password_hash

from app.database.connection import conectar, cursor_com_tempo, fechar_recursos
from app.services.diagnosticos import log_exception_safely
from app.routes.auth import NOME_COOKIE, configurar_cookie, gerar_hash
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
    if len(nome) > 150 or len(email) > 254 or len(senha) > 1024:
        return jsonify({"erro": "Confira o tamanho do nome, e-mail e senha."}), 400
    if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        return jsonify({"erro": "Informe um e-mail válido."}), 400

    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)
        cursor.execute(
            """INSERT INTO tbl_usuarios (nome_usuario, email_usuario, senha_hash)
               VALUES (%s, %s, %s)""",
            (nome, email, generate_password_hash(senha)),
        )
        id_usuario = cursor.lastrowid
        token = secrets.token_urlsafe(32)
        cursor.execute(
            """INSERT INTO tbl_sessoes
               (id_usuario, id_administrador, token_hash, endereco_ip, user_agent, expira_em)
               VALUES (%s, NULL, %s, %s, %s, DATE_ADD(NOW(), INTERVAL 30 DAY))""",
            (
                id_usuario,
                gerar_hash(token),
                request.remote_addr,
                request.headers.get("User-Agent", "")[:500],
            ),
        )
        conexao.commit()
        resposta = make_response(jsonify({
            "mensagem": "Cadastro realizado com sucesso.",
            "tipo_conta": "usuario",
            "usuario": {"id": id_usuario, "nome": nome, "email": email},
        }), 201)
        configurar_cookie(resposta, token, "usuario")
        return resposta
    except IntegrityError as erro:
        conexao.rollback()
        if getattr(erro, "errno", None) == 1062:
            return jsonify({"erro": "Este e-mail já está cadastrado."}), 409
        log_exception_safely(
            current_app.logger,
            "Erro de integridade ao cadastrar usuário",
            erro
        )
        return jsonify({"erro": "Não foi possível concluir o cadastro."}), 500
    except Exception as erro:
        conexao.rollback()
        log_exception_safely(
            current_app.logger,
            "Erro ao cadastrar usuário",
            erro
        )
        return jsonify({"erro": "Ocorreu um erro ao realizar o cadastro."}), 500
    finally:
        fechar_recursos(conexao, cursor)


def _caminho_imagem_publica(caminho):
    if not caminho:
        return None
    caminho = str(caminho).replace("\\", "/")
    if caminho.startswith(("http://", "https://")):
        return caminho
    return request.host_url.rstrip("/") + (caminho if caminho.startswith("/") else "/" + caminho)


@usuarios_bp.route("/api/usuarios/me/favoritos", methods=["GET"])
def listar_meus_favoritos():
    sessao, erro = _sessao_usuario()
    if erro:
        return erro
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)
        cursor.execute("""
            SELECT
                i.id_imovel AS id,
                i.codigo_imovel AS codigo,
                i.titulo_imovel AS titulo,
                i.valor_imovel AS preco,
                c.nome_categoria AS tipo,
                f.nome_finalidade AS finalidade,
                e.bairro,
                e.cidade,
                e.estado,
                i.area_total AS area,
                i.quartos,
                i.banheiros,
                i.vagas,
                (
                    SELECT m.caminho_armazenamento
                    FROM tbl_midias_imoveis m
                    WHERE m.id_imovel = i.id_imovel
                      AND m.caminho_armazenamento IS NOT NULL
                      AND m.caminho_armazenamento <> ''
                    ORDER BY m.imagem_principal DESC, m.ordem_exibicao ASC, m.id_midia ASC
                    LIMIT 1
                ) AS imagemPrincipal
            FROM tbl_favoritos fav
            INNER JOIN tbl_imoveis i ON i.id_imovel = fav.id_imovel
            LEFT JOIN tbl_categorias_imoveis c ON c.id_categoria = i.id_categoria
            LEFT JOIN tbl_finalidades_imoveis f ON f.id_finalidade = i.id_finalidade
            LEFT JOIN tbl_enderecos e ON e.id_endereco = i.id_endereco
            WHERE fav.id_usuario = %s
              AND i.status_imovel = 'disponivel'
              AND i.status_publicacao = 'publicado'
            ORDER BY i.data_publicacao DESC, i.id_imovel DESC
        """, (sessao["id"],))
        favoritos = cursor.fetchall()
        for imovel in favoritos:
            if imovel["preco"] is not None:
                imovel["preco"] = float(imovel["preco"])
            if imovel["area"] is not None:
                imovel["area"] = float(imovel["area"])
            imovel["imagemPrincipal"] = _caminho_imagem_publica(imovel["imagemPrincipal"])
        return jsonify({"favoritos": favoritos}), 200
    except Exception as erro_db:
        log_exception_safely(
            current_app.logger,
            "Erro ao listar favoritos",
            erro_db
        )
        return jsonify({"erro": "Não foi possível carregar seus favoritos."}), 500
    finally:
        fechar_recursos(conexao, cursor)


@usuarios_bp.route("/api/usuarios/me/favoritos/<int:id_imovel>", methods=["GET", "POST", "DELETE"])
def favorito_do_imovel(id_imovel):
    sessao, erro = _sessao_usuario()
    if erro:
        return erro
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)
        if request.method == "GET":
            cursor.execute(
                "SELECT 1 FROM tbl_favoritos WHERE id_usuario = %s AND id_imovel = %s LIMIT 1",
                (sessao["id"], id_imovel),
            )
            return jsonify({"favoritado": cursor.fetchone() is not None}), 200

        if request.method == "POST":
            cursor.execute("""
                INSERT INTO tbl_favoritos (id_usuario, id_imovel)
                SELECT %s, i.id_imovel
                FROM tbl_imoveis i
                WHERE i.id_imovel = %s
                  AND i.status_imovel = 'disponivel'
                  AND i.status_publicacao = 'publicado'
            """, (sessao["id"], id_imovel))
            if cursor.rowcount == 0:
                conexao.rollback()
                return jsonify({"erro": "Este imóvel não está disponível para favoritar."}), 404
            conexao.commit()
            return jsonify({"favoritado": True, "mensagem": "Imóvel salvo nos favoritos."}), 201

        cursor.execute(
            "DELETE FROM tbl_favoritos WHERE id_usuario = %s AND id_imovel = %s",
            (sessao["id"], id_imovel),
        )
        conexao.commit()
        return jsonify({"favoritado": False, "mensagem": "Imóvel removido dos favoritos."}), 200
    except IntegrityError as erro_db:
        conexao.rollback()
        if request.method == "POST" and getattr(erro_db, "errno", None) == 1062:
            return jsonify({"favoritado": True, "mensagem": "Imóvel já está nos favoritos."}), 200
        if request.method == "POST" and getattr(erro_db, "errno", None) == 1452:
            return jsonify({"erro": "Este imóvel não está mais disponível."}), 404
        log_exception_safely(
            current_app.logger,
            "Erro de integridade nos favoritos",
            erro_db
        )
        return jsonify({"erro": "Não foi possível atualizar seus favoritos."}), 500
    except Exception as erro_db:
        conexao.rollback()
        log_exception_safely(
            current_app.logger,
            "Erro nos favoritos",
            erro_db
        )
        return jsonify({"erro": "Não foi possível atualizar seus favoritos."}), 500
    finally:
        fechar_recursos(conexao, cursor)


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
        cursor = cursor_com_tempo(conexao, dictionary=True)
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
        log_exception_safely(
            current_app.logger,
            "Erro na área do usuário",
            erro
        )
        return jsonify({"erro": "Não foi possível acessar sua conta."}), 500
    finally:
        fechar_recursos(conexao, cursor)
