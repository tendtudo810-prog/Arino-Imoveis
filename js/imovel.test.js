"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "imovel.js"),
  "utf8",
);

function createElement() {
  const attributes = new Map();
  const listeners = new Map();
  return {
    hidden: false,
    textContent: "",
    style: {},
    dataset: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) || null; },
    removeAttribute(name) { attributes.delete(name); },
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener() {},
    appendChild() {},
    replaceChildren() {},
    querySelector() { return createElement(); },
    querySelectorAll() { return []; },
    contains() { return false; },
    focus() {},
  };
}

function createDetailHarness(options = {}) {
  const fieldNames = [
    "categoria",
    "titulo",
    "endereco",
    "area",
    "areaConstruida",
    "quartos",
    "suites",
    "banheiros",
    "vagas",
    "valorCondominio",
    "valorIptu",
    "aceitaFinanciamento",
    "aceitaPermuta",
    "descricao",
    "finalidade",
    "preco",
  ];
  const fields = new Map(fieldNames.map((name) => [name, [createElement()]]));
  const details = new Map([
    "area",
    "areaConstruida",
    "quartos",
    "suites",
    "banheiros",
    "vagas",
    "valorCondominio",
    "valorIptu",
    "codigo",
    "aceitaFinanciamento",
    "aceitaPermuta",
  ].map((name) => [name, createElement()]));
  const elements = new Map([
    "hd", "bar", "im-favorite", "im-favorite-message", "stage",
    "gallery-empty", "im-thumbs", "im-mobile-bar", "im-cache-status",
    "hd-q", "hd-drawer",
  ].map((id) => [id, createElement()]));
  elements.get("im-favorite").querySelector = () => createElement();
  const content = createElement();
  const titleField = fields.get("titulo")[0];
  const whatsappLinks = [createElement(), createElement()];
  const querySelectors = {
    ".hd-search-toggle": createElement(),
    ".hd-cancel": createElement(),
    "#hd-q": createElement(),
    ".hd-clear": createElement(),
    ".hd-burger": createElement(),
    "#hd-drawer": createElement(),
    ".im-content": content,
    ".im-thumbs": elements.get("im-thumbs"),
    "#im-mobile-bar [data-field=\"area\"]": fields.get("area")[0],
    "[data-field=\"titulo\"]": titleField,
  };
  const document = {
    documentElement: {
      scrollHeight: 1000,
      classList: { add() {}, remove() {}, toggle() {} },
    },
    body: {
      classList: { add() {}, remove() {}, toggle() {} },
      appendChild() {},
    },
    title: "",
    createElement,
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector(selector) {
      if (selector in querySelectors) return querySelectors[selector];
      const fieldMatch = selector.match(/^\[data-field="([^"]+)"\]$/);
      if (fieldMatch) return fields.get(fieldMatch[1])?.[0] || null;
      return null;
    },
    querySelectorAll(selector) {
      const fieldMatch = selector.match(/^\[data-field="([^"]+)"\]$/);
      if (fieldMatch) return fields.get(fieldMatch[1]) || [];
      const detailMatch = selector.match(/^\[data-detail="([^"]+)"\]$/);
      if (detailMatch) return [details.get(detailMatch[1])];
      if (selector === "#im-whatsapp, #im-whatsapp-mobile") return whatsappLinks;
      return [];
    },
    addEventListener() {},
  };
  const window = {
    ARINO_API_URL: "https://api.example.test",
    location: { origin: "https://site.example.test", search: "?id=31" },
    scrollY: 0,
    innerHeight: 800,
    addEventListener() {},
    matchMedia: () => ({ addEventListener() {} }),
    ArinoAuthUI: { aguardarSessao: async () => null },
    ArinoPublicApi: {
      readPropertyDetails: () => options.cached || null,
      fetchPropertyDetails: (...args) => {
        options.fetchCalls.push(args);
        return options.fetchResult;
      },
    },
  };
  options.fetchCalls = [];
  vm.runInNewContext(source, {
    window,
    document,
    URL,
    URLSearchParams,
    console: { warn() {} },
  });

  return {
    cacheStatus: elements.get("im-cache-status"),
    content,
    fetchCalls: options.fetchCalls,
    titleField,
    setFetchResult(result) { options.fetchResult = result; },
  };
}

test("renders fresh preloaded details without requesting the API again", () => {
  const harness = createDetailHarness({
    cached: {
      property: { id: 31, titulo: "Detalhe pré-carregado", fotos: [] },
      isFresh: true,
    },
  });

  assert.equal(harness.titleField.textContent, "Detalhe pré-carregado");
  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.content.getAttribute("aria-busy"), "false");
});

test("shows stale details immediately and replaces them after a valid refresh", async () => {
  let resolveFetch;
  const harness = createDetailHarness({
    cached: {
      property: { id: 31, titulo: "Detalhe antigo", fotos: [] },
      isFresh: false,
    },
    fetchResult: new Promise((resolve) => { resolveFetch = resolve; }),
  });

  assert.equal(harness.titleField.textContent, "Detalhe antigo");
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.cacheStatus.hidden, false);
  resolveFetch({ id: 31, titulo: "Detalhe atualizado", fotos: [] });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(harness.titleField.textContent, "Detalhe atualizado");
  assert.equal(harness.cacheStatus.hidden, true);
  assert.equal(harness.content.getAttribute("aria-busy"), "false");
});

test("keeps cached details visible when refresh fails", async () => {
  const harness = createDetailHarness({
    cached: {
      property: { id: 31, titulo: "Detalhe salvo", fotos: [] },
      isFresh: false,
    },
    fetchResult: Promise.reject(new Error("API indisponível")),
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.titleField.textContent, "Detalhe salvo");
  assert.match(harness.cacheStatus.textContent, /podem estar desatualizados/);
  assert.equal(harness.content.getAttribute("aria-busy"), "false");
});

test("a failed preload falls back to a normal detail request when no cache exists", async () => {
  const harness = createDetailHarness({
    fetchResult: Promise.reject(new Error("API indisponível")),
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.titleField.textContent, "API indisponível");
});
