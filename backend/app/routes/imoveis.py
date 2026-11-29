import secrets
from decimal import Decimal, InvalidOperation

from flask import Blueprint, jsonify, request

from app.database.connection import conectar
from app.services.autenticacao import obter_sessao, eh_administrador


imoveis_bp = Blueprint("imoveis", __name__, url_prefix="/api")

NOME_COOKIE = "arino_session"


# ==========================================================
# AUTENTICAÇÃO ADMINISTRATIVA
# ==========================================================

def verificar_acesso_administrativo():
    """Verifica se a requisição pertence a um administrador autenticado."""

    token = request.cookies.get(NOME_COOKIE)

    if not token:
        return None, (jsonify({
            "erro": "Autenticação necessária."
        }), 401)

    sessao = obter_sessao(token)

    if sessao is None:
        return None, (jsonify({
            "erro": "Sessão inválida ou expirada."
        }), 401)

    if not eh_administrador(sessao):
        return None, (jsonify({
            "erro": "Acesso restrito a administradores."
        }), 403)

    return sessao, None


# ==========================================================
# FUNÇÕES AUXILIARES
# ==========================================================

def gerar_codigo_imovel():
    """Gera um código identificador para o imóvel."""

    return f"ARI-{secrets.token_hex(4).upper()}"


def obter_decimal(dados, campo, obrigatorio=False, padrao=None):
    """Converte um valor recebido para Decimal."""

    valor = dados.get(campo)

    if valor is None or str(valor).strip() == "":
        if obrigatorio:
            raise ValueError(f"O campo {campo} é obrigatório.")

        return padrao

    try:
        numero = Decimal(str(valor))

        if not numero.is_finite():
            raise ValueError

        return numero

    except (InvalidOperation, ValueError):
        raise ValueError(f"O campo {campo} possui um valor inválido.")


def obter_inteiro(dados, campo, padrao=None):
    """Converte um valor para inteiro não negativo."""

    valor = dados.get(campo)

    if valor is None or str(valor).strip() == "":
        return padrao

    try:
        numero = Decimal(str(valor))

        if (
            not numero.is_finite()
            or numero != numero.to_integral_value()
        ):
            raise ValueError

        resultado = int(numero)

        if resultado < 0 or resultado > 65535:
            raise ValueError

        return resultado

    except (InvalidOperation, ValueError):
        raise ValueError(f"O campo {campo} possui um valor inválido.")


def obter_booleano(dados, campo):
    """Converte valores recebidos para booleanos."""

    valor = dados.get(campo, False)

    if isinstance(valor, bool):
        return valor

    if valor in (1, "1", "true", "True", "on"):
        return True

    if valor in (0, "0", "false", "False", "off", None, ""):
        return False

    raise ValueError(f"O campo {campo} possui um valor inválido.")


# ==========================================================
# VALIDAÇÃO DOS DADOS DO IMÓVEL
# ==========================================================

def validar_dados_imovel(dados):
    """Valida e organiza os dados recebidos do formulário."""

    titulo = str(dados.get("titulo", "")).strip()
    descricao = str(dados.get("descricao", "")).strip() or None

    if not titulo:
        raise ValueError("Informe o título do imóvel.")

    if len(titulo) > 200:
        raise ValueError("O título deve ter no máximo 200 caracteres.")

    id_categoria = obter_inteiro(dados, "id_categoria")
    id_finalidade = obter_inteiro(dados, "id_finalidade")

    if not id_categoria or not id_finalidade:
        raise ValueError("Selecione uma categoria e uma finalidade.")

    logradouro = str(dados.get("logradouro", "")).strip()
    cidade = str(dados.get("cidade", "")).strip()
    estado = str(dados.get("estado", "")).strip().upper()

    if not logradouro:
        raise ValueError("Informe o logradouro do imóvel.")

    if len(logradouro) > 180:
        raise ValueError("O logradouro deve ter no máximo 180 caracteres.")

    if not cidade:
        raise ValueError("Informe a cidade do imóvel.")

    if len(cidade) > 120:
        raise ValueError("A cidade deve ter no máximo 120 caracteres.")

    if len(estado) != 2 or not estado.isalpha():
        raise ValueError("Informe uma UF válida com duas letras.")

    preco = obter_decimal(dados, "preco", obrigatorio=True)

    if preco <= 0:
        raise ValueError("O valor do imóvel deve ser maior que zero.")

    status = str(
        dados.get("status", "disponivel")
    ).strip().lower()

    if status not in ("disponivel", "vendido"):
        raise ValueError("Situação do imóvel inválida.")

    publicacao = str(
        dados.get("statusPublicacao", "rascunho")
    ).strip().lower()

    if publicacao not in ("rascunho", "publicado"):
        raise ValueError("Status de publicação inválido.")

    dados_validados = {
        "destaque": obter_booleano(dados, "destaque"),
        "titulo": titulo,
        "descricao": descricao,

        "id_categoria": id_categoria,
        "id_finalidade": id_finalidade,

        "preco": preco,

        "valor_condominio": obter_decimal(
            dados, "valorCondominio", padrao=Decimal("0")
        ),

        "valor_iptu": obter_decimal(
            dados, "valorIptu", padrao=Decimal("0")
        ),

        "area_total": obter_decimal(dados, "area"),
        "area_construida": obter_decimal(dados, "areaConstruida"),

        "quartos": obter_inteiro(dados, "quartos", 0),
        "suites": obter_inteiro(dados, "suites", 0),
        "banheiros": obter_inteiro(dados, "banheiros", 0),
        "vagas": obter_inteiro(dados, "vagas", 0),

        "status": status,
        "publicacao": publicacao,

        "aceita_financiamento": obter_booleano(
            dados, "aceitaFinanciamento"
        ),

        "aceita_permuta": obter_booleano(
            dados, "aceitaPermuta"
        ),

        "cep": str(dados.get("cep", "")).strip() or None,
        "logradouro": logradouro,
        "numero": str(dados.get("numero", "")).strip() or None,
        "complemento": str(dados.get("complemento", "")).strip() or None,
        "bairro": str(dados.get("bairro", "")).strip() or None,
        "cidade": cidade,
        "estado": estado,
        "pais": str(dados.get("pais", "Brasil")).strip() or "Brasil",
        "referencia": str(dados.get("referencia", "")).strip() or None,
    }

    # Impede valores negativos em campos que não aceitam valores negativos.
    campos_nao_negativos = (
        "valor_condominio",
        "valor_iptu",
        "area_total",
        "area_construida"
    )

    for campo in campos_nao_negativos:
        valor = dados_validados[campo]

        if valor is not None and valor < 0:
            raise ValueError(
                f"O campo {campo} não pode ter valor negativo."
            )

    return dados_validados


# ==========================================================
# BUSCAR IMÓVEL POR ID
# ==========================================================

def buscar_imovel_por_id(cursor, id_imovel):
    """Retorna um imóvel no formato utilizado pelo painel administrativo."""

    cursor.execute("""
        SELECT
            i.id_imovel AS id,
            i.codigo_imovel AS codigo,
            i.titulo_imovel AS titulo,
            i.descricao_imovel AS descricao,

            i.id_categoria,
            c.nome_categoria AS tipo,

            i.id_finalidade,
            f.nome_finalidade AS finalidade,

            i.valor_imovel AS preco,
            i.valor_condominio AS valorCondominio,
            i.valor_iptu AS valorIptu,

            i.area_total AS area,
            i.area_construida AS areaConstruida,

            i.quartos,
            i.suites,
            i.banheiros,
            i.vagas,

            i.status_imovel AS status,
            i.status_publicacao AS statusPublicacao,

            i.aceita_financiamento AS aceitaFinanciamento,
            i.aceita_permuta AS aceitaPermuta,

            CASE
                WHEN i.status_imovel = 'vendido' THEN 1
                ELSE 0
            END AS vendido,

            EXISTS (
                SELECT 1
                FROM tbl_destaques d
                WHERE d.id_imovel = i.id_imovel
            ) AS destaque,

            e.cep,
            e.logradouro,
            e.numero,
            e.complemento,
            e.bairro,
            e.cidade,
            e.estado,
            e.pais,
            e.referencia

        FROM tbl_imoveis i

        INNER JOIN tbl_categorias_imoveis c
            ON c.id_categoria = i.id_categoria

        INNER JOIN tbl_finalidades_imoveis f
            ON f.id_finalidade = i.id_finalidade

        INNER JOIN tbl_enderecos e
            ON e.id_endereco = i.id_endereco

        WHERE i.id_imovel = %s
    """, (id_imovel,))

    imovel = cursor.fetchone()

    if imovel is None:
        return None

    cursor.execute("""
        SELECT
            caminho_armazenamento,
            imagem_principal

        FROM tbl_midias_imoveis

        WHERE id_imovel = %s

        ORDER BY
            imagem_principal DESC,
            ordem_exibicao ASC,
            id_midia ASC
    """, (id_imovel,))

    midias = cursor.fetchall()

    imovel["fotos"] = [
        midia["caminho_armazenamento"]
        for midia in midias
        if midia["caminho_armazenamento"]
    ]

    imovel["imagemPrincipal"] = next(
        (
            midia["caminho_armazenamento"]
            for midia in midias
            if midia["imagem_principal"]
        ),
        imovel["fotos"][0] if imovel["fotos"] else None
    )

    for campo in (
        "preco",
        "valorCondominio",
        "valorIptu",
        "area",
        "areaConstruida"
    ):
        if imovel[campo] is not None:
            imovel[campo] = float(imovel[campo])

    for campo in (
        "destaque",
        "vendido",
        "aceitaFinanciamento",
        "aceitaPermuta"
    ):
        imovel[campo] = bool(imovel[campo])

    return imovel


# ==========================================================
# OPÇÕES PARA CADASTRO DE IMÓVEIS
# ==========================================================

@imoveis_bp.route("/imoveis/opcoes", methods=["GET"])
def listar_opcoes_imoveis():

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Não foi possível conectar ao banco de dados."
        }), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        cursor.execute("""
            SELECT
                id_categoria,
                nome_categoria

            FROM tbl_categorias_imoveis

            WHERE ativo = 1

            ORDER BY nome_categoria
        """)

        categorias = cursor.fetchall()

        cursor.execute("""
            SELECT
                id_finalidade,
                nome_finalidade

            FROM tbl_finalidades_imoveis

            WHERE ativo = 1

            ORDER BY nome_finalidade
        """)

        finalidades = cursor.fetchall()

        return jsonify({
            "categorias": categorias,
            "finalidades": finalidades
        }), 200

    except Exception as erro:
        print("Erro ao consultar opções dos imóveis:", erro)

        return jsonify({
            "erro": "Erro ao consultar as opções dos imóveis."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# LISTAGEM ADMINISTRATIVA DE IMÓVEIS
# ==========================================================

@imoveis_bp.route("/admin/imoveis", methods=["GET"])
def listar_imoveis_administrativos():

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Não foi possível conectar ao banco de dados."
        }), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        cursor.execute("""
            SELECT
                i.id_imovel AS id,
                i.codigo_imovel AS codigo,
                i.titulo_imovel AS titulo,
                i.descricao_imovel AS descricao,

                i.id_categoria,
                c.nome_categoria AS tipo,

                i.id_finalidade,
                f.nome_finalidade AS finalidade,

                i.valor_imovel AS preco,
                i.valor_condominio AS valorCondominio,
                i.valor_iptu AS valorIptu,

                i.area_total AS area,
                i.area_construida AS areaConstruida,

                i.quartos,
                i.suites,
                i.banheiros,
                i.vagas,

                i.status_imovel AS status,
                i.status_publicacao AS statusPublicacao,

                i.aceita_financiamento AS aceitaFinanciamento,
                i.aceita_permuta AS aceitaPermuta,

                CASE
                    WHEN i.status_imovel = 'vendido' THEN 1
                    ELSE 0
                END AS vendido,

                CASE
                    WHEN d.id_imovel IS NOT NULL THEN 1
                    ELSE 0
                END AS destaque,

                e.cep,
                e.logradouro,
                e.numero,
                e.complemento,
                e.bairro,
                e.cidade,
                e.estado,
                e.pais,
                e.referencia,

                CONCAT_WS(
                    ', ',
                    NULLIF(e.logradouro, ''),
                    NULLIF(e.numero, ''),
                    NULLIF(e.bairro, ''),
                    NULLIF(e.cidade, ''),
                    NULLIF(e.estado, '')
                ) AS localizacao

            FROM tbl_imoveis i

            INNER JOIN tbl_categorias_imoveis c
                ON c.id_categoria = i.id_categoria

            INNER JOIN tbl_finalidades_imoveis f
                ON f.id_finalidade = i.id_finalidade

            INNER JOIN tbl_enderecos e
                ON e.id_endereco = i.id_endereco

            LEFT JOIN tbl_destaques d
                ON d.id_imovel = i.id_imovel

            ORDER BY i.data_criacao DESC
        """)

        imoveis = cursor.fetchall()

        # Busca as fotos dos imóveis.
        if imoveis:
            ids_imoveis = [imovel["id"] for imovel in imoveis]

            placeholders = ", ".join(
                ["%s"] * len(ids_imoveis)
            )

            cursor.execute(f"""
                SELECT
                    id_imovel,
                    caminho_armazenamento,
                    imagem_principal,
                    ordem_exibicao

                FROM tbl_midias_imoveis

                WHERE id_imovel IN ({placeholders})

                ORDER BY
                    imagem_principal DESC,
                    ordem_exibicao ASC,
                    id_midia ASC
            """, tuple(ids_imoveis))

            midias = cursor.fetchall()

        else:
            midias = []

        # Organiza as fotos por imóvel.
        fotos_por_imovel = {}

        for midia in midias:
            id_imovel = midia["id_imovel"]

            if id_imovel not in fotos_por_imovel:
                fotos_por_imovel[id_imovel] = {
                    "fotos": [],
                    "imagem_principal": None
                }

            caminho = midia["caminho_armazenamento"]

            if caminho:
                fotos_por_imovel[id_imovel]["fotos"].append(caminho)

                if (
                    midia["imagem_principal"]
                    and fotos_por_imovel[id_imovel]["imagem_principal"] is None
                ):
                    fotos_por_imovel[id_imovel]["imagem_principal"] = caminho

        # Finaliza os dados de cada imóvel.
        for imovel in imoveis:

            dados_fotos = fotos_por_imovel.get(
                imovel["id"],
                {
                    "fotos": [],
                    "imagem_principal": None
                }
            )

            imovel["fotos"] = dados_fotos["fotos"]

            imovel["imagemPrincipal"] = (
                dados_fotos["imagem_principal"]
                or (
                    dados_fotos["fotos"][0]
                    if dados_fotos["fotos"]
                    else None
                )
            )

            for campo in (
                "preco",
                "valorCondominio",
                "valorIptu",
                "area",
                "areaConstruida"
            ):
                if imovel[campo] is not None:
                    imovel[campo] = float(imovel[campo])

            for campo in (
                "destaque",
                "vendido",
                "aceitaFinanciamento",
                "aceitaPermuta"
            ):
                imovel[campo] = bool(imovel[campo])

        return jsonify(imoveis), 200

    except Exception as erro:
        print("Erro ao listar imóveis administrativos:", erro)

        return jsonify({
            "erro": "Não foi possível carregar os imóveis."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# LISTAGEM DOS IMÓVEIS EM DESTAQUE
# ==========================================================

@imoveis_bp.route("/Imoveis/destaques", methods=["GET"])
def listar_imoveis_destaques():

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Não foi possível conectar ao banco de dados."
        }), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        cursor.execute("""
            SELECT
                d.posicao_destaque AS posicao,

                i.id_imovel AS id,
                i.codigo_imovel AS codigo,
                i.titulo_imovel AS titulo,
                i.valor_imovel AS preco,
                i.status_imovel AS status,
                i.status_publicacao AS status_publicacao,

                c.nome_categoria AS tipo,
                f.nome_finalidade AS finalidade,

                e.cidade,
                e.estado,

                (
                    SELECT m.caminho_armazenamento

                    FROM tbl_midias_imoveis m

                    WHERE m.id_imovel = i.id_imovel

                    ORDER BY
                        m.imagem_principal DESC,
                        m.ordem_exibicao ASC,
                        m.id_midia ASC

                    LIMIT 1
                ) AS imagemPrincipal

            FROM tbl_destaques d

            LEFT JOIN tbl_imoveis i
                ON i.id_imovel = d.id_imovel

            LEFT JOIN tbl_categorias_imoveis c
                ON c.id_categoria = i.id_categoria

            LEFT JOIN tbl_finalidades_imoveis f
                ON f.id_finalidade = i.id_finalidade

            LEFT JOIN tbl_enderecos e
                ON e.id_endereco = i.id_endereco

            ORDER BY d.posicao_destaque ASC
        """)

        destaques = cursor.fetchall()

        for destaque in destaques:

            if destaque["preco"] is not None:
                destaque["preco"] = float(destaque["preco"])

            destaque["destaque"] = destaque["id"] is not None

        return jsonify(destaques), 200

    except Exception as erro:
        print("Erro ao listar imóveis em destaque:", erro)

        return jsonify({
            "erro": "Não foi possível carregar os imóveis em destaque."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# GERENCIAMENTO MANUAL DOS DESTAQUES
# ==========================================================

def validar_id_requisicao(dados, campo):
    """Valida um ID recebido pela requisição."""

    valor = dados.get(campo)

    try:
        if isinstance(valor, bool) or valor is None:
            raise ValueError

        numero = Decimal(str(valor))

        if (
            not numero.is_finite()
            or numero != numero.to_integral_value()
            or numero <= 0
        ):
            raise ValueError

        return int(numero)

    except (InvalidOperation, ValueError):
        raise ValueError(f"O campo {campo} possui um ID inválido.")


def verificar_imovel_elegivel(cursor, id_imovel):
    """Verifica se o imóvel existe, está publicado e disponível."""

    cursor.execute("""
        SELECT
            id_imovel,
            status_imovel,
            status_publicacao

        FROM tbl_imoveis

        WHERE id_imovel = %s

        FOR UPDATE
    """, (id_imovel,))

    imovel = cursor.fetchone()

    if imovel is None:
        return None, "Imóvel não encontrado."

    if imovel["status_imovel"] != "disponivel":
        return None, "Somente imóveis disponíveis podem entrar nos destaques."

    if imovel["status_publicacao"] != "publicado":
        return None, "Publique o imóvel antes de adicioná-lo aos destaques."

    return imovel, None


# ==========================================================
# ADICIONAR IMÓVEL MANUALMENTE AOS DESTAQUES
# ==========================================================

@imoveis_bp.route("/admin/destaques", methods=["POST"])
def adicionar_destaque_manual():

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400

    try:
        id_imovel = validar_id_requisicao(dados, "id_imovel")

    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        # Verifica se o imóvel pode ser destacado.
        imovel, erro = verificar_imovel_elegivel(
            cursor,
            id_imovel
        )

        if erro:
            conexao.rollback()
            return jsonify({"erro": erro}), 409

        # Impede que o mesmo imóvel seja destacado duas vezes.
        cursor.execute("""
            SELECT posicao_destaque

            FROM tbl_destaques

            WHERE id_imovel = %s

            FOR UPDATE
        """, (id_imovel,))

        if cursor.fetchone() is not None:
            conexao.rollback()

            return jsonify({
                "erro": "Esse imóvel já está nos destaques."
            }), 409

        # Localiza a primeira posição disponível.
        cursor.execute("""
            SELECT posicao_destaque

            FROM tbl_destaques

            WHERE id_imovel IS NULL

            ORDER BY posicao_destaque ASC

            LIMIT 1

            FOR UPDATE
        """)

        posicao = cursor.fetchone()

        if posicao is None:
            conexao.rollback()

            return jsonify({
                "erro": "Todas as seis posições de destaque estão ocupadas."
            }), 409

        # Adiciona o imóvel à posição encontrada.
        cursor.execute("""
            UPDATE tbl_destaques

            SET
                id_imovel = %s,
                data_adicao = NOW()

            WHERE posicao_destaque = %s
              AND id_imovel IS NULL
        """, (
            id_imovel,
            posicao["posicao_destaque"]
        ))

        if cursor.rowcount != 1:
            conexao.rollback()

            return jsonify({
                "erro": "Não foi possível reservar a posição de destaque."
            }), 409

        conexao.commit()

        return jsonify({
            "mensagem": "Imóvel adicionado aos destaques com sucesso.",
            "id_imovel": id_imovel,
            "posicao": posicao["posicao_destaque"]
        }), 201

    except Exception as erro:
        conexao.rollback()

        print("Erro ao adicionar destaque manualmente:", erro)

        return jsonify({
            "erro": "Não foi possível adicionar o imóvel aos destaques."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# SUBSTITUIR UM IMÓVEL DESTACADO
# ==========================================================

@imoveis_bp.route("/admin/destaques/trocar", methods=["PUT"])
def trocar_destaque_manual():

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({"erro": "Dados inválidos."}), 400

    try:
        id_atual = validar_id_requisicao(
            dados,
            "id_imovel_atual"
        )

        id_novo = validar_id_requisicao(
            dados,
            "id_imovel_novo"
        )

        if id_atual == id_novo:
            raise ValueError(
                "Selecione um imóvel diferente do destaque atual."
            )

    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        # Localiza e bloqueia a posição do destaque atual.
        cursor.execute("""
            SELECT posicao_destaque

            FROM tbl_destaques

            WHERE id_imovel = %s

            FOR UPDATE
        """, (id_atual,))

        destaque_atual = cursor.fetchone()

        if destaque_atual is None:
            conexao.rollback()

            return jsonify({
                "erro": "O imóvel selecionado não está nos destaques."
            }), 404

        # Verifica se o novo imóvel pode ser destacado.
        imovel, erro = verificar_imovel_elegivel(
            cursor,
            id_novo
        )

        if erro:
            conexao.rollback()
            return jsonify({"erro": erro}), 409

        # Impede selecionar um imóvel que já ocupa outra posição.
        cursor.execute("""
            SELECT posicao_destaque

            FROM tbl_destaques

            WHERE id_imovel = %s

            FOR UPDATE
        """, (id_novo,))

        if cursor.fetchone() is not None:
            conexao.rollback()

            return jsonify({
                "erro": "O novo imóvel já está nos destaques."
            }), 409

        # Substitui o imóvel sem liberar a posição.
        cursor.execute("""
            UPDATE tbl_destaques

            SET
                id_imovel = %s,
                data_adicao = NOW()

            WHERE posicao_destaque = %s
              AND id_imovel = %s
        """, (
            id_novo,
            destaque_atual["posicao_destaque"],
            id_atual
        ))

        if cursor.rowcount != 1:
            conexao.rollback()

            return jsonify({
                "erro": "Não foi possível realizar a substituição."
            }), 409

        conexao.commit()

        return jsonify({
            "mensagem": "Destaque substituído com sucesso.",
            "id_imovel_anterior": id_atual,
            "id_imovel_novo": id_novo,
            "posicao": destaque_atual["posicao_destaque"]
        }), 200

    except Exception as erro:
        conexao.rollback()

        print("Erro ao trocar imóvel em destaque:", erro)

        return jsonify({
            "erro": "Não foi possível substituir o imóvel em destaque."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# CADASTRAR IMÓVEL
# ==========================================================

@imoveis_bp.route("/imoveis", methods=["POST"])
def cadastrar_imovel():

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({
            "erro": "Dados inválidos."
        }), 400

    try:
        dados = validar_dados_imovel(dados)

    except ValueError as erro:
        return jsonify({
            "erro": str(erro)
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        # Cria o endereço.
        cursor.execute("""
            INSERT INTO tbl_enderecos (
                cep,
                logradouro,
                numero,
                complemento,
                bairro,
                cidade,
                estado,
                pais,
                referencia
            )

            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """, (
            dados["cep"],
            dados["logradouro"],
            dados["numero"],
            dados["complemento"],
            dados["bairro"],
            dados["cidade"],
            dados["estado"],
            dados["pais"],
            dados["referencia"]
        ))

        id_endereco = cursor.lastrowid

        codigo = gerar_codigo_imovel()

        # Cria o imóvel vinculado ao endereço.
        cursor.execute("""
            INSERT INTO tbl_imoveis (
                codigo_imovel,
                titulo_imovel,
                descricao_imovel,
                id_categoria,
                id_finalidade,
                id_endereco,
                valor_imovel,
                valor_condominio,
                valor_iptu,
                area_total,
                area_construida,
                quartos,
                suites,
                banheiros,
                vagas,
                status_imovel,
                status_publicacao,
                aceita_financiamento,
                aceita_permuta,
                data_publicacao
            )

            VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s, %s, %s, %s,
                CASE WHEN %s = 'publicado' THEN NOW() ELSE NULL END
            )
        """, (
            codigo,
            dados["titulo"],
            dados["descricao"],
            dados["id_categoria"],
            dados["id_finalidade"],
            id_endereco,
            dados["preco"],
            dados["valor_condominio"],
            dados["valor_iptu"],
            dados["area_total"],
            dados["area_construida"],
            dados["quartos"],
            dados["suites"],
            dados["banheiros"],
            dados["vagas"],
            dados["status"],
            dados["publicacao"],
            dados["aceita_financiamento"],
            dados["aceita_permuta"],
            dados["publicacao"]
        ))
        
        id_imovel = cursor.lastrowid

        # Adiciona o imóvel aos destaques, caso a opção esteja marcada.
        if dados["destaque"]:

            cursor.execute("""
                SELECT posicao_destaque
                FROM tbl_destaques
                WHERE id_imovel IS NULL
                ORDER BY posicao_destaque ASC
                LIMIT 1
                FOR UPDATE
            """)

            posicao_livre = cursor.fetchone()

            if posicao_livre is None:
                conexao.rollback()

                return jsonify({
                    "erro": "Não há posições disponíveis na seção de destaques."
                }), 409

            cursor.execute("""
                UPDATE tbl_destaques
                SET
                    id_imovel = %s,
                    data_adicao = NOW()
                WHERE posicao_destaque = %s
                  AND id_imovel IS NULL
            """, (
                id_imovel,
                posicao_livre["posicao_destaque"]
            ))

        conexao.commit()

        imovel = buscar_imovel_por_id(cursor, id_imovel)

        return jsonify({
            "mensagem": "Imóvel cadastrado com sucesso.",
            "imovel": imovel
        }), 201

    except Exception as erro:
        conexao.rollback()

        print("Erro ao cadastrar imóvel:", erro)

        return jsonify({
            "erro": "Não foi possível cadastrar o imóvel."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()


# ==========================================================
# EDITAR IMÓVEL
# ==========================================================

@imoveis_bp.route("/imoveis/<int:id_imovel>", methods=["PUT"])
def editar_imovel(id_imovel):

    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    dados = request.get_json(silent=True)

    if not isinstance(dados, dict):
        return jsonify({
            "erro": "Dados inválidos."
        }), 400

    try:
        dados = validar_dados_imovel(dados)

    except ValueError as erro:
        return jsonify({
            "erro": str(erro)
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        # Localiza o endereço associado ao imóvel.
        cursor.execute("""
            SELECT id_endereco

            FROM tbl_imoveis

            WHERE id_imovel = %s

            FOR UPDATE
        """, (id_imovel,))

        imovel_existente = cursor.fetchone()

        if imovel_existente is None:
            conexao.rollback()

            return jsonify({
                "erro": "Imóvel não encontrado."
            }), 404

        id_endereco = imovel_existente["id_endereco"]

        # Atualiza o endereço.
        cursor.execute("""
            UPDATE tbl_enderecos

            SET
                cep = %s,
                logradouro = %s,
                numero = %s,
                complemento = %s,
                bairro = %s,
                cidade = %s,
                estado = %s,
                pais = %s,
                referencia = %s

            WHERE id_endereco = %s
        """, (
            dados["cep"],
            dados["logradouro"],
            dados["numero"],
            dados["complemento"],
            dados["bairro"],
            dados["cidade"],
            dados["estado"],
            dados["pais"],
            dados["referencia"],
            id_endereco
        ))

        # Atualiza as informações do imóvel.
        cursor.execute("""
            UPDATE tbl_imoveis

            SET
                titulo_imovel = %s,
                descricao_imovel = %s,
                id_categoria = %s,
                id_finalidade = %s,

                valor_imovel = %s,
                valor_condominio = %s,
                valor_iptu = %s,

                area_total = %s,
                area_construida = %s,

                quartos = %s,
                suites = %s,
                banheiros = %s,
                vagas = %s,

                status_imovel = %s,
                status_publicacao = %s,

                aceita_financiamento = %s,
                aceita_permuta = %s,

                data_publicacao = CASE
                    WHEN %s = 'publicado'
                    THEN COALESCE(data_publicacao, NOW())
                    ELSE NULL
                END

            WHERE id_imovel = %s
        """, (
            dados["titulo"],
            dados["descricao"],
            dados["id_categoria"],
            dados["id_finalidade"],

            dados["preco"],
            dados["valor_condominio"],
            dados["valor_iptu"],

            dados["area_total"],
            dados["area_construida"],

            dados["quartos"],
            dados["suites"],
            dados["banheiros"],
            dados["vagas"],

            dados["status"],
            dados["publicacao"],

            dados["aceita_financiamento"],
            dados["aceita_permuta"],

            dados["publicacao"],
            id_imovel
        ))

         # Verifica se o imóvel já está nos destaques.
        cursor.execute("""
            SELECT posicao_destaque
            FROM tbl_destaques
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        destaque_existente = cursor.fetchone()

        # Adiciona o imóvel se estiver marcado como destaque.
        if dados["destaque"] and destaque_existente is None:

            cursor.execute("""
                SELECT posicao_destaque
                FROM tbl_destaques
                WHERE id_imovel IS NULL
                ORDER BY posicao_destaque ASC
                LIMIT 1
                FOR UPDATE
            """)

            posicao_livre = cursor.fetchone()

            if posicao_livre is None:
                conexao.rollback()

                return jsonify({
                    "erro": "Não há posições disponíveis na seção de destaques."
                }), 409

            cursor.execute("""
                UPDATE tbl_destaques
                SET
                    id_imovel = %s,
                    data_adicao = NOW()
                WHERE posicao_destaque = %s
                  AND id_imovel IS NULL
            """, (
                id_imovel,
                posicao_livre["posicao_destaque"]
            ))

        # Remove o imóvel dos destaques se a opção for desmarcada.
        elif not dados["destaque"] and destaque_existente is not None:

            cursor.execute("""
                UPDATE tbl_destaques
                SET
                    id_imovel = NULL,
                    data_adicao = NULL
                WHERE id_imovel = %s
            """, (id_imovel,))

        conexao.commit()

        imovel = buscar_imovel_por_id(cursor, id_imovel)

        return jsonify({
            "mensagem": "Imóvel atualizado com sucesso.",
            "imovel": imovel
        }), 200

    except Exception as erro:
        conexao.rollback()

        print("Erro ao editar imóvel:", erro)

        return jsonify({
            "erro": "Não foi possível atualizar o imóvel."
        }), 500

    finally:
        if cursor:
            cursor.close()

        conexao.close()