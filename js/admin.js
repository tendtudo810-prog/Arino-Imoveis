
(() => {
  "use strict";

  const API_URL = "http://127.0.0.1:5000";

  const $ = (id) => document.getElementById(id);

  const form = $("propertyForm");

  const state = {
    properties: [],
    highlights: [],
    saving: false,
  };

  const moneyFields = ["preco", "valorCondominio", "valorIptu"];

  // ========================================================
  // MENSAGENS
  // ========================================================

  function showMessage(element, message, isError = false) {
    if (!element) return;

    element.textContent = message || "";
    element.classList.toggle("error", Boolean(isError));
  }

  // ========================================================
  // REQUISIÇÕES
  // ========================================================

  async function request(path, options = {}) {
    const config = {
      credentials: "include",
      ...options,
      headers: { ...(options.headers || {}) },
    };

    if (config.body && !(config.body instanceof FormData)) {
      config.headers["Content-Type"] = "application/json";
    }

    const response = await fetch(`${API_URL}${path}`, config);

    const contentType = response.headers.get("content-type") || "";

    const data = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const message =
        data && typeof data === "object"
          ? data.erro || data.mensagem || data.message
          : data;

      if (response.status === 401) {
        throw new Error("Sessão expirada. Entre novamente no painel.");
      }

      throw new Error(message || `Erro HTTP ${response.status}`);
    }

    return data;
  }

  // ========================================================
  // MÁSCARAS MONETÁRIAS
  // ========================================================

  function getDigits(value) {
    return String(value ?? "").replace(/\D/g, "");
  }

  function formatMoney(digits) {
    if (!digits) return "";

    const cents = Number(digits);

    if (!Number.isFinite(cents)) return "";

    return (cents / 100).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  }

  function setMoneyValue(input, value) {
    if (!input) return;

    let digits;

    if (typeof value === "number") {
      digits = String(Math.round(value * 100));
    } else {
      digits = getDigits(value);
    }

    input.dataset.rawDigits = digits;
    input.value = formatMoney(digits);
  }

  function getMoneyValue(id) {
    const input = $(id);

    if (!input) return null;

    const digits = input.dataset.rawDigits || "";

    if (!digits) return null;

    return Number(digits) / 100;
  }

  function setupMoneyInput(id) {
    const input = $(id);

    if (!input) return;

    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";

    if (!input.dataset.rawDigits) {
      setMoneyValue(input, input.value);
    }

    input.addEventListener("keydown", (event) => {
      if (/^\d$/.test(event.key)) {
        event.preventDefault();

        const current = input.dataset.rawDigits || "";

        setMoneyValue(input, current + event.key);
        return;
      }

      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();

        const current = input.dataset.rawDigits || "";

        setMoneyValue(input, current.slice(0, -1));
        return;
      }

      const allowedKeys = [
        "Tab",
        "Enter",
        "Escape",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
      ];

      if (allowedKeys.includes(event.key)) return;

      if (
        (event.ctrlKey || event.metaKey) &&
        ["a", "c", "v", "x"].includes(event.key.toLowerCase())
      ) {
        return;
      }

      if (event.key.length === 1) {
        event.preventDefault();
      }
    });

    input.addEventListener("paste", (event) => {
      event.preventDefault();

      const pasted = event.clipboardData.getData("text");

      setMoneyValue(input, pasted);
    });

    input.addEventListener("drop", (event) => {
      event.preventDefault();
    });

    input.addEventListener("input", () => {
      const digits = getDigits(input.value);

      setMoneyValue(input, digits);
    });
  }

  function setupMoneyInputs() {
    moneyFields.forEach(setupMoneyInput);
  }

  // ========================================================
  // FORMATAÇÃO
  // ========================================================

  function formatCurrency(value) {
    const number = Number(value);

    if (!Number.isFinite(number)) {
      return "R$ 0,00";
    }

    return number.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  }

  function valueOf(id) {
    return $(id)?.value?.trim() ?? "";
  }

  function numberOrNull(id) {
    const value = valueOf(id);

    if (value === "") return null;

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
  }

  // ========================================================
  // OPÇÕES DO FORMULÁRIO
  // ========================================================

  function setSelectOptions(select, items, placeholder, idKeys, nameKeys) {
    if (!select) return;

    select.replaceChildren(new Option(placeholder, ""));

    (items || []).forEach((item) => {
      const id = idKeys
        .map((key) => item[key])
        .find((value) => value !== undefined && value !== null);

      const name = nameKeys
        .map((key) => item[key])
        .find((value) => value !== undefined && value !== null);

      if (id !== undefined && name !== undefined) {
        select.add(new Option(String(name), String(id)));
      }
    });
  }

  async function loadOptions() {
    const data = await request("/api/imoveis/opcoes");

    setSelectOptions(
      $("tipo"),
      data.categorias,
      "Selecione a categoria",
      ["id_categoria", "id"],
      ["nome_categoria", "nome", "categoria"]
    );

    setSelectOptions(
      $("finalidade"),
      data.finalidades,
      "Selecione a finalidade",
      ["id_finalidade", "id"],
      ["nome_finalidade", "nome", "finalidade"]
    );
  }

  // ========================================================
  // IMÓVEIS
  // ========================================================

  function normalizeProperty(item) {
    return {
      id: item.id ?? item.id_imovel,
      codigo: item.codigo ?? item.codigo_imovel ?? "",
      titulo: item.titulo ?? item.titulo_imovel ?? "Imóvel sem título",
      tipo: item.tipo ?? item.nome_categoria ?? "—",
      cidade: item.cidade ?? "",
      estado: item.estado ?? "",
      preco: item.preco ?? item.valor_imovel ?? 0,
      status: String(
        item.status ?? item.status_imovel ?? "disponivel"
      ).toLowerCase(),
      statusPublicacao: String(
        item.statusPublicacao ?? item.status_publicacao ?? ""
      ).toLowerCase(),
      destaque: Boolean(item.destaque),
      raw: item,
    };
  }

  async function loadProperties() {
    const data = await request("/api/admin/imoveis");

    const items = Array.isArray(data)
      ? data
      : data.imoveis || [];

    state.properties = items.map(normalizeProperty);

    renderProperties();
    updateStats();
    populateHighlightCandidates();
  }

  function renderProperties() {
    const list = $("propertyList");

    if (!list) return;

    list.replaceChildren();

    if (!state.properties.length) {
      showMessage($("listMessage"), "Nenhum imóvel cadastrado.");
      return;
    }

    showMessage(
      $("listMessage"),
      `${state.properties.length} imóvel(is) carregado(s).`
    );

    state.properties.forEach((property) => {
      const card = document.createElement("article");
      card.className = "property-item";

      const info = document.createElement("div");
      info.className = "property-info";

      const title = document.createElement("strong");
      title.textContent = property.titulo;

      const details = document.createElement("span");

      details.textContent =
        `${property.codigo} • ${property.tipo} • ` +
        `${property.cidade}/${property.estado}`;

      const price = document.createElement("span");
      price.textContent = formatCurrency(property.preco);

      info.append(title, details, price);

      const actions = document.createElement("div");
      actions.className = "property-actions";

      const edit = document.createElement("button");

      edit.type = "button";
      edit.className = "secondary-button";
      edit.textContent = "Editar";

      edit.addEventListener("click", () => {
        fillForm(property.raw);
      });

      actions.append(edit);
      card.append(info, actions);

      list.append(card);
    });
  }

  function updateStats() {
    if ($("totalProperties")) {
      $("totalProperties").textContent = state.properties.length;
    }

    if ($("featuredProperties")) {
      $("featuredProperties").textContent =
        state.properties.filter((property) => property.destaque).length;
    }

    if ($("soldProperties")) {
      $("soldProperties").textContent =
        state.properties.filter(
          (property) => property.status === "vendido"
        ).length;
    }

    if ($("availableProperties")) {
      $("availableProperties").textContent =
        state.properties.filter(
          (property) => property.status === "disponivel"
        ).length;
    }
  }

  // ========================================================
  // DESTAQUES
  // ========================================================

  async function loadHighlights() {
    const data = await request("/api/Imoveis/destaques");

    state.highlights = Array.isArray(data)
      ? data
      : data.destaques || [];

    renderHighlights();
    populateHighlightCandidates();
  }

  function populateHighlightCandidates() {
    const select = $("highlightCandidate");

    if (!select) return;

    const current = select.value;

    const highlightedIds = new Set(
      state.highlights
        .map((item) => Number(item.id_imovel ?? item.id))
        .filter((id) => Number.isInteger(id) && id > 0)
    );

    const candidates = state.properties.filter((property) => {
      return (
        Number(property.id) > 0 &&
        property.status === "disponivel" &&
        property.statusPublicacao === "publicado" &&
        !highlightedIds.has(Number(property.id))
      );
    });

    select.replaceChildren(
      new Option("Selecione um imóvel", "")
    );

    candidates.forEach((property) => {
      select.add(
        new Option(
          `${property.codigo} — ${property.titulo}`,
          String(property.id)
        )
      );
    });

    select.value = current;
  }

  function renderHighlights() {
    const container = $("featuredList");

    if (!container) return;

    container.replaceChildren();

    const occupied = state.highlights.filter(
      (item) => item && (item.id ?? item.id_imovel) != null
    );

    if ($("featuredCount")) {
      $("featuredCount").textContent = `${occupied.length} de 6`;
    }

    if (!state.highlights.length) {
      showMessage(
        $("featuredMessage"),
        "Não foi possível carregar os espaços de destaque.",
        true
      );
      return;
    }

    showMessage(
      $("featuredMessage"),
      occupied.length
        ? "Posições de destaque carregadas."
        : "Os seis espaços de destaque estão vazios."
    );

    const currentSelect = $("highlightCurrent");

    if (currentSelect) {
      currentSelect.replaceChildren(
        new Option("Selecione um destaque", "")
      );
    }

    state.highlights.forEach((item, index) => {
      const position =
        item.posicao ?? item.posicao_destaque ?? index + 1;

      const id = item.id ?? item.id_imovel;

      const titleText =
        item.titulo || item.titulo_imovel || "Espaço disponível";

      const row = document.createElement("div");
      row.className = "feature-item";

      const label = document.createElement("span");

      label.textContent = `${position}. ${titleText}`;

      row.append(label);
      container.append(row);

      if (currentSelect && id != null) {
        currentSelect.add(
          new Option(
            `${position}. ${titleText}`,
            String(position)
          )
        );
      }
    });
  }

  // ========================================================
  // ADICIONAR DESTAQUE
  // ========================================================

  async function addHighlight() {
    const idImovel = Number(valueOf("highlightCandidate"));

    if (!Number.isInteger(idImovel) || idImovel <= 0) {
      showMessage(
        $("featuredMessage"),
        "Selecione um imóvel para adicionar aos destaques.",
        true
      );
      return;
    }

    try {
      const result = await request("/api/admin/destaques", {
        method: "POST",
        body: JSON.stringify({
          id_imovel: idImovel,
        }),
      });

      $("highlightCandidate").value = "";

      await Promise.all([
        loadProperties(),
        loadHighlights(),
      ]);

      showMessage(
        $("featuredMessage"),
        result.mensagem || "Imóvel adicionado aos destaques."
      );
    } catch (error) {
      showMessage(
        $("featuredMessage"),
        error.message || "Não foi possível adicionar o destaque.",
        true
      );
    }
  }

  // ========================================================
  // TROCAR DESTAQUE
  // ========================================================

  async function swapHighlight() {
    const position = Number(valueOf("highlightCurrent"));
    const idNovo = Number(valueOf("highlightCandidate"));

    if (!Number.isInteger(position) || position <= 0) {
      showMessage(
        $("featuredMessage"),
        "Selecione o destaque que deseja substituir.",
        true
      );
      return;
    }

    if (!Number.isInteger(idNovo) || idNovo <= 0) {
      showMessage(
        $("featuredMessage"),
        "Selecione o novo imóvel.",
        true
      );
      return;
    }

    const currentHighlight = state.highlights.find((item) => {
      return Number(
        item.posicao ?? item.posicao_destaque
      ) === position;
    });

    if (!currentHighlight) {
      showMessage(
        $("featuredMessage"),
        "Não foi possível localizar o destaque selecionado.",
        true
      );
      return;
    }

    const idAtual = Number(
      currentHighlight.id_imovel ?? currentHighlight.id
    );

    if (!Number.isInteger(idAtual) || idAtual <= 0) {
      showMessage(
        $("featuredMessage"),
        "O destaque selecionado está vazio.",
        true
      );
      return;
    }

    try {
      const result = await request(
        "/api/admin/destaques/trocar",
        {
          method: "PUT",
          body: JSON.stringify({
            id_imovel_atual: idAtual,
            id_imovel_novo: idNovo,
          }),
        }
      );

      $("highlightCurrent").value = "";
      $("highlightCandidate").value = "";

      await Promise.all([
        loadProperties(),
        loadHighlights(),
      ]);

      showMessage(
        $("featuredMessage"),
        result.mensagem || "Destaque substituído com sucesso."
      );
    } catch (error) {
      showMessage(
        $("featuredMessage"),
        error.message || "Não foi possível trocar o destaque.",
        true
      );
    }
  }

  // ========================================================
  // DADOS DO FORMULÁRIO
  // ========================================================

  function formPayload() {
    return {
      titulo: valueOf("titulo"),
      descricao: valueOf("descricao"),

      id_categoria: Number(valueOf("tipo")),
      id_finalidade: Number(valueOf("finalidade")),

      cep: valueOf("cep") || null,
      logradouro: valueOf("logradouro"),
      numero: valueOf("numero") || null,
      complemento: valueOf("complemento") || null,
      bairro: valueOf("bairro") || null,
      cidade: valueOf("cidade"),
      estado: valueOf("estado").toUpperCase(),
      pais: valueOf("pais") || "Brasil",
      referencia: valueOf("referencia") || null,

      preco: getMoneyValue("preco"),
      valorCondominio: getMoneyValue("valorCondominio") ?? 0,
      valorIptu: getMoneyValue("valorIptu") ?? 0,

      area: numberOrNull("area"),
      areaConstruida: numberOrNull("areaConstruida"),

      quartos: numberOrNull("quartos") ?? 0,
      suites: numberOrNull("suites") ?? 0,
      banheiros: numberOrNull("banheiros") ?? 0,
      vagas: numberOrNull("vagas") ?? 0,

      status: valueOf("status"),
      statusPublicacao: valueOf("statusPublicacao"),

      destaque: $("destaque")?.checked === true,

      aceitaFinanciamento:
        $("aceitaFinanciamento")?.checked === true,

      aceitaPermuta:
        $("aceitaPermuta")?.checked === true,
    };
  }

  // ========================================================
  // EDITAR IMÓVEL
  // ========================================================

  function fillForm(property) {
    const p = property || {};

    const set = (id, ...keys) => {
      const value = keys
        .map((key) => p[key])
        .find((value) => value !== undefined && value !== null);

      if ($(id)) {
        $(id).value = value ?? "";
      }
    };

    set("propertyId", "id", "id_imovel");
    set("codigo", "codigo", "codigo_imovel");
    set("titulo", "titulo", "titulo_imovel");
    set("descricao", "descricao", "descricao_imovel");

    set("tipo", "id_categoria");
    set("finalidade", "id_finalidade");

    set("cep", "cep");
    set("logradouro", "logradouro");
    set("numero", "numero");
    set("complemento", "complemento");
    set("bairro", "bairro");
    set("cidade", "cidade");
    set("estado", "estado");
    set("pais", "pais");
    set("referencia", "referencia");

    set("area", "area", "area_total");
    set("areaConstruida", "areaConstruida", "area_construida");

    set("quartos", "quartos");
    set("suites", "suites");
    set("banheiros", "banheiros");
    set("vagas", "vagas");

    set("status", "status", "status_imovel");
    set(
      "statusPublicacao",
      "statusPublicacao",
      "status_publicacao"
    );

    setMoneyValue(
      $("preco"),
      Number(p.preco ?? p.valor_imovel ?? 0)
    );

    setMoneyValue(
      $("valorCondominio"),
      Number(p.valorCondominio ?? p.valor_condominio ?? 0)
    );

    setMoneyValue(
      $("valorIptu"),
      Number(p.valorIptu ?? p.valor_iptu ?? 0)
    );

    if ($("aceitaFinanciamento")) {
      $("aceitaFinanciamento").checked = Boolean(
        p.aceitaFinanciamento ?? p.aceita_financiamento
      );
    }

    if ($("aceitaPermuta")) {
      $("aceitaPermuta").checked = Boolean(
        p.aceitaPermuta ?? p.aceita_permuta
      );
    }

    if ($("destaque")) {
      $("destaque").checked = Boolean(p.destaque);
    }

    const photos = p.fotos || p.midias || [];

    if ($("fotos")) {
      $("fotos").value = Array.isArray(photos)
        ? photos
            .map((photo) =>
              typeof photo === "string"
                ? photo
                : photo.caminho || photo.url || ""
            )
            .filter(Boolean)
            .join("\n")
        : "";
    }

    if ($("formTitle")) {
      $("formTitle").textContent = "Editar imóvel";
    }

    showMessage($("formMessage"), "");

    $("formulario")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  // ========================================================
  // LIMPAR FORMULÁRIO
  // ========================================================

  function resetForm() {
    form?.reset();

    if ($("propertyId")) $("propertyId").value = "";
    if ($("codigo")) $("codigo").value = "";

    if ($("pais")) $("pais").value = "Brasil";

    setMoneyValue($("preco"), "");
    setMoneyValue($("valorCondominio"), "0");
    setMoneyValue($("valorIptu"), "0");

    if ($("destaque")) {
      $("destaque").checked = false;
    }

    if ($("aceitaFinanciamento")) {
      $("aceitaFinanciamento").checked = false;
    }

    if ($("aceitaPermuta")) {
      $("aceitaPermuta").checked = false;
    }

    if ($("formTitle")) {
      $("formTitle").textContent = "Novo imóvel";
    }

    $("photoPreview")?.replaceChildren();

    showMessage($("formMessage"), "");
  }

  // ========================================================
  // SALVAR IMÓVEL
  // ========================================================

  async function saveProperty(event) {
    event.preventDefault();

    if (state.saving) return;

    const payload = formPayload();

    if (!payload.preco || payload.preco <= 0) {
      showMessage(
        $("formMessage"),
        "Informe um valor de imóvel válido.",
        true
      );

      $("preco")?.focus();
      return;
    }

    const id = valueOf("propertyId");

    const path = id
      ? `/api/imoveis/${encodeURIComponent(id)}`
      : "/api/imoveis";

    const method = id ? "PUT" : "POST";

    state.saving = true;

    const submit = form?.querySelector('button[type="submit"]');

    if (submit) submit.disabled = true;

    try {
      const result = await request(path, {
        method,
        body: JSON.stringify(payload),
      });

      await Promise.all([
        loadProperties(),
        loadHighlights(),
      ]);

      resetForm();

      showMessage(
        $("formMessage"),
        result.mensagem ||
          (id
            ? "Imóvel atualizado com sucesso."
            : "Imóvel cadastrado com sucesso.")
      );
    } catch (error) {
      showMessage(
        $("formMessage"),
        error.message || "Não foi possível salvar o imóvel.",
        true
      );
    } finally {
      state.saving = false;

      if (submit) submit.disabled = false;
    }
  }

  // ========================================================
  // FOTOGRAFIAS
  // ========================================================

  function setupPhotoControls() {
    const input = $("fotosUpload");

    $("addPhotosButton")?.addEventListener("click", () => {
      input?.click();
    });

    input?.addEventListener("change", () => {
      const preview = $("photoPreview");

      if (!preview) return;

      preview.replaceChildren();

      Array.from(input.files || []).forEach((file) => {
        if (file.size > 8 * 1024 * 1024) {
          showMessage(
            $("formMessage"),
            `${file.name} excede o limite de 8 MB.`,
            true
          );
          return;
        }

        const item = document.createElement("span");
        item.textContent = file.name;

        preview.append(item);
      });

      if (input.files.length) {
        showMessage(
          $("formMessage"),
          "Arquivos selecionados. O envio das imagens ainda depende da rota de upload no backend."
        );
      }
    });
  }

  // ========================================================
  // EVENTOS
  // ========================================================

  function setupEvents() {
    form?.addEventListener("submit", saveProperty);

    $("newPropertyButton")?.addEventListener("click", () => {
      resetForm();

      $("formulario")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });

    $("cancelButton")?.addEventListener("click", resetForm);

    $("addHighlightButton")?.addEventListener(
      "click",
      addHighlight
    );

    $("swapHighlightButton")?.addEventListener(
      "click",
      swapHighlight
    );

    $("logoutButton")?.addEventListener("click", async () => {
      try {
        await request("/api/auth/logout", {
          method: "POST",
        });
      } catch (_) {}

      window.location.href = "entrar.html";
    });
  }

  // ========================================================
  // INICIALIZAÇÃO
  // ========================================================

  async function initialize() {
    setupMoneyInputs();
    setupPhotoControls();
    setupEvents();

    try {
      await loadOptions();
      await loadProperties();
      await loadHighlights();

      if ($("apiStatus")) {
        $("apiStatus").textContent =
          "Conectada — painel carregado.";
      }

      if ($("adminEmail")) {
        $("adminEmail").textContent =
          "Administrador autenticado";
      }
    } catch (error) {
      if ($("apiStatus")) {
        $("apiStatus").textContent =
          "Falha ao carregar o painel.";
      }

      showMessage(
        $("listMessage"),
        error.message || "Erro ao conectar com a API.",
        true
      );
    }
  }

  document.addEventListener("DOMContentLoaded", initialize);
})();
