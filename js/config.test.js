"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const configSource = fs.readFileSync(
  path.join(__dirname, "config.js"),
  "utf8",
);
const authUiSource = fs.readFileSync(
  path.join(__dirname, "usuario-logado.js"),
  "utf8",
);
const loginSource = fs.readFileSync(
  path.join(__dirname, "login.js"),
  "utf8",
);
const signupSource = fs.readFileSync(
  path.join(__dirname, "cadastro.js"),
  "utf8",
);

function createAuthHandoff() {
  const values = new Map();
  const window = {
    location: { hostname: "localhost" },
    sessionStorage: {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
  };
  vm.runInNewContext(configSource, {
    window,
    Date,
    console: { warn() {} },
  });
  return { window, values };
}

test("auth handoff is one-use and stores only the minimal UI profile", () => {
  const { window, values } = createAuthHandoff();
  const stored = window.ArinoAuthHandoff.store("usuario", {
    id: 17,
    nome: "Cliente",
    email: "private@example.test",
    telefone: "555-0100",
    token: "must-not-be-stored",
  });

  assert.equal(stored, true);
  const raw = JSON.parse(values.get("arino-auth-handoff"));
  assert.deepEqual(Object.keys(raw.usuario).sort(), ["id", "nome"]);
  assert.equal(
    window.ArinoAuthHandoff.consume().tipo_conta,
    "usuario",
  );
  assert.equal(window.ArinoAuthHandoff.consume(), null);
});

test("auth handoff rejects unsupported account types and stale entries", () => {
  const { window, values } = createAuthHandoff();

  assert.equal(
    window.ArinoAuthHandoff.store("guest", { id: 1, nome: "Guest" }),
    false,
  );
  values.set("arino-auth-handoff", JSON.stringify({
    tipo_conta: "usuario",
    usuario: { id: 1, nome: "Cliente" },
    criado_em: Date.now() - 60000,
  }));
  assert.equal(window.ArinoAuthHandoff.consume(), null);
});

test("authenticated UI consumes handoff without requesting auth/me", async () => {
  const classes = new Set();
  const styles = new Map();
  const link = {
    dataset: {},
    textContent: "Entrar",
    style: {
      getPropertyValue: (key) => styles.get(key)?.value || "",
      getPropertyPriority: (key) => styles.get(key)?.priority || "",
      setProperty: (key, value, priority) => styles.set(key, { value, priority }),
      removeProperty: (key) => styles.delete(key),
    },
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
    },
    getAttribute: (name) => name === "href" ? "login.html" : null,
    setAttribute() {},
    removeAttribute() {},
    replaceChildren() {},
  };
  const document = {
    readyState: "complete",
    querySelectorAll: () => [link],
    createElement: () => ({
      setAttribute() {},
      append() {},
    }),
    createTextNode: (text) => ({ textContent: text }),
  };
  let fetchCalls = 0;
  const { window } = createAuthHandoff();
  window.ArinoAuthHandoff.consume = () => ({
    tipo_conta: "usuario",
    usuario: { id: 21, nome: "Cliente de teste" },
  });
  const context = {
    window,
    document,
    WeakMap,
    Promise,
    String,
    Number,
    Date,
    Event,
    console: { warn() {} },
    fetch: () => {
      fetchCalls += 1;
      return Promise.reject(new Error("auth/me should not be requested"));
    },
  };

  vm.runInNewContext(authUiSource, context);
  const session = await window.ArinoAuthUI.aguardarSessao();

  assert.equal(session.tipo_conta, "usuario");
  assert.equal(session.usuario.nome, "Cliente de teste");
  assert.equal(fetchCalls, 0);
  assert.equal(link.href, "conta.html");
});

test("successful login hands off the confirmed profile before redirecting", async () => {
  const elements = {
    "login-form": {
      addEventListener: (_event, handler) => { elements.submit = handler; },
      querySelector: () => ({ disabled: false, setAttribute() {}, removeAttribute() {} }),
    },
    email: { value: "cliente@example.test" },
    password: { value: "fake-test-password" },
    "login-mensagem": { textContent: "" },
  };
  const handoffs = [];
  const window = {
    ARINO_API_URL: "http://localhost:5000",
    location: { search: "", href: "" },
    setTimeout: () => 1,
    clearTimeout() {},
    ArinoAuthHandoff: {
      store: (...args) => { handoffs.push(args); },
    },
  };
  const context = {
    document: { getElementById: (id) => elements[id] },
    window,
    URLSearchParams,
    AbortController,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        tipo_conta: "usuario",
        usuario: { id: 33, nome: "Cliente de teste" },
      }),
    }),
    console: { error() {} },
  };

  vm.runInNewContext(loginSource, context);
  await elements.submit({ preventDefault() {} });

  assert.deepEqual(handoffs, [["usuario", { id: 33, nome: "Cliente de teste" }]]);
  assert.equal(window.location.href, "index.html");
});

test("successful signup hands off the confirmed profile and opens the account page", async () => {
  const values = {
    nome: "Nova cliente",
    email: "nova-cliente@example.test",
    password: "fake-test-password",
    "confirm-password": "fake-test-password",
  };
  const fields = Object.fromEntries(
    Object.entries(values).map(([id, value]) => [id, { value }]),
  );
  const buttonLabel = { textContent: "Criar conta" };
  let submitHandler;
  const form = {
    addEventListener: (_event, handler) => { submitHandler = handler; },
    querySelector: () => ({
      disabled: false,
      querySelector: () => buttonLabel,
    }),
  };
  const message = { textContent: "", classList: { toggle() {} } };
  const handoffs = [];
  const window = {
    ARINO_API_URL: "http://localhost:5000",
    location: { assign: (url) => { window.redirect = url; } },
    ArinoAuthHandoff: {
      store: (...args) => { handoffs.push(args); },
    },
  };
  const context = {
    document: {
      getElementById: (id) => id === "cadastro-form"
        ? form
        : id === "cadastro-mensagem"
          ? message
          : fields[id],
    },
    window,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        tipo_conta: "usuario",
        usuario: { id: 34, nome: "Nova cliente" },
      }),
    }),
    console: { error() {} },
  };

  vm.runInNewContext(signupSource, context);
  await submitHandler({ preventDefault() {} });

  assert.deepEqual(handoffs, [["usuario", { id: 34, nome: "Nova cliente" }]]);
  assert.equal(window.redirect, "conta.html");
});
