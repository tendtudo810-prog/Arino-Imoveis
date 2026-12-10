"""Run from backend/ once before deploying: python migrations/ativacao_usuarios.py."""
from app.database.connection import conectar


def run():
    conexao = conectar()
    if conexao is None:
        raise RuntimeError("Banco indisponível; migração não aplicada.")
    cursor = None
    try:
        cursor = conexao.cursor()
        cursor.execute("SHOW COLUMNS FROM tbl_usuarios")
        columns = {row[0]: str(row[1]).lower() for row in cursor.fetchall()}
        required = {"id_usuario", "nome_usuario", "email_usuario", "senha_hash", "status_usuario"}
        if required - set(columns):
            raise RuntimeError("tbl_usuarios não corresponde ao esquema esperado; nada foi alterado.")
        for field in ("data_cadastro", "data_ativacao"):
            if field in columns and not columns[field].startswith(("datetime", "timestamp", "date")):
                raise RuntimeError(f"{field} existe com tipo incompatível; nada foi alterado.")
        if "status_ativacao" in columns:
            cursor.execute("SELECT DISTINCT status_ativacao FROM tbl_usuarios WHERE status_ativacao IS NOT NULL")
            values = {str(row[0]).lower() for row in cursor.fetchall()}
            if values - {"pendente", "ativada", "expirada"}:
                raise RuntimeError("status_ativacao contém valores desconhecidos; nada foi alterado.")
        if "data_cadastro" not in columns:
            cursor.execute("ALTER TABLE tbl_usuarios ADD COLUMN data_cadastro DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP")
        if "status_ativacao" not in columns:
            cursor.execute("ALTER TABLE tbl_usuarios ADD COLUMN status_ativacao VARCHAR(20) NOT NULL DEFAULT 'ativada'")
        if "data_ativacao" not in columns:
            cursor.execute("ALTER TABLE tbl_usuarios ADD COLUMN data_ativacao DATETIME NULL DEFAULT NULL")
        cursor.execute("UPDATE tbl_usuarios SET data_cadastro = UTC_TIMESTAMP() WHERE data_cadastro IS NULL")
        cursor.execute("UPDATE tbl_usuarios SET status_ativacao = 'ativada' WHERE status_ativacao IS NULL OR TRIM(status_ativacao) = ''")
        cursor.execute("UPDATE tbl_usuarios SET data_ativacao = data_cadastro WHERE status_ativacao = 'ativada' AND data_ativacao IS NULL")
        conexao.commit()
        print("Migração aplicada; contas existentes preservadas como ativadas.")
    except Exception:
        conexao.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()


if __name__ == "__main__":
    run()
