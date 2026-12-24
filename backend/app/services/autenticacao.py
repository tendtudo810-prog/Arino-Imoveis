import hashlib

from flask import g, has_request_context
from app.database.connection import conectar, cursor_com_tempo, fechar_recursos

EXPIRACAO_ADMINISTRADOR = "9999-12-31 23:59:59"
RENOVAR_SESSAO_USUARIO_ANTES_SEGUNDOS = 15 * 24 * 60 * 60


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
        cursor = cursor_com_tempo(conexao, dictionary=True)
        cursor.execute(
            """
            SELECT s.id_sessao, s.id_usuario, s.id_administrador,
                   s.expira_em,
                   UNIX_TIMESTAMP(s.expira_em) AS expira_em_timestamp,
                   UNIX_TIMESTAMP(DATE_ADD(NOW(), INTERVAL 30 DAY)) AS proxima_expiracao_usuario,
                   TIMESTAMPDIFF(SECOND, NOW(), s.expira_em) AS segundos_ate_expiracao,
                   (s.expira_em < '9999-12-31 23:59:59') AS requer_renovacao_administrador,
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
            if sessao["requer_renovacao_administrador"]:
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
        expira_em = sessao["expira_em_timestamp"]
        if sessao["segundos_ate_expiracao"] <= RENOVAR_SESSAO_USUARIO_ANTES_SEGUNDOS:
            cursor.execute(
                "UPDATE tbl_sessoes SET expira_em = DATE_ADD(NOW(), INTERVAL 30 DAY) WHERE id_sessao = %s",
                (sessao["id_sessao"],),
            )
            conexao.commit()
            expira_em = sessao["proxima_expiracao_usuario"]
        if has_request_context():
            g.arino_auth_cookie = (token, "usuario")
        return {
            "id": sessao["id_usuario"],
            "nome": sessao["nome_usuario"],
            "email": sessao["email_usuario"],
            "telefone": sessao["telefone_usuario"],
            "tipo_conta": "usuario",
            "expira_em": int(expira_em) if expira_em is not None else None,
        }
    except Exception:
        conexao.rollback()
        raise
    finally:
        fechar_recursos(conexao, cursor)


def eh_administrador(sessao):
    return sessao is not None and sessao.get("tipo_conta") == "administrador"
