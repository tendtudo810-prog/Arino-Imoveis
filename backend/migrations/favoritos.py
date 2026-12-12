"""Create the favorites relation after reviewing the generated DDL.

Run from backend/: python -m migrations.favoritos (plan only), then add --apply
only after checking the target schema and approving the production change.
"""
import argparse
import re

from app.database.connection import conectar


INTEGER_TYPE = re.compile(
    r"^(?:tinyint|smallint|mediumint|int|bigint)(?:\(\d+\))?(?: unsigned)?$",
    re.IGNORECASE,
)


def build_ddl(cursor):
    cursor.execute("SELECT DATABASE() AS schema_name")
    schema_name = cursor.fetchone()[0]
    if not schema_name:
        raise RuntimeError("Nenhum schema MySQL está selecionado.")

    cursor.execute(
        """SELECT TABLE_NAME, ENGINE
           FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = %s
             AND TABLE_NAME IN ('tbl_usuarios', 'tbl_imoveis', 'tbl_favoritos')""",
        (schema_name,),
    )
    tables = {row[0]: row[1] for row in cursor.fetchall()}
    if "tbl_favoritos" in tables:
        raise RuntimeError(
            "tbl_favoritos já existe; inspecione sua estrutura antes de decidir qualquer migração."
        )
    for table in ("tbl_usuarios", "tbl_imoveis"):
        if table not in tables:
            raise RuntimeError(f"A tabela {table} não existe no schema ativo.")
        if (tables[table] or "").upper() != "INNODB":
            raise RuntimeError(f"{table} não usa InnoDB; nenhuma alteração foi feita.")

    cursor.execute(
        """SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY
           FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = %s
             AND ((TABLE_NAME = 'tbl_usuarios' AND COLUMN_NAME = 'id_usuario')
               OR (TABLE_NAME = 'tbl_imoveis' AND COLUMN_NAME = 'id_imovel'))""",
        (schema_name,),
    )
    columns = {(row[0], row[1]): row for row in cursor.fetchall()}
    usuario = columns.get(("tbl_usuarios", "id_usuario"))
    imovel = columns.get(("tbl_imoveis", "id_imovel"))
    for row, label in ((usuario, "tbl_usuarios.id_usuario"), (imovel, "tbl_imoveis.id_imovel")):
        if row is None or row[3] != "NO" or row[4] not in ("PRI", "UNI"):
            raise RuntimeError(f"{label} não é uma chave única NOT NULL compatível.")
        if not INTEGER_TYPE.fullmatch(row[2]):
            raise RuntimeError(f"Tipo inesperado para {label}: {row[2]!r}.")

    return f"""CREATE TABLE `tbl_favoritos` (
  `id_usuario` {usuario[2]} NOT NULL,
  `id_imovel` {imovel[2]} NOT NULL,
  PRIMARY KEY (`id_usuario`, `id_imovel`),
  KEY `idx_tbl_favoritos_id_imovel` (`id_imovel`),
  CONSTRAINT `fk_tbl_favoritos_usuario`
    FOREIGN KEY (`id_usuario`) REFERENCES `tbl_usuarios` (`id_usuario`) ON DELETE CASCADE,
  CONSTRAINT `fk_tbl_favoritos_imovel`
    FOREIGN KEY (`id_imovel`) REFERENCES `tbl_imoveis` (`id_imovel`) ON DELETE CASCADE
) ENGINE=InnoDB"""


def run(apply=False):
    conexao = conectar()
    if conexao is None:
        raise RuntimeError("Banco indisponível; migração não aplicada.")
    cursor = None
    try:
        cursor = conexao.cursor()
        ddl = build_ddl(cursor)
        print("DDL planejado (nenhuma alteração aplicada):")
        print(ddl + ";")
        if not apply:
            return
        cursor.execute(ddl)
        conexao.commit()
        print("Tabela de favoritos criada.")
    except Exception:
        conexao.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--apply",
        action="store_true",
        help="aplica a criação aditiva depois de revisar o DDL impresso",
    )
    run(apply=parser.parse_args().apply)
