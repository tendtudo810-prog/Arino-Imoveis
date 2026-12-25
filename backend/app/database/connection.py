
import os
import re
from pathlib import Path
from threading import Lock
from time import perf_counter, sleep
from typing import Any, Optional
from urllib.parse import unquote, urlsplit

from dotenv import load_dotenv
from flask import g, has_request_context, request
from mysql.connector import Error
from mysql.connector.errors import PoolError
from mysql.connector.pooling import MySQLConnectionPool, PooledMySQLConnection

# Localiza o diretório backend
BASE_DIR = Path(__file__).resolve().parents[2]
CA_CERTIFICATE = BASE_DIR / "certificates" / "ca.pem"
# Connector/Python eagerly opens every pool connection during initialization.
# Keep the cold-start burst bounded; deployments can override this after
# measuring their database connection budget and concurrent request load.
DEFAULT_POOL_SIZE = 4
DEFAULT_POOL_ACQUIRE_TIMEOUT = 5.0
DEFAULT_POOL_RETRY_INTERVAL = 0.05
_connection_pool: Optional[MySQLConnectionPool] = None
_pool_lock = Lock()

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


def _contexto_performance():
    if not has_request_context():
        return "background", "background"
    return (
        getattr(g, "arino_request_id", "unassigned"),
        request.endpoint or "unknown"
    )


def _log_db_performance(
    evento: str,
    request_id: Optional[str] = None,
    endpoint: Optional[str] = None,
    **campos: Any
) -> None:
    contexto_request_id, contexto_endpoint = _contexto_performance()
    request_id = request_id or contexto_request_id
    endpoint = endpoint or contexto_endpoint
    detalhes = " ".join(f"{nome}={valor}" for nome, valor in campos.items())
    sufixo = f" {detalhes}" if detalhes else ""
    print(
        f"[db-performance] event={evento} "
        f"request_id={request_id} endpoint={endpoint}{sufixo}"
    )


def fechar_recursos(conexao: Any, cursor: Any = None) -> None:
    try:
        if cursor is not None:
            inicio = perf_counter()
            resultado = "sucesso"
            try:
                cursor.close()
            except Exception as erro:
                resultado = "erro"
                print(
                    "[db-cleanup] event=cursor_close "
                    f"result=erro tipo={type(erro).__name__}"
                )
            finally:
                _log_db_performance(
                    "cursor_close",
                    duration_ms=f"{(perf_counter() - inicio) * 1000:.2f}",
                    result=resultado
                )
    finally:
        if conexao is not None:
            inicio = perf_counter()
            resultado = "sucesso"
            try:
                conexao.close()
            except Exception as erro:
                resultado = "erro"
                print(
                    "[db-cleanup] event=connection_close "
                    f"result=erro tipo={type(erro).__name__}"
                )
            finally:
                _log_db_performance(
                    "pool_release",
                    duration_ms=f"{(perf_counter() - inicio) * 1000:.2f}",
                    result=resultado,
                    operation="pooled_close",
                    includes_reset_session="true"
                )


def _ler_inteiro_positivo(nome: str, padrao: int) -> int:
    valor = os.getenv(nome, "").strip()
    if not valor:
        return padrao
    try:
        convertido = int(valor)
    except ValueError:
        raise ValueError(f"Configuração {nome} inválida.") from None
    if convertido < 1:
        raise ValueError(f"Configuração {nome} inválida.")
    return convertido


def _ler_float_positivo(nome: str, padrao: float) -> float:
    valor = os.getenv(nome, "").strip()
    if not valor:
        return padrao
    try:
        convertido = float(valor)
    except ValueError:
        raise ValueError(f"Configuração {nome} inválida.") from None
    if not 0 < convertido <= 60:
        raise ValueError(f"Configuração {nome} inválida.")
    return convertido


def _ler_booleano(nome: str) -> Optional[bool]:
    valor = os.getenv(nome, "").strip().lower()
    if not valor:
        return None
    if valor in {"1", "true", "yes", "on"}:
        return True
    if valor in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"Configuração {nome} inválida.")


def _obter_configuracao_pool():
    return {
        "pool_size": _ler_inteiro_positivo("DB_POOL_SIZE", DEFAULT_POOL_SIZE),
        "acquire_timeout": _ler_float_positivo(
            "DB_POOL_ACQUIRE_TIMEOUT",
            DEFAULT_POOL_ACQUIRE_TIMEOUT
        ),
        "retry_interval": _ler_float_positivo(
            "DB_POOL_RETRY_INTERVAL",
            DEFAULT_POOL_RETRY_INTERVAL
        ),
    }


def _configurar_tls(parametros: dict[str, Any]) -> None:
    ssl_enabled = _ler_booleano("DB_SSL_ENABLED")
    caminho_ca = os.getenv("DB_SSL_CA", "").strip()

    if ssl_enabled is None:
        ssl_enabled = bool(caminho_ca)

    if not ssl_enabled:
        return

    certificado_ca = (
        Path(caminho_ca).expanduser()
        if caminho_ca
        else CA_CERTIFICATE
    )
    if not certificado_ca.is_absolute():
        certificado_ca = BASE_DIR / certificado_ca

    parametros.update({
        "ssl_ca": str(certificado_ca),
        "ssl_verify_cert": True,
        "ssl_verify_identity": True
    })


class CursorMedido:
    def __init__(
        self,
        cursor: Any,
        endpoint: str,
        request_id: Optional[str] = None
    ) -> None:
        self._cursor = cursor
        self._endpoint = endpoint
        self._request_id = request_id or _contexto_performance()[0]
        self._query_index = 0

    def _medir(
        self,
        evento: str,
        operacao: str,
        metodo: Any,
        *args: Any,
        **kwargs: Any
    ) -> Any:
        inicio = perf_counter()
        resultado = "sucesso"
        try:
            return metodo(*args, **kwargs)
        except Exception:
            resultado = "erro"
            raise
        finally:
            duracao_ms = (perf_counter() - inicio) * 1000
            _log_db_performance(
                evento,
                request_id=self._request_id,
                endpoint=self._endpoint,
                query_index=self._query_index,
                operation=operacao,
                duration_ms=f"{duracao_ms:.2f}",
                result=resultado
            )

    def execute(self, *args: Any, **kwargs: Any) -> Any:
        self._query_index += 1
        return self._medir(
            "sql",
            "execute",
            self._cursor.execute,
            *args,
            **kwargs
        )

    def executemany(self, *args: Any, **kwargs: Any) -> Any:
        self._query_index += 1
        return self._medir(
            "sql",
            "executemany",
            self._cursor.executemany,
            *args,
            **kwargs
        )

    def fetchone(self) -> Any:
        return self._medir("sql_fetch", "fetchone", self._cursor.fetchone)

    def fetchmany(self, *args: Any, **kwargs: Any) -> Any:
        return self._medir(
            "sql_fetch",
            "fetchmany",
            self._cursor.fetchmany,
            *args,
            **kwargs
        )

    def fetchall(self) -> Any:
        return self._medir("sql_fetch", "fetchall", self._cursor.fetchall)

    def __getattr__(self, nome: str) -> Any:
        return getattr(self._cursor, nome)


def cursor_com_tempo(conexao: Any, **kwargs: Any) -> CursorMedido:
    request_id, endpoint = _contexto_performance()
    return CursorMedido(
        conexao.cursor(**kwargs),
        endpoint,
        request_id=request_id
    )


def _obter_pool() -> Optional[MySQLConnectionPool]:
    global _connection_pool

    if _connection_pool is not None:
        return _connection_pool

    with _pool_lock:
        if _connection_pool is not None:
            return _connection_pool

        inicio = perf_counter()
        parametros = None
        resultado = "erro"
        pool_size = "unknown"

        try:
            parametros = _obter_parametros_conexao()
            pool_config = _obter_configuracao_pool()
            pool_size = pool_config["pool_size"]
            _configurar_tls(parametros)

            parametros.update({
                "connection_timeout": 10,
                "read_timeout": 10,
                "write_timeout": 10,
                "use_pure": True
            })

            pool = MySQLConnectionPool(
                pool_name="arino_imoveis",
                pool_size=pool_config["pool_size"],
                pool_reset_session=True,
                **parametros
            )
            _connection_pool = pool
            resultado = "sucesso"
            return pool

        except PoolError as erro:
            print(
                "Erro MySQL ao inicializar o pool: "
                f"tipo={type(erro).__name__}, "
                f"duration_ms={(perf_counter() - inicio) * 1000:.2f}, "
                f"msg={_sanitizar_mensagem_mysql(str(erro), parametros)}"
            )
            return None

        except Error as erro:
            mensagem = _sanitizar_mensagem_mysql(
                getattr(erro, "msg", None) or str(erro),
                parametros
            )
            print(
                "Erro MySQL ao inicializar o pool: "
                f"tipo={type(erro).__name__}, "
                f"errno={getattr(erro, 'errno', None)}, "
                f"sqlstate={getattr(erro, 'sqlstate', None)}, "
                f"duration_ms={(perf_counter() - inicio) * 1000:.2f}, "
                f"msg={mensagem}"
            )
            return None

        except (UnicodeError, ValueError):
            origem = (
                "DATABASE_URL"
                if os.getenv("DATABASE_URL", "").strip()
                else "variáveis DB_*"
            )
            print(
                "Erro de configuração do banco: "
                f"duration_ms={(perf_counter() - inicio) * 1000:.2f}; "
                f"a configuração de {origem} é inválida."
            )
            return None
        finally:
            _log_db_performance(
                "pool_init",
                duration_ms=f"{(perf_counter() - inicio) * 1000:.2f}",
                pool_size=pool_size,
                result=resultado
            )


def conectar() -> Optional[PooledMySQLConnection]:
    pool = _obter_pool()
    if pool is None:
        return None

    inicio = perf_counter()
    try:
        pool_config = _obter_configuracao_pool()
    except (UnicodeError, ValueError):
        _log_db_performance(
            "pool_acquire",
            duration_ms="0.00",
            result="erro",
            motivo="configuracao_pool_invalida"
        )
        return None
    deadline = inicio + pool_config["acquire_timeout"]

    while True:
        try:
            conexao = pool.get_connection()
            _log_db_performance(
                "pool_acquire",
                duration_ms=f"{(perf_counter() - inicio) * 1000:.2f}",
                result="sucesso"
            )
            return conexao

        except PoolError as erro:
            agora = perf_counter()
            if agora >= deadline:
                _log_db_performance(
                    "pool_acquire",
                    duration_ms=f"{(agora - inicio) * 1000:.2f}",
                    result="timeout",
                    tipo=type(erro).__name__
                )
                return None
            sleep(min(pool_config["retry_interval"], deadline - agora))

        except Error as erro:
            _log_db_performance(
                "pool_acquire",
                duration_ms=f"{(perf_counter() - inicio) * 1000:.2f}",
                result="erro",
                tipo=type(erro).__name__
            )
            mensagem = _sanitizar_mensagem_mysql(
                getattr(erro, "msg", None) or str(erro),
                None
            )
            print(
                "Erro MySQL ao obter conexão do pool: "
                f"tipo={type(erro).__name__}, "
                f"errno={getattr(erro, 'errno', None)}, "
                f"sqlstate={getattr(erro, 'sqlstate', None)}, "
                f"msg={mensagem}"
            )
            return None
