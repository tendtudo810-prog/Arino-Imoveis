
import mysql.connector
from mysql.connector import Error
from dotenv import load_dotenv
from pathlib import Path
import os

# Localiza o diretório backend
BASE_DIR = Path(__file__).resolve().parents[2]

# Carrega as variáveis de ambiente
load_dotenv(BASE_DIR / ".env", override=False)


def conectar():
    try:
        conexao = mysql.connector.connect(
            host=os.getenv("DB_HOST"),
            port=int(os.getenv("DB_PORT", 3306)),
            database=os.getenv("DB_NAME"),
            user=os.getenv("DB_USER"),
            password=os.getenv("DB_PASSWORD", ""),
            connection_timeout=10,
            use_pure=True
        )

        if conexao.is_connected():
            print("Conexão com o banco de dados estabelecida!")
            return conexao

    except Error as erro:
        print(f"Erro ao conectar ao banco: {erro}")
        return None
