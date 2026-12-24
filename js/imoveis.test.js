"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(
  path.join(__dirname, "imoveis.js"),
  "utf8",
);

function createListingHarness(options = {}) {
  const selectors = [
    "#imoveis .prop-grid",
    "#procurados .prop-grid",
    "#localizados .prop-grid",
    "#nobres .prop-grid",
    "#disponiveis .prop-grid",
  ];
  const grids = new Map(selectors.map((selector) => [
    selector,
    {
      innerHTML: "",
      notices: [],
      appendChild(element) { this.notices.push(element); },
      querySelectorAll(selector) {
        if (selector === ".grid-status, .property-retry") {
          return this.notices.filter((element) =>
            element.className === "grid-status" ||
            element.className.includes("property-retry")
          );
        }
        return [];
      },
    },
  ]));
  const requests = [];
  const buttons = [];
  const errors = [];
  const events = [];
  let cachedProperties = options.cachedProperties
    ? {
        properties: options.cachedProperties,
        savedAt: Date.now() - 1000,
        isFresh: options.isFresh === true,
        partial: options.partial === true,
      }
    : null;
  let savedProperties = null;
  let activePages = 0;
  let maxActivePages = 0;

  const fetch = (url) => new Promise((resolve) => {
    const isPage = url.includes("/api/imoveis?page=");
    if (isPage) {
      activePages += 1;
      maxActivePages = Math.max(maxActivePages, activePages);
    }
    const request = {
      url,
      completed: false,
      complete(payload, status = 200) {
        this.completed = true;
        if (isPage) activePages -= 1;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          json: async () => payload,
        });
      },
    };
    requests.push(request);
  });

  const window = {
    ARINO_API_URL: "https://api.example.test",
    setTimeout,
    dispatchEvent(event) { events.push(event.type); },
    ArinoPublicApi: {
      createPropertyPrefetcher: () => ({ observe() {} }),
      async fetchJSON(url) {
        const response = await fetch(url);
        if (!response.ok) {
          const error = new Error(`HTTP ${response.status}`);
          error.status = response.status;
          error.retryable = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
          throw error;
        }
        return response.json();
      },
      readProperties: () => cachedProperties,
      saveProperties: (_key, properties) => {
        savedProperties = properties;
      },
      isTemporaryError: (error) =>
        error.retryable === true || error.name === "TimeoutError" ||
        error.name === "AbortError" || error instanceof TypeError,
    },
  };
  const document = {
    querySelector: (selector) => grids.get(selector) || null,
    createElement: () => {
      const listeners = new Map();
      const element = {
        setAttribute() {},
        addEventListener(name, handler) { listeners.set(name, handler); },
        remove() { this.removed = true; },
        click() {
          const handler = listeners.get("click");
          if (handler) handler();
        },
        className: "",
        textContent: "",
      };
      buttons.push(element);
      return element;
    },
  };

  vm.runInNewContext(script, {
    window,
    document,
    fetch,
    URL,
    Event,
    console: {
      info() {},
      error: (...args) => errors.push(args),
    },
  });

  return {
    grids,
    requests,
    buttons,
    errors,
    events,
    get savedProperties() { return savedProperties; },
    get maxActivePages() { return maxActivePages; },
  };
}

function createProperties(firstId, count) {
  return Array.from({ length: count }, (_, index) => ({
    id: firstId + index,
    titulo: `Imóvel ${firstId + index}`,
    bairro: "Centro",
    preco: 100000 + firstId + index,
    posicao_destaque: firstId + index === 1 ? 1 : null,
  }));
}

function pageRequest(harness, page) {
  return harness.requests.find((request) =>
    request.url.includes(`/api/imoveis?page=${page}&`)
  );
}

async function waitFor(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for listing request.");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("renders first properties before remaining catalog pages finish without a duplicate highlights request", async () => {
  const harness = createListingHarness();
  await waitFor(() => Boolean(pageRequest(harness, 1)));

  pageRequest(harness, 1).complete({
    imoveis: createProperties(1, 50),
    paginacao: { total_paginas: 4 },
  });
  await waitFor(() => Boolean(pageRequest(harness, 2)) && Boolean(pageRequest(harness, 3)));

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  const featuredGrid = harness.grids.get("#imoveis .prop-grid");
  const premiumGrid = harness.grids.get("#nobres .prop-grid");
  assert.equal(
    (availableGrid.innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    12,
  );
  assert.equal(
    (harness.grids.get("#localizados .prop-grid").innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    12,
  );
  assert.equal(
    (harness.grids.get("#nobres .prop-grid").innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    12,
  );
  assert.match(availableGrid.innerHTML, /Imóvel 1/);
  assert.match(featuredGrid.innerHTML, /Imóvel 1/);
  assert.equal(
    harness.requests.some((request) => request.url.endsWith("/api/imoveis/destaques")),
    false,
  );
  assert.ok(harness.maxActivePages <= 2);

  pageRequest(harness, 2).complete({
    imoveis: createProperties(51, 50),
    paginacao: { total_paginas: 4 },
  });
  pageRequest(harness, 3).complete({
    imoveis: createProperties(101, 50),
    paginacao: { total_paginas: 4 },
  });
  await waitFor(() => Boolean(pageRequest(harness, 4)));
  pageRequest(harness, 4).complete({
    imoveis: createProperties(151, 50),
    paginacao: { total_paginas: 4 },
  });
  await waitFor(() => /id=200/.test(availableGrid.innerHTML));
  assert.equal(
    (availableGrid.innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    200,
  );
  const premiumIds = Array.from(
    premiumGrid.innerHTML.matchAll(/href="imovel-detalhado\.html\?id=(\d+)"/g),
    (match) => Number(match[1]),
  );
  assert.equal(premiumIds[0], 200);
  assert.equal(premiumIds[premiumIds.length - 1], 1);

  assert.deepEqual(harness.errors, []);
});

test("keeps initial properties visible when a later catalog page fails", async () => {
  const harness = createListingHarness();
  await waitFor(() => Boolean(pageRequest(harness, 1)));
  pageRequest(harness, 1).complete({
    imoveis: createProperties(1, 50),
    paginacao: { total_paginas: 3 },
  });
  await waitFor(() => Boolean(pageRequest(harness, 2)) && Boolean(pageRequest(harness, 3)));

  pageRequest(harness, 2).complete({ erro: "offline" }, 503);
  pageRequest(harness, 3).complete({
    imoveis: createProperties(101, 50),
    paginacao: { total_paginas: 3 },
  });

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  await waitFor(() => availableGrid.notices.length > 0);
  assert.match(availableGrid.innerHTML, /Imóvel 1/);
  assert.match(
    availableGrid.notices[0].textContent,
    /Não foi possível atualizar todo o catálogo/,
  );
  assert.equal(harness.errors.length, 1);

});

test("shows cached public properties while the API refresh is pending", async () => {
  const cached = createProperties(700, 2);
  const harness = createListingHarness({ cachedProperties: cached });
  await waitFor(() => Boolean(pageRequest(harness, 1)));

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  assert.match(availableGrid.innerHTML, /Imóvel 700/);
  assert.match(
    harness.grids.get("#disponiveis .prop-grid").notices[0].textContent,
    /desatualizados/,
  );

  pageRequest(harness, 1).complete({
    imoveis: createProperties(1, 2),
    paginacao: { total_paginas: 1 },
  });
  await waitFor(() => /Imóvel 2/.test(availableGrid.innerHTML));
  assert.equal(harness.savedProperties.length, 2);
});

test("does not request the catalog again while cached data is fresh", async () => {
  const harness = createListingHarness({
    cachedProperties: createProperties(800, 2),
    isFresh: true,
  });
  const availableGrid = harness.grids.get("#disponiveis .prop-grid");

  assert.equal(harness.requests.length, 0);
  assert.match(availableGrid.innerHTML, /Imóvel 800/);
  assert.match(availableGrid.notices[0].textContent, /cache recente/);
});

test("keeps the complete stale catalog visible until every refresh page succeeds", async () => {
  const cached = createProperties(700, 4);
  const harness = createListingHarness({ cachedProperties: cached });
  await waitFor(() => Boolean(pageRequest(harness, 1)));
  pageRequest(harness, 1).complete({
    imoveis: createProperties(1, 50),
    paginacao: { total_paginas: 2 },
  });
  await waitFor(() => Boolean(pageRequest(harness, 2)));

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  assert.match(availableGrid.innerHTML, /Imóvel 700/);
  assert.doesNotMatch(availableGrid.innerHTML, /Imóvel 1/);
  pageRequest(harness, 2).complete({ erro: "offline" }, 503);
  await waitFor(() => availableGrid.notices.some((notice) =>
    /foram mantidos/.test(notice.textContent)
  ));
  assert.match(availableGrid.innerHTML, /Imóvel 700/);
  assert.equal(
    availableGrid.notices.some((notice) =>
      /foram mantidos/.test(notice.textContent)
    ),
    true,
  );
  assert.equal(harness.savedProperties, null);
});

test("offers one manual retry after temporary API failure", async () => {
  const harness = createListingHarness();
  await waitFor(() => Boolean(pageRequest(harness, 1)));
  pageRequest(harness, 1).complete({ erro: "warming" }, 503);

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  await waitFor(() => harness.buttons.some((button) =>
    button.className.includes("property-retry") && !button.removed
  ));
  assert.match(
    availableGrid.notices[0].textContent,
    /servidor pode estar iniciando/,
  );

  const retry = harness.buttons.find((button) =>
    button.className.includes("property-retry") && !button.removed
  );
  retry.click();
  retry.click();
  await waitFor(() => harness.requests.filter((request) =>
    request.url.includes("/api/imoveis?page=1&")
  ).length === 2);
  assert.equal(harness.requests.filter((request) =>
    request.url.includes("/api/imoveis?page=1&")
  ).length, 2);
  harness.requests[1].complete({
    imoveis: createProperties(40, 1),
    paginacao: { total_paginas: 1 },
  });
  await waitFor(() => /Imóvel 40/.test(availableGrid.innerHTML));
  assert.equal(
    (availableGrid.innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    1,
  );
});

test("distinguishes an empty successful catalog from an API failure", async () => {
  const harness = createListingHarness();
  await waitFor(() => Boolean(pageRequest(harness, 1)));
  pageRequest(harness, 1).complete({
    imoveis: [],
    paginacao: { total_paginas: 0 },
  });

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  await waitFor(() => /Nenhum imóvel disponível/.test(availableGrid.innerHTML));
  assert.equal(
    harness.buttons.some((button) => button.className.includes("property-retry")),
    false,
  );
  assert.equal(harness.errors.length, 0);
});

test("renders a single-page catalog only once", async () => {
  const harness = createListingHarness();
  await waitFor(() => Boolean(pageRequest(harness, 1)));
  pageRequest(harness, 1).complete({
    imoveis: createProperties(1, 3),
    paginacao: { total_paginas: 1 },
  });

  const availableGrid = harness.grids.get("#disponiveis .prop-grid");
  await waitFor(() => /id=3/.test(availableGrid.innerHTML));
  assert.equal(
    (availableGrid.innerHTML.match(/href="imovel-detalhado\.html\?id=/g) || []).length,
    3,
  );
  assert.equal(
    harness.events.filter((type) => type === "arino:properties-updated").length,
    1,
  );

});
