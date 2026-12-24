"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "home.js"),
  "utf8",
);

function createHomeHarness(cachedHighlights = null) {
  const requests = [];
  let savedProperties = null;
  const children = [];
  const grid = {
    _html: "",
    get innerHTML() { return this._html; },
    set innerHTML(value) {
      this._html = value;
      children.splice(0);
    },
    appendChild(element) { children.push(element); },
    querySelectorAll(selector) {
      if (selector === ".grid-status, .property-retry") {
        return children.filter((element) =>
          element.className.includes("grid-status") ||
          element.className.includes("property-retry")
        );
      }
      if (selector === ".prop-item") {
        return children.filter((element) =>
          element.className.includes("prop-item")
        );
      }
      return [];
    },
  };
  const chips = { hidden: true, querySelectorAll: () => [] };

  function createElement(tag) {
    const listeners = new Map();
    return {
      tagName: tag,
      dataset: {},
      className: "",
      textContent: "",
      hidden: false,
      addEventListener(name, handler) { listeners.set(name, handler); },
      setAttribute() {},
      remove() {
        const index = children.indexOf(this);
        if (index !== -1) children.splice(index, 1);
      },
      click() {
        const handler = listeners.get("click");
        if (handler) handler();
      },
    };
  }

  const document = {
    documentElement: { classList: { toggle() {} } },
    activeElement: null,
    querySelector: (selector) => {
      if (selector === "#destaques-grid") return grid;
      if (selector === "#destaques-chips") return chips;
      return null;
    },
    querySelectorAll: () => [],
    getElementById: (id) => {
      if (id === "destaques-grid") return grid;
      if (id === "destaques-chips") return chips;
      return null;
    },
    createElement,
  };
  const window = {
    ARINO_API_URL: "https://api.example.test",
    innerHeight: 800,
    scrollY: 0,
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
    }),
    addEventListener() {},
    requestAnimationFrame(callback) { callback(); },
    ArinoPublicApi: {
      fetchJSON(url) {
        return new Promise((resolve, reject) => {
          requests.push({ url, resolve, reject });
        });
      },
      readProperties: () => cachedHighlights,
      saveProperties: (_key, properties) => {
        savedProperties = properties;
      },
      isTemporaryError: (error) =>
        error.retryable === true ||
        error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        error instanceof TypeError,
    },
  };

  vm.runInNewContext(source, {
    window,
    document,
    URL,
    URLSearchParams,
    Event,
    console: { error() {} },
  });

  return {
    children,
    chips,
    grid,
    requests,
    get savedProperties() { return savedProperties; },
  };
}

async function waitFor(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for home highlights.");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("home keeps cached public highlights visible while refreshing", async () => {
  const harness = createHomeHarness({
    properties: [{
      id: 71,
      titulo: "Destaque salvo",
      tipo: "Casa",
      preco: 300000,
    }],
    savedAt: Date.now() - 1000,
  });
  await waitFor(() => harness.requests.length === 1);

  assert.equal(harness.children.filter((element) =>
    element.className.includes("prop-item")
  ).length, 1);
  assert.match(
    harness.children.find((element) =>
      element.className === "grid-status"
    ).textContent,
    /desatualizados/,
  );
});

test("home offers a manual retry after a temporary API failure", async () => {
  const harness = createHomeHarness();
  await waitFor(() => harness.requests.length === 1);
  harness.requests[0].reject(new TypeError("network unavailable"));
  await waitFor(() => harness.children.some((element) =>
    element.className.includes("property-retry")
  ));

  const message = harness.children.find((element) =>
    element.className === "grid-status"
  );
  assert.match(message.textContent, /servidor pode estar iniciando/);

  const retryButton = harness.children.find((element) =>
    element.className.includes("property-retry")
  );
  retryButton.click();
  retryButton.click();
  await waitFor(() => harness.requests.length === 2);
  harness.requests[1].resolve([{
    id: 72,
    titulo: "Destaque atualizado",
    tipo: "Casa",
    preco: 400000,
  }]);
  await waitFor(() => harness.children.some((element) =>
    element.className.includes("prop-item")
  ));
  assert.equal(harness.savedProperties[0].id, 72);
  assert.equal(
    harness.children.filter((element) =>
      element.className.includes("prop-item")
    ).length,
    1,
  );
  assert.equal(harness.children.some((element) =>
    element.className.includes("property-retry")
  ), false);
});

test("home shows a real empty response without an API failure prompt", async () => {
  const harness = createHomeHarness();
  await waitFor(() => harness.requests.length === 1);
  harness.requests[0].resolve([]);

  await waitFor(() => harness.grid.innerHTML.includes(
    "Nenhum imóvel em destaque no momento."
  ));
  assert.equal(harness.children.some((element) =>
    element.className.includes("property-retry")
  ), false);
  assert.deepEqual(harness.savedProperties, []);
});
