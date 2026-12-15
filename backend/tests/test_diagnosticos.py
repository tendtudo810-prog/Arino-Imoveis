import io
import logging
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.diagnosticos import log_exception_safely


class SafeExceptionLoggingTests(unittest.TestCase):
    def test_logs_callsite_without_exception_message(self):
        output = io.StringIO()
        logger = logging.Logger("safe-exception-test")
        logger.addHandler(logging.StreamHandler(output))

        def fail():
            raise RuntimeError("sensitive-value")

        try:
            fail()
        except RuntimeError as error:
            log_exception_safely(logger, "Falha na operação", error)

        message = output.getvalue()
        self.assertIn("tipo=RuntimeError", message)
        self.assertIn("fail:", message)
        self.assertNotIn("sensitive-value", message)


if __name__ == "__main__":
    unittest.main()
