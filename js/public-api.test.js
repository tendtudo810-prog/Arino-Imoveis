"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "public-api.js"),
  "utf8",
);

function createPublicApi(fetch, storage = new Map()) {
  const window = {
    fetch,
    sessionStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(source, {
    window,
    AbortController,
    Date,
    console: { warn() {} },
  });
  return { api: window.ArinoPublicApi, storage };
}

test("returns normal API responses without retrying", async () => {
  let calls = 0;
  const { api } = createPublicApi(async () => {
    calls += 1;
    return { ok: true, json: async () => ({ imoveis: [] }) };
  });

  assert.deepEqual(
    await api.fetchJSON("https://api.example.test/api/imoveis"),
    { imoveis: [] },
  );
  assert.equal(calls, 1);
});

test("retries one transient HTTP failure sequentially", async () => {
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  const { api } = createPublicApi(async () => {
    calls += 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    if (calls === 1) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ imoveis: [1] }) };
  });

  const result = await api.fetchJSON("https://api.example.test/api/imoveis", {
    retryDelayMs: 0,
  });

  assert.deepEqual(result, { imoveis: [1] });
  assert.equal(calls, 2);
  assert.equal(maxActive, 1);
});

test("does not retry a permanent client error", async () => {
  let calls = 0;
  const { api } = createPublicApi(async () => {
    calls += 1;
    return { ok: false, status: 404 };
  });

  await assert.rejects(
    api.fetchJSON("https://api.example.test/api/imoveis", {
      retryDelayMs: 0,
    }),
    (error) => error.status === 404 && error.retryable === false,
  );
  assert.equal(calls, 1);
});

test("retries an HTML or malformed response returned during service startup", async () => {
  let calls = 0;
  const { api } = createPublicApi(async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: true,
        json: async () => { throw new SyntaxError("unexpected HTML"); },
      };
    }
    return { ok: true, json: async () => ({ imoveis: [] }) };
  });

  assert.deepEqual(
    await api.fetchJSON("https://api.example.test/api/imoveis", {
      retryDelayMs: 0,
    }),
    { imoveis: [] },
  );
  assert.equal(calls, 2);
});

test("retries a timed-out request once and then returns success", async () => {
  let calls = 0;
  const { api } = createPublicApi((_url, options) => {
    calls += 1;
    if (calls > 1) {
      return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    }
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
  });

  const result = await api.fetchJSON("https://api.example.test/api/imoveis", {
    totalTimeoutMs: 1000,
    firstAttemptTimeoutMs: 10,
    retryDelayMs: 0,
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(calls, 2);
});

test("keeps both timed-out attempts within the configured total budget", async () => {
  let calls = 0;
  const { api } = createPublicApi((_url, options) => {
    calls += 1;
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
  });
  const startedAt = Date.now();

  await assert.rejects(
    api.fetchJSON("https://api.example.test/api/imoveis", {
      totalTimeoutMs: 500,
      firstAttemptTimeoutMs: 150,
      retryDelayMs: 0,
    }),
    (error) => error.name === "TimeoutError",
  );

  const duration = Date.now() - startedAt;
  assert.equal(calls, 2);
  assert.ok(duration >= 450 && duration < 1500);
});

test("session cache stores only whitelisted public property fields", () => {
  const { api, storage } = createPublicApi(async () => ({}));
  api.saveProperties("catalog", [{
    id: 8,
    titulo: "Casa de teste",
    preco: 300000,
    email: "private@example.test",
    token: "never-store",
    senha: "never-store",
  }]);

  const raw = storage.get("arino-public-properties:catalog");
  assert.doesNotMatch(raw, /private@example\.test|never-store/);
  const cached = api.readProperties("catalog");
  assert.equal(cached.properties[0].titulo, "Casa de teste");
  assert.equal(cached.properties[0].preco, 300000);
  assert.equal(cached.properties[0].token, undefined);
  assert.equal(cached.properties[0].email, undefined);
});

test("ignores expired session cache entries", () => {
  const storage = new Map([[
    "arino-public-properties:catalog",
    JSON.stringify({
      version: 1,
      savedAt: Date.now() - 25 * 60 * 60 * 1000,
      properties: [{ id: 9, titulo: "Imóvel antigo" }],
    }),
  ]]);
  const { api } = createPublicApi(async () => ({}), storage);

  assert.equal(api.readProperties("catalog"), null);
  assert.equal(storage.has("arino-public-properties:catalog"), false);
});
