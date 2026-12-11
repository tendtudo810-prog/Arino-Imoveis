"use strict";

// Compatibility entry point for the historical command `node --test js/api.test.js`.
// The application under test is Flask, so the real suite lives in backend/tests.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

test("Flask API integration suite (requires isolated MySQL/TiDB test database)", () => {
  const deps = spawnSync(python, ["-c", "import flask, flask_cors, mysql.connector, werkzeug"], {
    cwd: root,
    encoding: "utf8",
  });
  if (deps.error || deps.status !== 0) {
    const reason = deps.error ? deps.error.message : (deps.stderr || deps.stdout).trim();
    assert.fail(`Dependências Python do backend indisponíveis. Execute: python -m pip install -r backend/requirements.txt\n${reason}`);
  }

  const result = spawnSync(python, ["-m", "unittest", "discover", "-s", "backend/tests", "-v"], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) assert.fail(`Não foi possível iniciar Python: ${result.error.message}`);
  assert.equal(result.status, 0, "A suíte Flask falhou. Veja a saída acima.");
});
