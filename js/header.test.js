"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(
  path.join(__dirname, "header.js"),
  "utf8",
);

test("reapplies an active property search when progressive results arrive", () => {
  const items = [];
  const handlers = new Map();
  const timers = [];
  const item = (text) => ({
    textContent: text,
    hidden: new Set(),
    toggleAttribute(name, enabled) {
      if (enabled) this.hidden.add(name);
      else this.hidden.delete(name);
    },
    hasAttribute(name) {
      return this.hidden.has(name);
    },
  });
  items.push(item("Imóvel 1"), item("Casa 2"));

  const section = {
    hidden: new Set(),
    querySelector() {
      return items.some((entry) => !entry.hasAttribute("data-hd-hide"))
        ? {}
        : null;
    },
    toggleAttribute(name, enabled) {
      if (enabled) this.hidden.add(name);
      else this.hidden.delete(name);
    },
  };
  const header = {
    offsetHeight: 70,
    classList: { toggle() {} },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const inputHandlers = new Map();
  const input = {
    value: "Imóvel 51",
    addEventListener(name, handler) { inputHandlers.set(name, handler); },
  };
  const document = {
    documentElement: { classList: { toggle() {} } },
    activeElement: null,
    getElementById(id) {
      if (id === "hd") return header;
      if (id === "hd-q") return input;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "main section.section") return [section];
      if (selector === "main .prop-item") return items;
      return [];
    },
    addEventListener() {},
  };
  const window = {
    scrollY: 0,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(name, handler) { handlers.set(name, handler); },
  };

  vm.runInNewContext(script, {
    document,
    window,
    setTimeout: (handler) => { timers.push(handler); return timers.length; },
    clearTimeout() {},
    requestAnimationFrame: (handler) => handler(),
  });

  inputHandlers.get("input")();
  timers[0]();
  assert.equal(section.hidden.has("data-hd-hide"), true);

  const lateResult = item("Casa em Brasília — Imóvel 51");
  items.push(lateResult);
  handlers.get("arino:properties-updated")();

  assert.equal(lateResult.hasAttribute("data-hd-hide"), false);
  assert.equal(items[0].hasAttribute("data-hd-hide"), true);
  assert.equal(section.hidden.has("data-hd-hide"), false);
});
