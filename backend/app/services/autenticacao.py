
import hashlib

from app.database.connection import conectar


# Data máxima suportada pelo DATETIME do MySQL.
EXPIRACAO_ADMINISTRADOR = "9999-12-31 23:59:59"


def gerar_hash(token):
    """Gera o hash SHA-256 do token da sessão."""
    return hashlib.sha256(token.encode()).hexdigest()


def obter_sessao(token):
    """
    Verifica se o token corresponde a uma sessão válida.

    Administrador:
    - Não possui expiração por inatividade.
    - Não possui limite absoluto de duração.

    Usuário:
    - Expira após 30 dias de inatividade.
    - Possui limite absoluto de 365 dias.
    """

    if not token:
        return None

    token_hash = gerar_hash(token)

    conexao = conectar()

    if conexao is None:
        raise RuntimeError("Banco de dados indisponível.")

    cursor = None

    try:
        cursor = conexao.cursor(dictionary=True)

        cursor.execute("""
            SELECT
                s.id_sessao,
                s.id_usuario,
                s.id_administrador,

                u.nome_usuario,
                u.email_usuario,
                u.status_usuario,

                a.nome_administrador,
                a.email_administrador,
                a.status_administrador

            FROM tbl_sessoes s

            LEFT JOIN tbl_usuarios u
                ON u.id_usuario = s.id_usuario

            LEFT JOIN tbl_administradores a
                ON a.id_administrador = s.id_administrador

            WHERE s.token_hash = %s
              AND s.revogada_em IS NULL

              AND (
                  (
                      s.id_administrador IS NOT NULL
                      AND s.id_usuario IS NULL
                      AND a.id_administrador IS NOT NULL
                      AND a.status_administrador = 'ativo'
                  )

                  OR

                  (
                      s.id_usuario IS NOT NULL
                      AND s.id_administrador IS NULL
                      AND u.id_usuario IS NOT NULL
                      AND u.status_usuario = 'ativo'
                      AND s.expira_em > NOW()
                      AND s.data_criacao > DATE_SUB(
                          NOW(), INTERVAL 365 DAY
                      )
                  )
              )
        """, (token_hash,))

        sessao = cursor.fetchone()

        if sessao is None:
            cursor.execute("""
                UPDATE tbl_sessoes
                SET revogada_em = NOW()
                WHERE token_hash = %s
                  AND revogada_em IS NULL
            """, (token_hash,))

            conexao.commit()
            return None

        if sessao["id_administrador"] is not None:

            tipo_conta = "administrador"
            id_conta = sessao["id_administrador"]
            nome = sessao["nome_administrador"]
            email = sessao["email_administrador"]

            # Mantém a sessão administrativa sem expiração.
            cursor.execute("""
                UPDATE tbl_sessoes
                SET expira_em = %s
                WHERE id_sessao = %s
            """, (
                EXPIRACAO_ADMINISTRADOR,
                sessao["id_sessao"]
            ))

        else:

            tipo_conta = "usuario"
            id_conta = sessao["id_usuario"]
            nome = sessao["nome_usuario"]
            email = sessao["email_usuario"]

            # Renova a sessão do cliente por mais 30 dias,
            # respeitando o limite absoluto de 365 dias.
            cursor.execute("""
                UPDATE tbl_sessoes
                SET expira_em = LEAST(
                    DATE_ADD(NOW(), INTERVAL 30 DAY),
                    DATE_ADD(data_criacao, INTERVAL 365 DAY)
                )
                WHERE id_sessao = %s
            """, (sessao["id_sessao"],))

        conexao.commit()

        return {
            "id": id_conta,
            "nome": nome,
            "email": email,
            "tipo_conta": tipo_conta
        }

    except Exception:
        conexao.rollback()
        raise

    finally:
        if cursor is not None:
            cursor.close()

        conexao.close()


def eh_administrador(sessao):
    """Verifica se uma sessão pertence a um administrador."""

    return (
        sessao is not None
        and sessao.get("tipo_conta") == "administrador"
    )
