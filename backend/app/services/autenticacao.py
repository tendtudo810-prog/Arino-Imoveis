import hashlib

from flask import g, has_request_context
from app.database.connection import conectar

EXPIRACAO_ADMINISTRADOR = "9999-12-31 23:59:59"


def gerar_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _expirar_sessao(cursor, id_sessao):
    cursor.execute(
        "UPDATE tbl_sessoes SET expira_em = NOW() WHERE id_sessao = %s",
        (id_sessao,),
    )


def obter_sessao(token):
    """Valida sessão conforme as colunas existentes no schema de produção."""
    if not token:
        return None
    conexao = conectar()
    if conexao is None:
        raise RuntimeError("Banco de dados indisponível.")
    cursor = None
    try:
        cursor = conexao.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT s.id_sessao, s.id_usuario, s.id_administrador,
                   s.expira_em,
                   u.nome_usuario, u.email_usuario, u.telefone_usuario,
                   u.status_usuario,
                   a.nome_administrador, a.email_administrador,
                   a.status_administrador
            FROM tbl_sessoes s
            LEFT JOIN tbl_usuarios u ON u.id_usuario = s.id_usuario
            LEFT JOIN tbl_administradores a ON a.id_administrador = s.id_administrador
            WHERE s.token_hash = %s AND s.expira_em > NOW()
            LIMIT 1
            """,
            (gerar_hash(token),),
        )
        sessao = cursor.fetchone()
        if sessao is None:
            return None

        if sessao["id_administrador"] is not None:
            if sessao["id_usuario"] is not None or sessao["status_administrador"] != "ativo":
                _expirar_sessao(cursor, sessao["id_sessao"])
                conexao.commit()
                return None
            cursor.execute(
                "UPDATE tbl_sessoes SET expira_em = %s WHERE id_sessao = %s",
                (EXPIRACAO_ADMINISTRADOR, sessao["id_sessao"]),
            )
            conexao.commit()
            if has_request_context():
                g.arino_auth_cookie = (token, "administrador")
            return {
                "id": sessao["id_administrador"],
                "nome": sessao["nome_administrador"],
                "email": sessao["email_administrador"],
                "tipo_conta": "administrador",
            }

        if sessao["id_usuario"] is None or sessao["status_usuario"] != "ativo":
            _expirar_sessao(cursor, sessao["id_sessao"])
            conexao.commit()
            return None

        # Só uma sessão comum válida renova o prazo móvel de inatividade.
        cursor.execute(
            "UPDATE tbl_sessoes SET expira_em = DATE_ADD(NOW(), INTERVAL 30 DAY) WHERE id_sessao = %s",
            (sessao["id_sessao"],),
        )
        cursor.execute(
            "SELECT UNIX_TIMESTAMP(expira_em) AS expira_em FROM tbl_sessoes WHERE id_sessao = %s",
            (sessao["id_sessao"],),
        )
        prazo = cursor.fetchone()
        conexao.commit()
        if has_request_context():
            g.arino_auth_cookie = (token, "usuario")
        return {
            "id": sessao["id_usuario"],
            "nome": sessao["nome_usuario"],
            "email": sessao["email_usuario"],
            "telefone": sessao["telefone_usuario"],
            "tipo_conta": "usuario",
            "expira_em": int(prazo["expira_em"]) if prazo and prazo["expira_em"] is not None else None,
        }
    except Exception:
        conexao.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        conexao.close()


def eh_administrador(sessao):
    return sessao is not None and sessao.get("tipo_conta") == "administrador"
