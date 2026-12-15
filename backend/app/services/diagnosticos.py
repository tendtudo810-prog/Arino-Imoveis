import traceback


def log_exception_safely(logger, context, error):
    frames = traceback.extract_tb(error.__traceback__)
    stack = ",".join(
        f"{frame.name}:{frame.lineno}"
        for frame in frames[-5:]
    )
    errno = getattr(error, "errno", None)
    sqlstate = getattr(error, "sqlstate", None)

    logger.error(
        "%s; tipo=%s; errno=%s; sqlstate=%s; stack=%s",
        context,
        type(error).__name__,
        errno if isinstance(errno, int) else "-",
        sqlstate if isinstance(sqlstate, str) and len(sqlstate) == 5 else "-",
        stack or "-"
    )
