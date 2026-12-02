
import mysql.connector
from mysql.connector import Error
from dotenv import load_dotenv
from pathlib import Path
import os
import re
from urllib.parse import unquote, urlsplit

# Localiza o diretório backend
BASE_DIR = Path(__file__).resolve().parents[2]
CA_CERTIFICATE = BASE_DIR / "certificates" / "ca.pem"

# Carrega as variáveis de ambiente
load_dotenv(BASE_DIR / ".env", override=False)


def _obter_parametros_conexao():
    database_url = os.getenv("DATABASE_URL")

    if database_url is not None and database_url.strip():
        try:
            parsed = urlsplit(database_url.strip())

            if parsed.scheme.lower() != "mysql":
                raise ValueError

            if parsed.query or parsed.fragment:
                raise ValueError

            if (
                not parsed.path.startswith("/")
                or "/" in parsed.path[1:]
                or re.search(r"%(?![0-9A-Fa-f]{2})", parsed.username or "")
                or re.search(r"%(?![0-9A-Fa-f]{2})", parsed.password or "")
                or re.search(r"%(?![0-9A-Fa-f]{2})", parsed.path[1:])
            ):
                raise ValueError

            host = parsed.hostname
            usuario = unquote(parsed.username or "", errors="strict")
            senha = unquote(parsed.password or "", errors="strict")
            banco = unquote(parsed.path[1:], errors="strict")
            porta = parsed.port if parsed.port is not None else 3306

            if (
                not host
                or not usuario
                or not senha
                or not banco
                or "/" in banco
                or not 1 <= porta <= 65535
            ):
                raise ValueError

            return {
                "host": host,
                "port": porta,
                "database": banco,
                "user": usuario,
                "password": senha
            }

        except (UnicodeError, ValueError):
            raise ValueError("Configuração DATABASE_URL inválida.") from None

    return {
        "host": os.getenv("DB_HOST"),
        "port": int(os.getenv("DB_PORT", 3306)),
        "database": os.getenv("DB_NAME"),
        "user": os.getenv("DB_USER"),
        "password": os.getenv("DB_PASSWORD", "")
    }


def _sanitizar_mensagem_mysql(mensagem, parametros):
    valores_sensiveis = {
        os.getenv("DATABASE_URL", ""),
        os.getenv("DB_USER", ""),
        os.getenv("DB_PASSWORD", ""),
        parametros.get("user", "") if parametros else "",
        parametros.get("password", "") if parametros else ""
    }

    database_url = os.getenv("DATABASE_URL", "").strip()
    if database_url:
        valores_sensiveis.add(database_url)
        try:
            parsed = urlsplit(database_url)
            for componente in (parsed.username, parsed.password):
                if componente:
                    valores_sensiveis.add(componente)
                    valores_sensiveis.add(unquote(componente, errors="replace"))
        except ValueError:
            pass

    mensagem = str(mensagem or "")
    for valor in sorted(valores_sensiveis, key=len, reverse=True):
        if valor:
            mensagem = mensagem.replace(valor, "[REDACTED]")

    return mensagem


def _fechar_conexao_seguro(conexao):
    if conexao is not None:
        try:
            conexao.close()
        except Error:
            pass


def conectar():
    conexao = None
    parametros = None

    try:
        parametros = _obter_parametros_conexao()
        database_url_configurada = bool(os.getenv("DATABASE_URL", "").strip())
        caminho_ca_configurado = os.getenv("DB_SSL_CA", "").strip()

        if database_url_configurada or caminho_ca_configurado:
            certificado_ca = (
                Path(caminho_ca_configurado).expanduser()
                if caminho_ca_configurado
                else CA_CERTIFICATE
            )
            if not certificado_ca.is_absolute():
                certificado_ca = BASE_DIR / certificado_ca

            parametros.update({
                "ssl_ca": str(certificado_ca),
                "ssl_verify_cert": True,
                "ssl_verify_identity": True
            })

        conexao = mysql.connector.connect(
            **parametros,
            connection_timeout=10,
            use_pure=True
        )

        if conexao.is_connected():
            print("Conexão com o banco de dados estabelecida!")
            return conexao

        conexao.close()
        return None

    except Error as erro:
        _fechar_conexao_seguro(conexao)
        mensagem = _sanitizar_mensagem_mysql(
            getattr(erro, "msg", None) or str(erro),
            parametros
        )
        print(
            "Erro MySQL ao conectar: "
            f"tipo={type(erro).__name__}, "
            f"errno={getattr(erro, 'errno', None)}, "
            f"sqlstate={getattr(erro, 'sqlstate', None)}, "
            f"msg={mensagem}"
        )
        return None

    except (UnicodeError, ValueError) as erro:
        _fechar_conexao_seguro(conexao)
        origem = (
            "DATABASE_URL"
            if os.getenv("DATABASE_URL", "").strip()
            else "variáveis DB_*"
        )
        print(
            "Erro de configuração do banco: "
            f"tipo={type(erro).__name__}; "
            f"a configuração de {origem} é inválida."
        )

        return None
