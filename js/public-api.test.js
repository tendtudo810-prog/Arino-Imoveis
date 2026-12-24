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

function createStorage(storage) {
  return {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
}

function createPublicApi(
  fetch,
  storage = new Map(),
  sessionStorage = new Map(),
  extras = {},
) {
  const window = {
    fetch,
    localStorage: createStorage(storage),
    sessionStorage: createStorage(sessionStorage),
    setTimeout,
    clearTimeout,
    ...extras,
  };
  vm.runInNewContext(source, {
    window,
    AbortController,
    Date,
    console: { warn() {} },
  });
  return { api: window.ArinoPublicApi, storage, sessionStorage, window };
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

test("persistent cache stores only whitelisted public property fields", () => {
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
  assert.equal(cached.isFresh, true);
  assert.equal(cached.properties[0].token, undefined);
  assert.equal(cached.properties[0].email, undefined);
});

test("marks old public data stale and removes it after the 24-hour limit", () => {
  const storage = new Map([[
    "arino-public-properties:catalog",
    JSON.stringify({
      version: 2,
      savedAt: Date.now() - 60 * 1000,
      properties: [{ id: 9, titulo: "Imóvel antigo" }],
      partial: false,
    }),
  ]]);
  const { api } = createPublicApi(async () => ({}), storage);

  assert.equal(api.readProperties("catalog").isFresh, false);
  storage.set("arino-public-properties:catalog", JSON.stringify({
    version: 2,
    savedAt: Date.now() - 25 * 60 * 60 * 1000,
    properties: [{ id: 9, titulo: "Imóvel expirado" }],
    partial: false,
  }));
  assert.equal(api.readProperties("catalog"), null);
  assert.equal(storage.has("arino-public-properties:catalog"), false);
});

test("migrates legacy session cache to persistent local storage", () => {
  const sessionStorage = new Map([[
    "arino-public-properties:catalog",
    JSON.stringify({
      version: 1,
      savedAt: Date.now() - 60 * 1000,
      properties: [{ id: 10, titulo: "Cache antigo" }],
    }),
  ]]);
  const { api, storage } = createPublicApi(
    async () => ({}),
    new Map(),
    sessionStorage,
  );

  assert.equal(api.readProperties("catalog").properties[0].id, 10);
  assert.equal(JSON.parse(storage.get("arino-public-properties:catalog")).version, 2);
});

test("falls back to session storage when persistent storage is unavailable", () => {
  const sessionStorage = new Map();
  const { api } = createPublicApi(
    async () => ({}),
    new Map(),
    sessionStorage,
    {
      localStorage: {
        getItem() { throw new Error("Storage blocked"); },
        setItem() { throw new Error("Storage blocked"); },
        removeItem() { throw new Error("Storage blocked"); },
      },
    },
  );

  api.saveProperties("catalog", [{ id: 11, titulo: "Fallback" }]);
  assert.equal(
    JSON.parse(sessionStorage.get("arino-public-properties:catalog")).properties[0].titulo,
    "Fallback",
  );
});

test("shares concurrent requests for the same URL", async () => {
  let calls = 0;
  let resolveFetch;
  const { api } = createPublicApi(() => {
    calls += 1;
    return new Promise((resolve) => { resolveFetch = resolve; });
  });

  const first = api.fetchJSON("https://api.example.test/api/imoveis");
  const second = api.fetchJSON("https://api.example.test/api/imoveis");
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveFetch({ ok: true, json: async () => ({ imoveis: [] }) });
  assert.deepEqual(await Promise.all([first, second]), [
    { imoveis: [] },
    { imoveis: [] },
  ]);
});

test("reuses persistent preloaded details without another API request", async () => {
  let calls = 0;
  const storage = new Map();
  const property = {
    id: 21,
    categoria: "Casa",
    titulo: "Casa pré-carregada",
    descricao: "Descrição pública",
    fotos: [{ url: "https://images.example.test/casa.jpg", id_midia: 7 }],
    codigo: "PRIVATE-CODE",
    email: "private@example.test",
    token: "private-token",
    senha: "private-password",
  };
  const fetch = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ imovel: property }) };
  };
  const { api } = createPublicApi(fetch, storage);

  await api.prefetchPropertyDetails("https://api.example.test", "21");
  assert.equal(calls, 1);
  assert.equal(api.readPropertyDetails(21).property.titulo, "Casa pré-carregada");
  const raw = storage.get("arino-public-properties:details");
  assert.doesNotMatch(raw, /PRIVATE-CODE|private@example\.test|private-token|private-password|id_midia/);

  const nextPageApi = createPublicApi(async () => {
    calls += 1;
    throw new Error("Fresh cache should avoid a request.");
  }, storage).api;
  const cached = await nextPageApi.prefetchPropertyDetails(
    "https://api.example.test",
    21,
  );
  assert.equal(cached.titulo, "Casa pré-carregada");
  assert.equal(calls, 1);
});

test("failed refresh preserves the last valid public detail", async () => {
  const storage = new Map();
  const { api } = createPublicApi(async () => {
    return { ok: false, status: 503 };
  }, storage);
  api.savePropertyDetails(22, {
    id: 22,
    titulo: "Últimos dados válidos",
  });
  const saved = JSON.parse(storage.get("arino-public-properties:details"));
  saved.details[0].savedAt = Date.now() - 60 * 1000;
  storage.set("arino-public-properties:details", JSON.stringify(saved));

  await assert.rejects(
    api.prefetchPropertyDetails("https://api.example.test", 22, {
      retryDelayMs: 0,
    }),
  );
  const stillSaved = api.readPropertyDetails(22);
  assert.equal(stillSaved.property.titulo, "Últimos dados válidos");
  assert.equal(stillSaved.isFresh, false);
});

test("a failed prefetch does not prevent the normal detail request", async () => {
  let calls = 0;
  const { api } = createPublicApi(async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 404 };
    return {
      ok: true,
      json: async () => ({ imovel: { id: 23, titulo: "Detalhe normal" } }),
    };
  });

  await assert.rejects(
    api.prefetchPropertyDetails("https://api.example.test", 23),
  );
  const property = await api.fetchPropertyDetails(
    "https://api.example.test",
    23,
  );
  assert.equal(property.titulo, "Detalhe normal");
  assert.equal(calls, 2);
});

test("property prefetch responds to mouse, keyboard, and mobile visibility with a strict limit", async () => {
  let calls = 0;
  let intersectionObserver;
  class FakeIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.cards = [];
      intersectionObserver = this;
    }
    observe(card) { this.cards.push(card); }
    unobserve() {}
    disconnect() {}
    trigger(card) {
      this.callback([{ target: card, isIntersecting: true }]);
    }
  }
  const { api } = createPublicApi(async (url) => {
    calls += 1;
    const id = Number(url.split("/").pop());
    return {
      ok: true,
      json: async () => ({ imovel: { id, titulo: `Imóvel ${id}` } }),
    };
  }, new Map(), new Map(), { IntersectionObserver: FakeIntersectionObserver });
  const listeners = new Map();
  const cards = Array.from({ length: 6 }, (_, index) => ({
    dataset: { propertyId: String(index + 1) },
  }));
  const container = {
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener() {},
    querySelectorAll: () => cards,
  };
  const prefetcher = api.createPropertyPrefetcher(
    "https://api.example.test",
    { maxPrefetches: 3 },
  );
  prefetcher.observe(container);
  assert.equal(intersectionObserver.options.rootMargin, "400px 0px");

  const target = { closest: () => cards[0] };
  listeners.get("pointerover")({
    pointerType: "mouse",
    target,
    relatedTarget: null,
  });
  listeners.get("focusin")({ target });
  listeners.get("pointerdown")({
    pointerType: "touch",
    target: { closest: () => cards[1] },
  });
  cards.slice(2).forEach((card) => intersectionObserver.trigger(card));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(calls, 3);
  assert.equal(intersectionObserver.cards.length, cards.length);
});
