import hashlib
from app.database.connection import conectar

EXPIRACAO_ADMINISTRADOR = "9999-12-31 23:59:59"
MOTIVO_ATIVACAO_EXPIRADA = "ativacao_expirada"


def gerar_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _revogar_sessao(cursor, id_sessao):
    cursor.execute("UPDATE tbl_sessoes SET revogada_em = NOW() WHERE id_sessao = %s AND revogada_em IS NULL", (id_sessao,))


def obter_sessao(token):
    """Valida sessão, ativação e expiração usando o relógio do banco."""
    if not token:
        return None
    conexao = conectar()
    if conexao is None:
        raise RuntimeError("Banco de dados indisponível.")
    cursor = None
    try:
        cursor = conexao.cursor(dictionary=True)
        cursor.execute("""
            SELECT s.id_sessao, s.id_usuario, s.id_administrador,
                   s.expira_em, s.data_criacao,
                   u.nome_usuario, u.email_usuario, u.status_usuario,
                   u.data_cadastro, u.status_ativacao, u.data_ativacao,
                   CASE WHEN u.status_ativacao = 'pendente'
                             AND DATE_ADD(u.data_cadastro, INTERVAL 30 DAY) <= NOW()
                        THEN 1 ELSE 0 END AS ativacao_expirada,
                   a.nome_administrador, a.email_administrador,
                   a.status_administrador
            FROM tbl_sessoes s
            LEFT JOIN tbl_usuarios u ON u.id_usuario = s.id_usuario
            LEFT JOIN tbl_administradores a ON a.id_administrador = s.id_administrador
            WHERE s.token_hash = %s AND s.revogada_em IS NULL
            LIMIT 1
        """, (gerar_hash(token),))
        sessao = cursor.fetchone()
        if sessao is None:
            return None

        if sessao["id_administrador"] is not None:
            if sessao["id_usuario"] is not None or sessao["status_administrador"] != "ativo":
                _revogar_sessao(cursor, sessao["id_sessao"])
                conexao.commit()
                return None
            cursor.execute("UPDATE tbl_sessoes SET expira_em = %s WHERE id_sessao = %s", (EXPIRACAO_ADMINISTRADOR, sessao["id_sessao"]))
            conexao.commit()
            return {"id": sessao["id_administrador"], "nome": sessao["nome_administrador"], "email": sessao["email_administrador"], "tipo_conta": "administrador"}

        if sessao["id_usuario"] is None or sessao["status_usuario"] != "ativo":
            _revogar_sessao(cursor, sessao["id_sessao"])
            conexao.commit()
            return None

        status = sessao["status_ativacao"]
        if status == "expirada" or sessao["ativacao_expirada"]:
            cursor.execute("UPDATE tbl_usuarios SET status_ativacao = 'expirada' WHERE id_usuario = %s AND status_ativacao = 'pendente'", (sessao["id_usuario"],))
            cursor.execute("UPDATE tbl_sessoes SET revogada_em = NOW() WHERE id_usuario = %s AND revogada_em IS NULL", (sessao["id_usuario"],))
            conexao.commit()
            return {"autenticado": False, "motivo": MOTIVO_ATIVACAO_EXPIRADA, "erro": "O prazo de 30 dias para ativar sua conta terminou. Entre em contato com a Arino Imóveis."}
        if status not in ("pendente", "ativada"):
            _revogar_sessao(cursor, sessao["id_sessao"])
            conexao.commit()
            return None

        cursor.execute("SELECT (%s > NOW()) AS sessao_no_prazo, (%s > DATE_SUB(NOW(), INTERVAL 365 DAY)) AS sessao_absoluta_no_prazo", (sessao["expira_em"], sessao["data_criacao"]))
        prazo = cursor.fetchone()
        if not prazo or not prazo["sessao_no_prazo"] or not prazo["sessao_absoluta_no_prazo"]:
            _revogar_sessao(cursor, sessao["id_sessao"])
            conexao.commit()
            return None

        cursor.execute("""
            UPDATE tbl_sessoes SET expira_em = LEAST(
                DATE_ADD(NOW(), INTERVAL 30 DAY),
                DATE_ADD(data_criacao, INTERVAL 365 DAY)
            ) WHERE id_sessao = %s
        """, (sessao["id_sessao"],))
        conexao.commit()
        return {
            "id": sessao["id_usuario"], "nome": sessao["nome_usuario"],
            "email": sessao["email_usuario"], "tipo_conta": "usuario",
            "data_cadastro": sessao["data_cadastro"],
            "status_ativacao": status, "data_ativacao": sessao["data_ativacao"],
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
