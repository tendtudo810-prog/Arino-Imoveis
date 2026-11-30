
import mysql.connector
from mysql.connector import Error
from dotenv import load_dotenv
from pathlib import Path
import os
import re
from urllib.parse import unquote, urlsplit

# Localiza o diretório backend
BASE_DIR = Path(__file__).resolve().parents[2]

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


def conectar():
    conexao = None

    try:
        conexao = mysql.connector.connect(
            **_obter_parametros_conexao(),
            connection_timeout=10,
            use_pure=True
        )

        if conexao.is_connected():
            print("Conexão com o banco de dados estabelecida!")
            return conexao

        conexao.close()
        return None

    except (Error, UnicodeError, ValueError):
        if conexao is not None:
            try:
                conexao.close()
            except Error:
                pass

        print("Erro ao conectar ao banco de dados MySQL.")
        return None
