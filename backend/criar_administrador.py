
from getpass import getpass

from werkzeug.security import generate_password_hash

from app.database.connection import conectar


NOME = "Antônio Arino"
EMAIL = "souantonioarino@gmail.com"


def criar_administrador():
    senha = getpass("Digite a senha do administrador: ")
    confirmar = getpass("Confirme a senha: ")

    if senha != confirmar:
        print("As senhas não coincidem.")
        return

    if len(senha) < 12:
        print("Utilize uma senha com pelo menos 12 caracteres.")
        return

    conexao = conectar()

    if conexao is None:
        print("Não foi possível conectar ao banco.")
        return

    cursor = None

    try:
        cursor = conexao.cursor()

        # Verifica se o e-mail já existe nas duas tabelas
        cursor.execute("""
            SELECT email_usuario
            FROM tbl_usuarios
            WHERE email_usuario = %s

            UNION

            SELECT email_administrador
            FROM tbl_administradores
            WHERE email_administrador = %s
        """, (EMAIL, EMAIL))

        if cursor.fetchone():
            print("Este e-mail já está cadastrado.")
            return

        # Gera o hash da senha
        senha_hash = generate_password_hash(senha)

        # Cadastra o administrador
        cursor.execute("""
            INSERT INTO tbl_administradores
            (nome_administrador, email_administrador, senha_hash)
            VALUES (%s, %s, %s)
        """, (NOME, EMAIL, senha_hash))

        conexao.commit()

        print("Administrador cadastrado com sucesso!")

    except Exception as erro:
        conexao.rollback()
        print("Erro ao cadastrar administrador:", erro)

    finally:
        if cursor is not None:
            cursor.close()

        conexao.close()


if __name__ == "__main__":
    criar_administrador()
