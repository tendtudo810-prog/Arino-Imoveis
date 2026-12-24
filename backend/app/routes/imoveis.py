
import os
import secrets
import uuid
from decimal import Decimal, InvalidOperation
from pathlib import Path

from flask import (
    Blueprint,
    current_app,
    jsonify,
    request,
    send_from_directory
)
from werkzeug.utils import secure_filename

from app.database.connection import conectar, cursor_com_tempo, fechar_recursos
from app.services.diagnosticos import log_exception_safely
from app.services.autenticacao import obter_sessao, eh_administrador


imoveis_bp = Blueprint("imoveis", __name__, url_prefix="/api")

NOME_COOKIE = "arino_session"

# ==========================================================
# CONFIGURAÇÃO DE IMAGENS
# ==========================================================

BACKEND_ROOT = Path(__file__).resolve().parents[2]
# Em desenvolvimento, usa backend/uploads/imoveis.
# Em produção, configure ARINO_UPLOAD_DIR para um disco persistente ou diretório
# montado de armazenamento externo. O disco local padrão do Render é efêmero.
PASTA_IMAGENS = Path(
    os.environ.get(
        "ARINO_UPLOAD_DIR",
        str(BACKEND_ROOT / "uploads" / "imoveis")
    )
).expanduser().resolve()

FORMATOS_PERMITIDOS = {"jpg", "jpeg", "png", "webp"}
TAMANHO_MAXIMO_IMAGEM = 20 * 1024 * 1024
MAXIMO_FOTOS_IMOVEL = 20


def extensao_permitida(nome):
    return (
        "." in nome
        and nome.rsplit(".", 1)[1].lower() in FORMATOS_PERMITIDOS
    )


def validar_arquivo_imagem(arquivo, nome_seguro):
    """Valida tamanho e assinatura real do arquivo, não apenas a extensão."""
    extensao = nome_seguro.rsplit(".", 1)[-1].lower()
    stream = arquivo.stream

    stream.seek(0, os.SEEK_END)
    tamanho = stream.tell()
    stream.seek(0)
    assinatura = stream.read(12)
    stream.seek(0)

    if tamanho <= 0:
        raise ValueError(f"O arquivo {nome_seguro} está vazio.")

    if tamanho > TAMANHO_MAXIMO_IMAGEM:
        raise ValueError(f"A imagem {nome_seguro} ultrapassa 20 MB.")

    tipo_por_assinatura = None
    extensao_por_tipo = None

    if assinatura.startswith(b"\xff\xd8\xff"):
        tipo_por_assinatura = "image/jpeg"
        extensao_por_tipo = {"jpg", "jpeg"}
    elif assinatura.startswith(b"\x89PNG\r\n\x1a\n"):
        tipo_por_assinatura = "image/png"
        extensao_por_tipo = {"png"}
    elif assinatura.startswith(b"RIFF") and assinatura[8:12] == b"WEBP":
        tipo_por_assinatura = "image/webp"
        extensao_por_tipo = {"webp"}

    if tipo_por_assinatura is None or extensao not in extensao_por_tipo:
        raise ValueError(
            f"O arquivo {nome_seguro} não corresponde a uma imagem JPG, PNG ou WEBP válida."
        )

    return tamanho, tipo_por_assinatura


def caminho_publico_imagem(caminho):
    if not caminho:
        return None

    caminho = str(caminho).replace("\\", "/")

    if caminho.startswith("http://") or caminho.startswith("https://"):
        return caminho

    if not caminho.startswith("/"):
        caminho = "/" + caminho

    return request.host_url.rstrip("/") + caminho


@imoveis_bp.route("/uploads/imoveis/<path:nome_arquivo>", methods=["GET"])
def servir_imagem_imovel(nome_arquivo):
    # Os uploads recebem nomes UUID novos; uma imagem publicada nunca é sobrescrita.
    return send_from_directory(PASTA_IMAGENS, nome_arquivo, max_age=31536000)


# ==========================================================
# AUTENTICAÇÃO ADMINISTRATIVA
# ==========================================================

def verificar_acesso_administrativo():
    token = request.cookies.get(NOME_COOKIE)

    if not token:
        return None, (jsonify({
            "erro": "Autenticação necessária."
        }), 401)

    try:
        sessao = obter_sessao(token)
    except Exception as erro:
        log_exception_safely(
            current_app.logger,
            "Erro ao validar sessão administrativa",
            erro
        )
        return None, (jsonify({
            "erro": "Não foi possível validar a sessão no momento."
        }), 503)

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
    return f"ARI-{secrets.token_hex(4).upper()}"


def obter_decimal(dados, campo, obrigatorio=False, padrao=None):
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
    valor = dados.get(campo, False)

    if isinstance(valor, bool):
        return valor

    if valor in (1, "1", "true", "True", "on"):
        return True

    if valor in (0, "0", "false", "False", "off", None, ""):
        return False

    raise ValueError(f"O campo {campo} possui um valor inválido.")


def converter_valores_imovel(imovel):
    if imovel is None:
        return None

    campos_decimais = (
        "preco",
        "valorCondominio",
        "valorIptu",
        "area",
        "areaConstruida"
    )

    for campo in campos_decimais:
        if campo in imovel and imovel[campo] is not None:
            imovel[campo] = float(imovel[campo])

    campos_booleanos = (
        "destaque",
        "vendido",
        "aceitaFinanciamento",
        "aceitaPermuta"
    )

    for campo in campos_booleanos:
        if campo in imovel:
            imovel[campo] = bool(imovel[campo])

    return imovel


# ==========================================================
# VALIDAÇÃO DOS DADOS DO IMÓVEL
# ==========================================================

def validar_dados_imovel(dados):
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

    for campo in (
        "valor_condominio",
        "valor_iptu",
        "area_total",
        "area_construida"
    ):
        valor = dados_validados[campo]

        if valor is not None and valor < 0:
            raise ValueError(
                f"O campo {campo} não pode ter valor negativo."
            )

    return dados_validados


# ==========================================================
# BUSCAR IMÓVEL POR ID
# ==========================================================

def _consultar_imoveis_com_midias(cursor, id_imovel=None, ordenar_por_criacao=False):
    where = "WHERE i.id_imovel = %s" if id_imovel is not None else ""
    ordem = (
        "i.data_criacao DESC, i.id_imovel DESC, "
        if ordenar_por_criacao else ""
    )
    ordem += (
        "m.imagem_principal DESC, "
        "m.ordem_exibicao ASC, "
        "m.id_midia ASC"
    )

    cursor.execute(f"""
        SELECT
            i.id_imovel AS id,
            i.codigo_imovel AS codigo,
            i.titulo_imovel AS titulo,
            i.descricao_imovel AS descricao,
            i.id_categoria,
            c.nome_categoria AS categoria,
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
            e.cep,
            e.logradouro,
            e.numero,
            e.complemento,
            e.bairro,
            e.cidade,
            e.estado,
            e.pais,
            e.referencia,
            EXISTS(
                SELECT 1
                FROM tbl_destaques d
                WHERE d.id_imovel = i.id_imovel
            ) AS destaque,
            m.id_midia AS midia_id,
            m.caminho_armazenamento AS midia_caminho,
            m.imagem_principal AS midia_imagem_principal,
            m.ordem_exibicao AS midia_ordem_exibicao
        FROM tbl_imoveis i
        LEFT JOIN tbl_enderecos e
            ON e.id_endereco = i.id_endereco
        LEFT JOIN tbl_categorias_imoveis c
            ON c.id_categoria = i.id_categoria
        LEFT JOIN tbl_finalidades_imoveis f
            ON f.id_finalidade = i.id_finalidade
        LEFT JOIN tbl_midias_imoveis m
            ON m.id_imovel = i.id_imovel
        {where}
        ORDER BY {ordem}
    """, (id_imovel,) if id_imovel is not None else ())

    imoveis = {}
    for registro in cursor.fetchall():
        id_registro = registro["id"]
        if id_registro not in imoveis:
            imovel = {
                chave: valor
                for chave, valor in registro.items()
                if not chave.startswith("midia_")
            }
            imovel["fotos"] = []
            imovel["imagemPrincipal"] = None
            imoveis[id_registro] = imovel

        caminho = registro["midia_caminho"]
        if registro["midia_id"] is None or not caminho:
            continue

        imovel = imoveis[id_registro]
        imagem_principal = bool(registro["midia_imagem_principal"])
        imovel["fotos"].append({
            "id_midia": registro["midia_id"],
            "url": caminho_publico_imagem(caminho),
            "imagem_principal": imagem_principal,
            "ordem_exibicao": registro["midia_ordem_exibicao"]
        })
        if imagem_principal or imovel["imagemPrincipal"] is None:
            imovel["imagemPrincipal"] = caminho_publico_imagem(caminho)

    return [
        converter_valores_imovel(imovel)
        for imovel in imoveis.values()
    ]


def buscar_imovel_por_id(cursor, id_imovel):
    imoveis = _consultar_imoveis_com_midias(cursor, id_imovel=id_imovel)
    return imoveis[0] if imoveis else None


# ==========================================================
# OPÇÕES PARA CADASTRO
# ==========================================================

@imoveis_bp.route("/imoveis/<int:id_imovel>", methods=["GET"])
def obter_imovel_publico(id_imovel):
    conexao = conectar()
    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 503
    cursor = None
    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)
        imovel = buscar_imovel_por_id(cursor, id_imovel)
        if (
            imovel is None
            or imovel.get("status") != "disponivel"
            or imovel.get("statusPublicacao") != "publicado"
        ):
            return jsonify({"erro": "Imóvel não encontrado."}), 404
        # O código é um identificador interno e não faz parte da visualização pública.
        imovel.pop("codigo", None)
        resposta = jsonify({"imovel": imovel})
        resposta.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"
        return resposta, 200
    except Exception as erro:
        log_exception_safely(
            current_app.logger,
            "Erro ao buscar imóvel público",
            erro
        )
        return jsonify({"erro": "Não foi possível carregar o imóvel."}), 500
    finally:
        fechar_recursos(conexao, cursor)


@imoveis_bp.route("/imoveis/opcoes", methods=["GET"])
def listar_opcoes_imoveis():
    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Não foi possível conectar ao banco de dados."
        }), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT id_categoria, nome_categoria
            FROM tbl_categorias_imoveis
            WHERE ativo = 1
            ORDER BY nome_categoria
        """)

        categorias = cursor.fetchall()

        cursor.execute("""
            SELECT id_finalidade, nome_finalidade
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
        log_exception_safely(
            current_app.logger,
            "Erro ao consultar opções dos imóveis",
            erro
        )

        return jsonify({
            "erro": "Erro ao consultar as opções dos imóveis."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# LISTAGEM ADMINISTRATIVA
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
        cursor = cursor_com_tempo(conexao, dictionary=True)

        imoveis = _consultar_imoveis_com_midias(
            cursor,
            ordenar_por_criacao=True
        )
        return jsonify(imoveis), 200

    except Exception as erro:
        log_exception_safely(
            current_app.logger,
            "Erro ao listar imóveis administrativos",
            erro
        )

        return jsonify({
            "erro": "Não foi possível carregar os imóveis."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# LISTAGEM PÚBLICA DOS DESTAQUES
# ==========================================================

@imoveis_bp.route("/imoveis", methods=["GET"])
def listar_imoveis_publicos():
    """Lista imóveis publicados e disponíveis para consulta pública."""
    try:
        page = min(max(int(request.args.get("page", 1)), 1), 1000000)
        per_page = min(max(int(request.args.get("per_page", 12)), 1), 50)
    except (TypeError, ValueError):
        return jsonify({"erro": "Parâmetros de paginação inválidos."}), 400

    filtros = [
        "i.status_imovel = %s",
        "i.status_publicacao = %s"
    ]
    parametros = ["disponivel", "publicado"]

    finalidade = request.args.get("finalidade", "").strip()
    if finalidade:
        if finalidade.isdigit():
            filtros.append("f.id_finalidade = %s")
            parametros.append(int(finalidade))
        else:
            filtros.append("f.nome_finalidade = %s")
            parametros.append(finalidade)

    categoria = request.args.get("categoria", "").strip()
    if categoria:
        if categoria.isdigit():
            filtros.append("c.id_categoria = %s")
            parametros.append(int(categoria))
        else:
            filtros.append("c.nome_categoria = %s")
            parametros.append(categoria)

    cidade = request.args.get("cidade", "").strip()
    if cidade:
        filtros.append("e.cidade LIKE %s")
        parametros.append(f"%{cidade}%")

    precos = {}
    for nome_parametro, operador in (
        ("preco_min", ">="),
        ("preco_max", "<=")
    ):
        valor = request.args.get(nome_parametro, "").strip()
        if valor:
            try:
                preco = Decimal(valor)
                if not preco.is_finite() or preco < 0:
                    raise ValueError
            except (InvalidOperation, ValueError):
                return jsonify({"erro": f"Filtro {nome_parametro} inválido."}), 400
            precos[nome_parametro] = preco
            filtros.append(f"i.valor_imovel {operador} %s")
            parametros.append(preco)

    if (
        "preco_min" in precos
        and "preco_max" in precos
        and precos["preco_min"] > precos["preco_max"]
    ):
        return jsonify({
            "erro": "O preço mínimo não pode ser maior que o preço máximo."
        }), 400

    quartos = request.args.get("quartos", "").strip()
    if quartos:
        try:
            quantidade_quartos = int(quartos)
            if quantidade_quartos < 0:
                raise ValueError
        except ValueError:
            return jsonify({"erro": "Filtro quartos inválido."}), 400
        filtros.append("i.quartos >= %s")
        parametros.append(quantidade_quartos)

    where_sql = " AND ".join(filtros)
    offset = (page - 1) * per_page
    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Não foi possível conectar ao banco de dados."}), 500

    cursor = None
    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)
        cursor.execute(f"""
            SELECT COUNT(*) AS total
            FROM tbl_imoveis i
            LEFT JOIN tbl_categorias_imoveis c
                ON c.id_categoria = i.id_categoria
            LEFT JOIN tbl_finalidades_imoveis f
                ON f.id_finalidade = i.id_finalidade
            LEFT JOIN tbl_enderecos e
                ON e.id_endereco = i.id_endereco
            WHERE {where_sql}
        """, tuple(parametros))
        total = cursor.fetchone()["total"]

        cursor.execute(f"""
            SELECT
                i.id_imovel AS id,
                i.titulo_imovel AS titulo,
                i.valor_imovel AS preco,
                c.nome_categoria AS tipo,
                f.nome_finalidade AS finalidade,
                e.cidade,
                e.estado,
                e.bairro,
                (
                    SELECT m.caminho_armazenamento
                    FROM tbl_midias_imoveis m
                    WHERE m.id_imovel = i.id_imovel
                      AND m.caminho_armazenamento IS NOT NULL
                      AND m.caminho_armazenamento <> ''
                    ORDER BY
                        m.imagem_principal DESC,
                        m.ordem_exibicao ASC,
                        m.id_midia ASC
                    LIMIT 1
                ) AS imagemPrincipal,
                i.area_total AS area,
                i.quartos,
                i.banheiros,
                i.vagas,
                i.status_imovel AS status,
                (
                    SELECT d.posicao_destaque
                    FROM tbl_destaques d
                    WHERE d.id_imovel = i.id_imovel
                    ORDER BY d.posicao_destaque ASC
                    LIMIT 1
                ) AS posicao_destaque
            FROM tbl_imoveis i
            LEFT JOIN tbl_categorias_imoveis c
                ON c.id_categoria = i.id_categoria
            LEFT JOIN tbl_finalidades_imoveis f
                ON f.id_finalidade = i.id_finalidade
            LEFT JOIN tbl_enderecos e
                ON e.id_endereco = i.id_endereco
            WHERE {where_sql}
            ORDER BY i.data_publicacao DESC, i.id_imovel DESC
            LIMIT %s OFFSET %s
        """, tuple(parametros + [per_page, offset]))

        imoveis = cursor.fetchall()
        for imovel in imoveis:
            if imovel["preco"] is not None:
                imovel["preco"] = float(imovel["preco"])
            if imovel["area"] is not None:
                imovel["area"] = float(imovel["area"])
            imovel["imagemPrincipal"] = caminho_publico_imagem(
                imovel["imagemPrincipal"]
            )

        total_paginas = (total + per_page - 1) // per_page
        resposta = jsonify({
            "imoveis": imoveis,
            "total": total,
            "paginacao": {
                "page": page,
                "per_page": per_page,
                "total_paginas": total_paginas
            }
        })
        # TTL curto reduz consultas repetidas sem esconder anúncios novos por muito tempo.
        resposta.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"
        return resposta, 200

    except Exception as erro:
        log_exception_safely(
            current_app.logger,
            "Erro ao listar imóveis públicos",
            erro
        )
        return jsonify({"erro": "Não foi possível carregar os imóveis."}), 500
    finally:
        fechar_recursos(conexao, cursor)

@imoveis_bp.route("/imoveis/destaques", methods=["GET"])
def listar_imoveis_destaques():
    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Não foi possível conectar ao banco de dados."
        }), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT
                d.posicao_destaque AS posicao,
                i.id_imovel AS id,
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

            INNER JOIN tbl_imoveis i
                ON i.id_imovel = d.id_imovel

            LEFT JOIN tbl_categorias_imoveis c
                ON c.id_categoria = i.id_categoria

            LEFT JOIN tbl_finalidades_imoveis f
                ON f.id_finalidade = i.id_finalidade

            LEFT JOIN tbl_enderecos e
                ON e.id_endereco = i.id_endereco

            WHERE
                i.status_imovel = 'disponivel'
                AND i.status_publicacao = 'publicado'

            ORDER BY d.posicao_destaque ASC
        """)

        destaques = cursor.fetchall()

        for destaque in destaques:
            if destaque["preco"] is not None:
                destaque["preco"] = float(destaque["preco"])

            destaque["destaque"] = True

            destaque["imagemPrincipal"] = caminho_publico_imagem(
                destaque["imagemPrincipal"]
            )

        resposta = jsonify(destaques)
        resposta.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"
        return resposta, 200

    except Exception as erro:
        log_exception_safely(
            current_app.logger,
            "Erro ao listar imóveis em destaque",
            erro
        )

        return jsonify({
            "erro": "Não foi possível carregar os imóveis em destaque."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# UPLOAD DE FOTOS DO IMÓVEL
# ==========================================================

@imoveis_bp.route(
    "/imoveis/<int:id_imovel>/midias",
    methods=["POST"]
)
def enviar_fotos_imovel(id_imovel):
    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    arquivos = request.files.getlist("fotos")

    if not arquivos:
        return jsonify({
            "erro": "Selecione pelo menos uma imagem."
        }), 400

    arquivos_validos = []

    for arquivo in arquivos:
        if not arquivo or not arquivo.filename:
            continue

        nome_seguro = secure_filename(arquivo.filename)

        if not nome_seguro or not extensao_permitida(nome_seguro):
            return jsonify({
                "erro": f"Formato não permitido: {nome_seguro or 'arquivo sem nome'}"
            }), 400

        try:
            tamanho_bytes, tipo_mime = validar_arquivo_imagem(
                arquivo,
                nome_seguro
            )
        except ValueError as erro:
            return jsonify({"erro": str(erro)}), 400

        arquivos_validos.append({
            "arquivo": arquivo,
            "nome_original": arquivo.filename[:255],
            "nome_seguro": nome_seguro,
            "tamanho_bytes": tamanho_bytes,
            "tipo_mime": tipo_mime,
        })

    if not arquivos_validos:
        return jsonify({
            "erro": "Nenhuma imagem válida foi enviada."
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None
    arquivos_salvos = []
    transacao_confirmada = False

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT id_imovel
            FROM tbl_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        if cursor.fetchone() is None:
            conexao.rollback()
            return jsonify({
                "erro": "Imóvel não encontrado."
            }), 404

        cursor.execute("""
            SELECT COALESCE(MAX(ordem_exibicao), 0) AS ultima_ordem
            FROM tbl_midias_imoveis
            WHERE id_imovel = %s
        """, (id_imovel,))

        ultima_ordem = cursor.fetchone()["ultima_ordem"]

        cursor.execute("""
            SELECT COUNT(*) AS total
            FROM tbl_midias_imoveis
            WHERE id_imovel = %s
        """, (id_imovel,))

        total_existente = cursor.fetchone()["total"]
        total_final = total_existente + len(arquivos_validos)

        if total_final > MAXIMO_FOTOS_IMOVEL:
            conexao.rollback()

            return jsonify({
                "erro": (
                    f"O imóvel permite no máximo {MAXIMO_FOTOS_IMOVEL} fotos. "
                    f"Atualmente existem {total_existente}."
                )
            }), 400

        try:
            PASTA_IMAGENS.mkdir(parents=True, exist_ok=True)
        except OSError as erro_pasta:
            raise RuntimeError(
                "Não foi possível acessar o diretório configurado para as imagens."
            ) from erro_pasta

        for indice, item in enumerate(arquivos_validos):
            arquivo = item["arquivo"]
            extensao = item["nome_seguro"].rsplit(".", 1)[1].lower()
            nome_arquivo = f"{uuid.uuid4().hex}.{extensao}"

            destino = PASTA_IMAGENS / nome_arquivo
            arquivos_salvos.append(destino)
            arquivo.save(destino)

            caminho = f"/api/uploads/imoveis/{nome_arquivo}"
            imagem_principal = (
                1 if total_existente == 0 and indice == 0 else 0
            )

            cursor.execute("""
                INSERT INTO tbl_midias_imoveis (
                    id_imovel,
                    tipo_midia,
                    nome_arquivo,
                    nome_original,
                    caminho_armazenamento,
                    tipo_mime,
                    tamanho_bytes,
                    imagem_principal,
                    ordem_exibicao
                )
                VALUES (%s, 'imagem', %s, %s, %s, %s, %s, %s, %s)
            """, (
                id_imovel,
                nome_arquivo,
                item["nome_original"],
                caminho,
                item["tipo_mime"],
                item["tamanho_bytes"],
                imagem_principal,
                ultima_ordem + indice + 1
            ))

        imovel = buscar_imovel_por_id(cursor, id_imovel)
        conexao.commit()
        transacao_confirmada = True

        return jsonify({
            "mensagem": "Imagens enviadas com sucesso.",
            "imovel": imovel
        }), 201

    except Exception as erro:
        try:
            conexao.rollback()
        except Exception as erro_rollback:
            log_exception_safely(
                current_app.logger,
                "Erro ao desfazer transação do upload",
                erro_rollback
            )

        if not transacao_confirmada:
            for arquivo_salvo in arquivos_salvos:
                try:
                    if arquivo_salvo.is_file():
                        arquivo_salvo.unlink()
                except OSError as erro_arquivo:
                    log_exception_safely(
                        current_app.logger,
                        "Não foi possível limpar arquivo de upload",
                        erro_arquivo
                    )

        log_exception_safely(
            current_app.logger,
            "Erro ao enviar imagens do imóvel",
            erro
        )

        return jsonify({
            "erro": "Não foi possível salvar as imagens."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# EXCLUIR FOTO DO IMÓVEL
# ==========================================================

@imoveis_bp.route(
    "/imoveis/<int:id_imovel>/midias/<int:id_midia>",
    methods=["DELETE"]
)
def excluir_foto_imovel(id_imovel, id_midia):
    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None
    caminho_arquivo = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT id_imovel
            FROM tbl_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        if cursor.fetchone() is None:
            conexao.rollback()
            return jsonify({
                "erro": "Imóvel não encontrado."
            }), 404

        cursor.execute("""
            SELECT
                id_midia,
                caminho_armazenamento,
                imagem_principal
            FROM tbl_midias_imoveis
            WHERE id_midia = %s
              AND id_imovel = %s
            FOR UPDATE
        """, (id_midia, id_imovel))

        midia = cursor.fetchone()

        if midia is None:
            conexao.rollback()
            return jsonify({
                "erro": "Foto não encontrada para este imóvel."
            }), 404

        caminho_arquivo = midia["caminho_armazenamento"]
        era_principal = bool(midia["imagem_principal"])

        cursor.execute("""
            DELETE FROM tbl_midias_imoveis
            WHERE id_midia = %s
              AND id_imovel = %s
        """, (id_midia, id_imovel))

        if era_principal:
            cursor.execute("""
                UPDATE tbl_midias_imoveis
                SET imagem_principal = 0
                WHERE id_imovel = %s
            """, (id_imovel,))

            cursor.execute("""
                SELECT id_midia
                FROM tbl_midias_imoveis
                WHERE id_imovel = %s
                ORDER BY ordem_exibicao ASC, id_midia ASC
                LIMIT 1
                FOR UPDATE
            """, (id_imovel,))

            proxima = cursor.fetchone()

            if proxima:
                cursor.execute("""
                    UPDATE tbl_midias_imoveis
                    SET imagem_principal = 1
                    WHERE id_midia = %s
                """, (proxima["id_midia"],))

        conexao.commit()

        # Exclui o arquivo físico depois da confirmação no banco.
        prefixo = "/api/uploads/imoveis/"

        if caminho_arquivo:
            caminho_normalizado = str(caminho_arquivo).replace("\\", "/")

            if caminho_normalizado.startswith(prefixo):
                nome_arquivo = secure_filename(
                    Path(caminho_normalizado).name
                )

                if nome_arquivo:
                    pasta_segura = PASTA_IMAGENS.resolve()
                    destino = (PASTA_IMAGENS / nome_arquivo).resolve()

                    if destino.parent == pasta_segura and destino.is_file():
                        try:
                            destino.unlink()
                        except OSError as erro_arquivo:
                            log_exception_safely(
                                current_app.logger,
                                "Não foi possível excluir o arquivo físico",
                                erro_arquivo
                            )

        return jsonify({
            "mensagem": "Foto excluída com sucesso."
        }), 200

    except Exception as erro:
        conexao.rollback()

        log_exception_safely(
            current_app.logger,
            "Erro ao excluir foto do imóvel",
            erro
        )

        return jsonify({
            "erro": "Não foi possível excluir a foto."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# DEFINIR IMAGEM PRINCIPAL
# ==========================================================

@imoveis_bp.route(
    "/imoveis/<int:id_imovel>/midias/<int:id_midia>/principal",
    methods=["PUT"]
)
def definir_imagem_principal(id_imovel, id_midia):
    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT id_imovel
            FROM tbl_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        if cursor.fetchone() is None:
            conexao.rollback()
            return jsonify({
                "erro": "Imóvel não encontrado."
            }), 404

        cursor.execute("""
            SELECT id_midia
            FROM tbl_midias_imoveis
            WHERE id_midia = %s
              AND id_imovel = %s
            FOR UPDATE
        """, (id_midia, id_imovel))

        if cursor.fetchone() is None:
            conexao.rollback()
            return jsonify({
                "erro": "Imagem não encontrada para este imóvel."
            }), 404

        cursor.execute("""
            UPDATE tbl_midias_imoveis
            SET imagem_principal = 0
            WHERE id_imovel = %s
        """, (id_imovel,))

        cursor.execute("""
            UPDATE tbl_midias_imoveis
            SET imagem_principal = 1
            WHERE id_midia = %s
              AND id_imovel = %s
        """, (id_midia, id_imovel))

        conexao.commit()

        return jsonify({
            "mensagem": "Imagem principal atualizada."
        }), 200

    except Exception as erro:
        conexao.rollback()

        log_exception_safely(
            current_app.logger,
            "Erro ao definir imagem principal",
            erro
        )

        return jsonify({
            "erro": "Não foi possível atualizar a imagem principal."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# VERIFICAR ELEGIBILIDADE PARA DESTAQUE
# ==========================================================

def verificar_imovel_elegivel(cursor, id_imovel):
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


def validar_id_requisicao(dados, campo):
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


# ==========================================================
# ADICIONAR DESTAQUE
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
        cursor = cursor_com_tempo(conexao, dictionary=True)

        imovel, erro = verificar_imovel_elegivel(cursor, id_imovel)

        if erro:
            conexao.rollback()
            return jsonify({"erro": erro}), 409

        cursor.execute("""
            SELECT posicao_destaque
            FROM tbl_destaques
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        if cursor.fetchone():
            conexao.rollback()
            return jsonify({
                "erro": "Esse imóvel já está nos destaques."
            }), 409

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

        cursor.execute("""
            UPDATE tbl_destaques
            SET id_imovel = %s,
                data_adicao = NOW()
            WHERE posicao_destaque = %s
              AND id_imovel IS NULL
        """, (id_imovel, posicao["posicao_destaque"]))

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
        log_exception_safely(
            current_app.logger,
            "Erro ao adicionar destaque",
            erro
        )

        return jsonify({
            "erro": "Não foi possível adicionar o imóvel aos destaques."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# SUBSTITUIR DESTAQUE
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
        id_atual = validar_id_requisicao(dados, "id_imovel_atual")
        id_novo = validar_id_requisicao(dados, "id_imovel_novo")

        if id_atual == id_novo:
            raise ValueError("Selecione um imóvel diferente do destaque atual.")

    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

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

        imovel, erro = verificar_imovel_elegivel(cursor, id_novo)

        if erro:
            conexao.rollback()
            return jsonify({"erro": erro}), 409

        cursor.execute("""
            SELECT posicao_destaque
            FROM tbl_destaques
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_novo,))

        if cursor.fetchone():
            conexao.rollback()
            return jsonify({
                "erro": "O novo imóvel já está nos destaques."
            }), 409

        cursor.execute("""
            UPDATE tbl_destaques
            SET id_imovel = %s,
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
        log_exception_safely(
            current_app.logger,
            "Erro ao trocar destaque",
            erro
        )

        return jsonify({
            "erro": "Não foi possível substituir o imóvel em destaque."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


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
        return jsonify({"erro": "Dados inválidos."}), 400

    try:
        dados = validar_dados_imovel(dados)
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    if dados["destaque"] and (
        dados["status"] != "disponivel"
        or dados["publicacao"] != "publicado"
    ):
        return jsonify({
            "erro": "Somente imóveis publicados e disponíveis podem ser destacados."
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            INSERT INTO tbl_enderecos (
                cep, logradouro, numero, complemento, bairro,
                cidade, estado, pais, referencia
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

        if dados["destaque"]:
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
                    "erro": "Não há posições disponíveis nos destaques."
                }), 409

            cursor.execute("""
                UPDATE tbl_destaques
                SET id_imovel = %s,
                    data_adicao = NOW()
                WHERE posicao_destaque = %s
                  AND id_imovel IS NULL
            """, (id_imovel, posicao["posicao_destaque"]))

        imovel = buscar_imovel_por_id(cursor, id_imovel)
        conexao.commit()

        return jsonify({
            "mensagem": "Imóvel cadastrado com sucesso.",
            "imovel": imovel
        }), 201

    except Exception as erro:
        conexao.rollback()
        log_exception_safely(
            current_app.logger,
            "Erro ao cadastrar imóvel",
            erro
        )

        return jsonify({
            "erro": "Não foi possível cadastrar o imóvel."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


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
        return jsonify({"erro": "Dados inválidos."}), 400

    try:
        dados = validar_dados_imovel(dados)
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    if dados["destaque"] and (
        dados["status"] != "disponivel"
        or dados["publicacao"] != "publicado"
    ):
        return jsonify({
            "erro": "Somente imóveis publicados e disponíveis podem ser destacados."
        }), 400

    conexao = conectar()

    if conexao is None:
        return jsonify({"erro": "Banco de dados indisponível."}), 500

    cursor = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        cursor.execute("""
            SELECT id_endereco
            FROM tbl_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        imovel_existente = cursor.fetchone()

        if imovel_existente is None:
            conexao.rollback()
            return jsonify({"erro": "Imóvel não encontrado."}), 404

        id_endereco = imovel_existente["id_endereco"]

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

        cursor.execute("""
            SELECT posicao_destaque
            FROM tbl_destaques
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        destaque_existente = cursor.fetchone()

        pode_ser_destaque = (
            dados["status"] == "disponivel"
            and dados["publicacao"] == "publicado"
        )

        if dados["destaque"] and pode_ser_destaque:
            if destaque_existente is None:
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
                        "erro": "Não há posições disponíveis nos destaques."
                    }), 409

                cursor.execute("""
                    UPDATE tbl_destaques
                    SET id_imovel = %s,
                        data_adicao = NOW()
                    WHERE posicao_destaque = %s
                      AND id_imovel IS NULL
                """, (id_imovel, posicao["posicao_destaque"]))

        elif destaque_existente is not None:
            cursor.execute("""
                UPDATE tbl_destaques
                SET id_imovel = NULL
                WHERE id_imovel = %s
            """, (id_imovel,))

        imovel = buscar_imovel_por_id(cursor, id_imovel)
        conexao.commit()

        return jsonify({
            "mensagem": "Imóvel atualizado com sucesso.",
            "imovel": imovel
        }), 200

    except Exception as erro:
        conexao.rollback()
        log_exception_safely(
            current_app.logger,
            "Erro ao editar imóvel",
            erro
        )

        return jsonify({
            "erro": "Não foi possível atualizar o imóvel."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)


# ==========================================================
# EXCLUIR IMÓVEL COMPLETO
# ==========================================================

@imoveis_bp.route("/imoveis/<int:id_imovel>", methods=["DELETE"])
def excluir_imovel(id_imovel):
    sessao, erro_autenticacao = verificar_acesso_administrativo()

    if erro_autenticacao:
        return erro_autenticacao

    conexao = conectar()

    if conexao is None:
        return jsonify({
            "erro": "Banco de dados indisponível."
        }), 500

    cursor = None
    caminhos_imagens = []
    id_endereco = None

    try:
        cursor = cursor_com_tempo(conexao, dictionary=True)

        # 1. Localiza e bloqueia o imóvel.
        cursor.execute("""
            SELECT id_imovel, id_endereco
            FROM tbl_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        imovel = cursor.fetchone()

        if imovel is None:
            conexao.rollback()
            return jsonify({
                "erro": "Imóvel não encontrado."
            }), 404

        id_endereco = imovel["id_endereco"]

        # 2. Busca as imagens associadas ao imóvel.
        cursor.execute("""
            SELECT caminho_armazenamento
            FROM tbl_midias_imoveis
            WHERE id_imovel = %s
            FOR UPDATE
        """, (id_imovel,))

        midias = cursor.fetchall()

        caminhos_imagens = [
            midia["caminho_armazenamento"]
            for midia in midias
            if midia["caminho_armazenamento"]
        ]

        # 3. Libera a posição de destaque, se estiver ocupada.
        cursor.execute("""
            UPDATE tbl_destaques
            SET id_imovel = NULL
            WHERE id_imovel = %s
        """, (id_imovel,))

        # 4. Exclui os registros das imagens.
        cursor.execute("""
            DELETE FROM tbl_midias_imoveis
            WHERE id_imovel = %s
        """, (id_imovel,))

        # 5. Exclui o imóvel.
        cursor.execute("""
            DELETE FROM tbl_imoveis
            WHERE id_imovel = %s
        """, (id_imovel,))

        if cursor.rowcount != 1:
            raise RuntimeError(
                "Não foi possível confirmar a exclusão do imóvel."
            )

        # 6. Exclui o endereço somente se não estiver sendo utilizado.
        if id_endereco is not None:
            cursor.execute("""
                SELECT COUNT(*) AS total
                FROM tbl_imoveis
                WHERE id_endereco = %s
            """, (id_endereco,))

            resultado = cursor.fetchone()

            if resultado["total"] == 0:
                cursor.execute("""
                    DELETE FROM tbl_enderecos
                    WHERE id_endereco = %s
                """, (id_endereco,))

        # 7. Confirma todas as alterações no banco.
        conexao.commit()

        # 8. Remove os arquivos físicos das imagens.
        prefixo = "/api/uploads/imoveis/"
        pasta_segura = PASTA_IMAGENS.resolve()

        for caminho in caminhos_imagens:
            caminho_normalizado = str(caminho).replace("\\", "/")

            if not caminho_normalizado.startswith(prefixo):
                continue

            nome_arquivo = secure_filename(
                Path(caminho_normalizado).name
            )

            if not nome_arquivo:
                continue

            destino = (PASTA_IMAGENS / nome_arquivo).resolve()

            if destino.parent != pasta_segura:
                continue

            if destino.is_file():
                try:
                    destino.unlink()
                except OSError as erro_arquivo:
                    print(
                        "Não foi possível excluir uma imagem:",
                        erro_arquivo
                    )

        return jsonify({
            "mensagem": "Imóvel excluído com sucesso.",
            "id_imovel": id_imovel
        }), 200

    except Exception as erro:
        conexao.rollback()
        log_exception_safely(
            current_app.logger,
            f"Falha ao excluir imóvel id={id_imovel}",
            erro
        )
        if getattr(erro, "errno", None) in (1451, 1452):
            return jsonify({
                "erro": "O banco impediu a exclusao por causa de um registro relacionado. Nenhuma alteracao foi confirmada."
            }), 409
        return jsonify({
            "erro": "Ocorreu um erro interno ao excluir o imovel."
        }), 500

    finally:
        fechar_recursos(conexao, cursor)
