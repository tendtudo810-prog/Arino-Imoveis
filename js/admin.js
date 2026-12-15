
(() => {
  "use strict";

  const API_URL = window.ARINO_API_URL;
  const MAX_PHOTOS = 20;
  const MAX_PHOTO_SIZE = 20 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);
  const form = $("propertyForm");

  const state = {
    properties: [],
    highlights: [],
    selectedPhotos: [],
    existingPhotos: [],
    saving: false,
    deletingPhotos: new Set(),
    deletingProperties: new Set(),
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
      cache: "no-store",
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
      const message = data && typeof data === "object"
        ? data.erro || data.mensagem || data.message
        : data;

      if (response.status === 401) {
        throw new Error("Sessão expirada. Entre novamente no painel.");
      }
      if (response.status === 403) {
        throw new Error("Sua sessão não possui permissão administrativa.");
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
      digits = Number.isFinite(value)
        ? String(Math.round(value * 100))
        : "";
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
    const value = Number(digits) / 100;
    return Number.isFinite(value) ? value : null;
  }

  function setupMoneyInput(id) {
    const input = $(id);
    if (!input) return;

    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";

    if (!input.dataset.rawDigits) setMoneyValue(input, input.value);

    input.addEventListener("keydown", (event) => {
      if (/^\d$/.test(event.key)) {
        event.preventDefault();
        setMoneyValue(input, (input.dataset.rawDigits || "") + event.key);
        return;
      }

      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        const current = input.dataset.rawDigits || "";
        setMoneyValue(input, current.slice(0, -1));
        return;
      }

      const allowedKeys = [
        "Tab", "Enter", "Escape", "ArrowLeft", "ArrowRight", "Home", "End",
      ];
      if (allowedKeys.includes(event.key)) return;

      if (
        (event.ctrlKey || event.metaKey) &&
        ["a", "c", "v", "x"].includes(event.key.toLowerCase())
      ) return;

      if (event.key.length === 1) event.preventDefault();
    });

    input.addEventListener("paste", (event) => {
      event.preventDefault();
      setMoneyValue(input, event.clipboardData.getData("text"));
    });

    input.addEventListener("drop", (event) => event.preventDefault());
    input.addEventListener("input", () => {
      setMoneyValue(input, getDigits(input.value));
    });
  }

  function setupMoneyInputs() {
    moneyFields.forEach(setupMoneyInput);
  }

  // ========================================================
  // FORMATAÇÃO E LEITURA DOS CAMPOS
  // ========================================================

  function formatCurrency(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "R$ 0,00";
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
      const id = idKeys.map((key) => item[key]).find(
        (value) => value !== undefined && value !== null,
      );
      const name = nameKeys.map((key) => item[key]).find(
        (value) => value !== undefined && value !== null,
      );
      if (id !== undefined && name !== undefined) {
        select.add(new Option(String(name), String(id)));
      }
    });
  }

  async function loadOptions() {
    const data = await request("/api/imoveis/opcoes");
    setSelectOptions(
      $("tipo"), data.categorias, "Selecione a categoria",
      ["id_categoria", "id"], ["nome_categoria", "nome", "categoria"],
    );
    setSelectOptions(
      $("finalidade"), data.finalidades, "Selecione a finalidade",
      ["id_finalidade", "id"], ["nome_finalidade", "nome", "finalidade"],
    );
  }

  // ========================================================
  // NORMALIZAÇÃO DOS IMÓVEIS
  // ========================================================

  function normalizeProperty(item) {
    const rawStatus = String(
      item.status ?? item.status_imovel ?? "disponivel",
    ).trim().toLowerCase();

    return {
      id: item.id ?? item.id_imovel,
      codigo: item.codigo ?? item.codigo_imovel ?? "",
      titulo: item.titulo ?? item.titulo_imovel ?? "Imóvel sem título",
      tipo: item.tipo ?? item.nome_categoria ?? "—",
      cidade: item.cidade ?? "",
      estado: item.estado ?? "",
      preco: item.preco ?? item.valor_imovel ?? 0,
      status: rawStatus,
      statusPublicacao: String(
        item.statusPublicacao ?? item.status_publicacao ?? "",
      ).toLowerCase(),
      destaque: Boolean(item.destaque),
      raw: item,
    };
  }

  function isSold(property) {
    return property.status === "vendido";
  }

  // ========================================================
  // CARREGAR IMÓVEIS
  // ========================================================

  async function loadProperties() {
    const data = await request("/api/admin/imoveis");
    const items = Array.isArray(data) ? data : data.imoveis || [];
    state.properties = items.map(normalizeProperty);
    renderProperties();
    updateStats();
    populateHighlightCandidates();
  }

  function upsertProperty(item) {
    const property = normalizeProperty(item);
    if (!Number.isInteger(Number(property.id)) || Number(property.id) < 1) {
      throw new Error("A API não retornou os dados completos do imóvel salvo.");
    }

    const index = state.properties.findIndex(
      (current) => String(current.id) === String(property.id),
    );
    if (index === -1) {
      state.properties.unshift(property);
    } else {
      state.properties[index] = property;
    }

    renderProperties();
    updateStats();
    populateHighlightCandidates();
    return property;
  }

  // ========================================================
  // EXCLUIR IMÓVEL
  // ========================================================

  async function deleteProperty(property, button) {
    const propertyId = property.id ?? property.id_imovel;
    if (!propertyId) {
      showMessage($("listMessage"), "Não foi possível identificar o imóvel.", true);
      return;
    }

    const key = String(propertyId);
    if (state.deletingProperties.has(key)) return;

    const confirmed = window.confirm(
      `Deseja realmente excluir o imóvel "${property.titulo ?? property.titulo_imovel}"?\n\nEssa ação removerá o anúncio, suas fotografias e sua posição nos destaques. Não será possível desfazê-la.`,
    );
    if (!confirmed) return;

    state.deletingProperties.add(key);
    if (button) {
      button.disabled = true;
      button.textContent = "...";
    }
    showMessage($("listMessage"), "Excluindo imóvel...");

    try {
      const result = await request(
        `/api/imoveis/${encodeURIComponent(propertyId)}`,
        { method: "DELETE" },
      );

      if (String(valueOf("propertyId")) === key) resetForm();
      await Promise.all([loadProperties(), loadHighlights()]);
      showMessage(
        $("listMessage"),
        result.mensagem || "Imóvel excluído com sucesso.",
      );
    } catch (error) {
      showMessage(
        $("listMessage"),
        error.message || "Não foi possível excluir o imóvel.",
        true,
      );
      if (button) {
        button.disabled = false;
        button.textContent = "🗑";
      }
    } finally {
      state.deletingProperties.delete(key);
    }
  }

  // ========================================================
  // INDICADOR DE VENDA
  // ========================================================

  function createStatusIndicator(property) {
    const sold = isSold(property);
    const indicator = document.createElement("span");
    indicator.className = sold
      ? "property-status-indicator sold"
      : "property-status-indicator available";
    indicator.title = sold ? "Imóvel vendido" : "Imóvel disponível";
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", indicator.title);

    Object.assign(indicator.style, {
      display: "inline-block",
      width: "10px",
      height: "10px",
      minWidth: "10px",
      borderRadius: "50%",
      marginRight: "9px",
      verticalAlign: "middle",
      backgroundColor: sold ? "#ef4444" : "#22c55e",
      boxShadow: sold
        ? "0 0 0 3px rgba(239, 68, 68, 0.13)"
        : "0 0 0 3px rgba(34, 197, 94, 0.13)",
    });
    return indicator;
  }

  // ========================================================
  // RENDERIZAR IMÓVEIS
  // ========================================================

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
      `${state.properties.length} imóvel(is) carregado(s).`,
    );

    state.properties.forEach((property) => {
      const card = document.createElement("article");
      card.className = "property-item";
      const info = document.createElement("div");
      info.className = "property-info";
      const title = document.createElement("strong");
      title.append(
        createStatusIndicator(property),
        document.createTextNode(property.titulo),
      );

      const details = document.createElement("span");
      details.textContent =
        `${property.codigo} • ${property.tipo} • ${property.cidade}/${property.estado}`;
      const price = document.createElement("span");
      price.textContent = formatCurrency(property.preco);
      info.append(title, details, price);

      const actions = document.createElement("div");
      actions.className = "property-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary-button";
      edit.textContent = "Editar";
      edit.addEventListener("click", (event) => {
        event.preventDefault();
        fillForm(property.raw);
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "delete-property-button";
      remove.textContent = "🗑";
      remove.title = "Excluir imóvel";
      remove.setAttribute("aria-label", `Excluir imóvel ${property.titulo}`);
      Object.assign(remove.style, {
        cursor: "pointer",
        border: "1px solid rgba(239, 68, 68, 0.35)",
        background: "rgba(239, 68, 68, 0.10)",
        color: "#ef4444",
        borderRadius: "8px",
        width: "38px",
        height: "38px",
        fontSize: "17px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: "0",
      });
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        deleteProperty(property, remove);
      });

      actions.append(edit, remove);
      card.append(info, actions);
      list.append(card);
    });
  }

  // ========================================================
  // ESTATÍSTICAS
  // ========================================================

  function updateStats() {
    if ($("totalProperties")) {
      $("totalProperties").textContent = state.properties.length;
    }
    if ($("featuredProperties")) {
      $("featuredProperties").textContent = state.properties.filter(
        (property) => property.destaque,
      ).length;
    }
    if ($("soldProperties")) {
      $("soldProperties").textContent = state.properties.filter(isSold).length;
    }
    if ($("availableProperties")) {
      $("availableProperties").textContent = state.properties.filter(
        (property) => property.status === "disponivel",
      ).length;
    }
  }

  // ========================================================
  // DESTAQUES
  // ========================================================

  async function loadHighlights() {
    const data = await request("/api/imoveis/destaques");
    state.highlights = Array.isArray(data) ? data : data.destaques || [];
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
        .filter((id) => Number.isInteger(id) && id > 0),
    );

    const candidates = state.properties.filter((property) => (
      Number(property.id) > 0 &&
      property.status === "disponivel" &&
      property.statusPublicacao === "publicado" &&
      !highlightedIds.has(Number(property.id))
    ));

    select.replaceChildren(new Option("Selecione um imóvel", ""));
    candidates.forEach((property) => {
      select.add(new Option(
        `${property.codigo} — ${property.titulo}`,
        String(property.id),
      ));
    });
    select.value = current;
  }

  function renderHighlights() {
    const container = $("featuredList");
    if (!container) return;
    container.replaceChildren();

    const occupied = state.highlights.filter(
      (item) => item && (item.id ?? item.id_imovel) != null,
    );

    if ($("featuredCount")) {
      $("featuredCount").textContent = `${occupied.length} de 6`;
    }

    const currentSelect = $("highlightCurrent");
    if (currentSelect) {
      currentSelect.replaceChildren(new Option("Selecione um destaque", ""));
    }

    if (!state.highlights.length || !occupied.length) {
      showMessage(
        $("featuredMessage"),
        "Nenhum imóvel está nos destaques. Você pode adicionar um imóvel publicado e disponível.",
      );
      return;
    }

    showMessage($("featuredMessage"), "Posições de destaque carregadas.");

    state.highlights.forEach((item, index) => {
      const id = item.id ?? item.id_imovel;
      if (id == null) return;
      const position = item.posicao ?? item.posicao_destaque ?? index + 1;
      const titleText = item.titulo || item.titulo_imovel || "Imóvel em destaque";
      const row = document.createElement("div");
      row.className = "feature-item";
      const label = document.createElement("span");
      label.textContent = `${position}. ${titleText}`;
      row.append(label);
      container.append(row);

      if (currentSelect) {
        currentSelect.add(new Option(`${position}. ${titleText}`, String(position)));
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
        true,
      );
      return;
    }

    try {
      const result = await request("/api/admin/destaques", {
        method: "POST",
        body: JSON.stringify({ id_imovel: idImovel }),
      });
      $("highlightCandidate").value = "";
      await Promise.all([loadProperties(), loadHighlights()]);
      showMessage(
        $("featuredMessage"),
        result.mensagem || "Imóvel adicionado aos destaques.",
      );
    } catch (error) {
      showMessage(
        $("featuredMessage"),
        error.message || "Não foi possível adicionar o destaque.",
        true,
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
      showMessage($("featuredMessage"), "Selecione o destaque que deseja substituir.", true);
      return;
    }
    if (!Number.isInteger(idNovo) || idNovo <= 0) {
      showMessage($("featuredMessage"), "Selecione o novo imóvel.", true);
      return;
    }

    const currentHighlight = state.highlights.find(
      (item) => Number(item.posicao ?? item.posicao_destaque) === position,
    );
    if (!currentHighlight) {
      showMessage($("featuredMessage"), "Não foi possível localizar o destaque selecionado.", true);
      return;
    }

    const idAtual = Number(currentHighlight.id_imovel ?? currentHighlight.id);
    if (!Number.isInteger(idAtual) || idAtual <= 0) {
      showMessage($("featuredMessage"), "O destaque selecionado está vazio.", true);
      return;
    }

    try {
      const result = await request("/api/admin/destaques/trocar", {
        method: "PUT",
        body: JSON.stringify({
          id_imovel_atual: idAtual,
          id_imovel_novo: idNovo,
        }),
      });
      $("highlightCurrent").value = "";
      $("highlightCandidate").value = "";
      await Promise.all([loadProperties(), loadHighlights()]);
      showMessage(
        $("featuredMessage"),
        result.mensagem || "Destaque substituído com sucesso.",
      );
    } catch (error) {
      showMessage(
        $("featuredMessage"),
        error.message || "Não foi possível trocar o destaque.",
        true,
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
      aceitaFinanciamento: $("aceitaFinanciamento")?.checked === true,
      aceitaPermuta: $("aceitaPermuta")?.checked === true,
    };
  }

  // ========================================================
  // FOTOGRAFIAS: URL E IDENTIFICADOR
  // ========================================================

  function getPhotoUrl(photo) {
    const raw = typeof photo === "string"
      ? photo
      : photo && typeof photo === "object"
        ? photo.url || photo.caminho_publico || photo.caminho_publico_imagem ||
          photo.imagemPrincipal || photo.imagem_principal || photo.imagem ||
          photo.caminho_armazenamento || photo.caminho || ""
        : "";

    if (!raw) return "";

    try {
      const url = new URL(String(raw), `${API_URL}/`);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      return url.href;
    } catch (_) {
      return "";
    }
  }

  function getPhotoId(photo) {
    if (!photo || typeof photo !== "object") return null;
    return photo.id_midia ?? photo.id ?? null;
  }

  // ========================================================
  // REMOVER FOTO NOVA DA SELEÇÃO
  // ========================================================

  function createPhotoElement(file) {
    const item = document.createElement("div");
    item.className = "photo-preview-item new-photo";
    const image = document.createElement("img");
    image.alt = file.name;
    image.loading = "lazy";

    const objectUrl = URL.createObjectURL(file);
    image.src = objectUrl;
    image.addEventListener("load", () => URL.revokeObjectURL(objectUrl), { once: true });
    image.addEventListener("error", () => URL.revokeObjectURL(objectUrl), { once: true });

    const details = document.createElement("div");
    details.className = "photo-preview-details";
    const name = document.createElement("span");
    name.textContent = file.name;
    const size = document.createElement("small");
    size.textContent = `${(file.size / (1024 * 1024)).toFixed(2)} MB`;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "photo-remove-x";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remover ${file.name}`);
    remove.title = "Remover fotografia da seleção";
    remove.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      state.selectedPhotos = state.selectedPhotos.filter((selected) => selected !== file);
      renderPhotoPreview();
      showMessage($("formMessage"), "Fotografia removida da seleção.");
    });

    details.append(name, size);
    item.append(image, details, remove);
    return item;
  }

  // ========================================================
  // REMOVER FOTO JÁ CADASTRADA
  // ========================================================

  async function deleteExistingPhoto(photo, button) {
    const photoId = getPhotoId(photo);
    const propertyId = valueOf("propertyId");

    if (!photoId || !propertyId) {
      showMessage($("formMessage"), "Não foi possível identificar a fotografia ou o imóvel.", true);
      return;
    }

    const key = String(photoId);
    if (state.deletingPhotos.has(key)) return;

    const confirmed = window.confirm(
      "Deseja realmente remover esta fotografia do anúncio? Essa ação não poderá ser desfeita.",
    );
    if (!confirmed) return;

    state.deletingPhotos.add(key);
    if (button) {
      button.disabled = true;
      button.textContent = "...";
    }
    showMessage($("formMessage"), "Removendo fotografia...");

    try {
      await request(
        `/api/imoveis/${encodeURIComponent(propertyId)}/midias/${encodeURIComponent(photoId)}`,
        { method: "DELETE" },
      );
      state.existingPhotos = state.existingPhotos.filter(
        (item) => String(getPhotoId(item)) !== key,
      );
      renderPhotoPreview();
      showMessage($("formMessage"), "Fotografia removida do anúncio com sucesso.");
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = "×";
      }
      showMessage(
        $("formMessage"),
        error.message || "Não foi possível remover a fotografia.",
        true,
      );
    } finally {
      state.deletingPhotos.delete(key);
    }
  }

  // ========================================================
  // RENDERIZAR FOTOGRAFIAS
  // ========================================================

  function renderPhotoPreview() {
    const preview = $("photoPreview");
    if (!preview) return;
    preview.replaceChildren();

    state.existingPhotos.forEach((photo, index) => {
      const url = getPhotoUrl(photo);
      if (!url) return;

      const item = document.createElement("div");
      item.className = "photo-preview-item existing-photo";
      const image = document.createElement("img");
      image.src = url;
      image.alt = `Fotografia cadastrada ${index + 1}`;
      image.loading = "lazy";

      const details = document.createElement("div");
      details.className = "photo-preview-details";
      const label = document.createElement("span");
      label.textContent = photo.imagem_principal || photo.imagemPrincipal
        ? "Foto principal"
        : "Já cadastrada";

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "photo-remove-x";
      remove.textContent = "×";
      remove.title = "Excluir fotografia cadastrada";
      remove.setAttribute("aria-label", `Excluir fotografia cadastrada ${index + 1}`);
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        deleteExistingPhoto(photo, remove);
      });

      details.append(label);
      item.append(image, details, remove);
      preview.append(item);
    });

    state.selectedPhotos.forEach((file) => preview.append(createPhotoElement(file)));
    const total = state.existingPhotos.length + state.selectedPhotos.length;
    if ($("photoCount")) {
      $("photoCount").textContent = `${total} de ${MAX_PHOTOS} fotografias`;
    }
  }

  // ========================================================
  // EDITAR IMÓVEL
  // ========================================================

  function fillForm(property) {
    const p = property || {};
    const set = (id, ...keys) => {
      const value = keys.map((key) => p[key]).find(
        (candidate) => candidate !== undefined && candidate !== null,
      );
      if ($(id)) $(id).value = value ?? "";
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
    set("statusPublicacao", "statusPublicacao", "status_publicacao");

    setMoneyValue($("preco"), Number(p.preco ?? p.valor_imovel ?? 0));
    setMoneyValue(
      $("valorCondominio"),
      Number(p.valorCondominio ?? p.valor_condominio ?? 0),
    );
    setMoneyValue($("valorIptu"), Number(p.valorIptu ?? p.valor_iptu ?? 0));

    if ($("aceitaFinanciamento")) {
      $("aceitaFinanciamento").checked = Boolean(
        p.aceitaFinanciamento ?? p.aceita_financiamento,
      );
    }
    if ($("aceitaPermuta")) {
      $("aceitaPermuta").checked = Boolean(p.aceitaPermuta ?? p.aceita_permuta);
    }
    if ($("destaque")) $("destaque").checked = Boolean(p.destaque);

    state.selectedPhotos = [];
    state.deletingPhotos.clear();
    if ($("fotosUpload")) $("fotosUpload").value = "";
    state.existingPhotos = Array.isArray(p.fotos)
      ? p.fotos
      : Array.isArray(p.midias)
        ? p.midias
        : [];
    renderPhotoPreview();

    if ($("formTitle")) $("formTitle").textContent = "Editar imóvel";
    showMessage($("formMessage"), "");
    $("formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
    if ($("destaque")) $("destaque").checked = false;
    if ($("aceitaFinanciamento")) $("aceitaFinanciamento").checked = false;
    if ($("aceitaPermuta")) $("aceitaPermuta").checked = false;

    state.selectedPhotos = [];
    state.existingPhotos = [];
    state.deletingPhotos.clear();
    if ($("fotosUpload")) $("fotosUpload").value = "";
    $("photoPreview")?.replaceChildren();
    if ($("photoCount")) {
      $("photoCount").textContent = `0 de ${MAX_PHOTOS} fotografias`;
    }
    if ($("formTitle")) $("formTitle").textContent = "Novo imóvel";
    showMessage($("formMessage"), "");
  }

  // ========================================================
  // IDENTIFICADOR DO IMÓVEL
  // ========================================================

  function getSavedPropertyId(result, currentId) {
    const id = currentId || result?.id_imovel || result?.imovel?.id_imovel ||
      result?.imovel?.id || result?.id;
    const numericId = Number(id);
    return Number.isInteger(numericId) && numericId > 0 ? numericId : null;
  }

  // ========================================================
  // VALIDAR FOTOGRAFIAS
  // ========================================================

  function validatePhotos(files) {
    const totalPhotos = state.existingPhotos.length + files.length;
    if (totalPhotos > MAX_PHOTOS) {
      throw new Error(
        `O limite é de ${MAX_PHOTOS} fotografias por imóvel. Existem ${state.existingPhotos.length} cadastradas e você está tentando adicionar ${files.length}.`,
      );
    }

    for (const file of files) {
      const validExtension = /\.(jpe?g|png|webp)$/i.test(file.name);
      if (!validExtension) {
        throw new Error(`O arquivo ${file.name} não é JPG, PNG ou WEBP.`);
      }
      if (file.size > MAX_PHOTO_SIZE) {
        throw new Error(`A imagem ${file.name} excede o limite de 20 MB.`);
      }
      if (file.size === 0) throw new Error(`O arquivo ${file.name} está vazio.`);
    }
  }

  // ========================================================
  // ENVIAR FOTOGRAFIAS
  // ========================================================

  async function uploadPhotos(propertyId, files) {
    if (!files.length) return null;
    const formData = new FormData();
    files.forEach((file) => formData.append("fotos", file));
    return request(`/api/imoveis/${encodeURIComponent(propertyId)}/midias`, {
      method: "POST",
      body: formData,
    });
  }

  // ========================================================
  // SALVAR IMÓVEL
  // ========================================================

  async function saveProperty(event) {
    event.preventDefault();
    if (state.saving) return;

    const payload = formPayload();
    if (!payload.preco || payload.preco <= 0) {
      showMessage($("formMessage"), "Informe um valor de imóvel válido.", true);
      $("preco")?.focus();
      return;
    }
    if (!payload.id_categoria || !payload.id_finalidade) {
      showMessage($("formMessage"), "Selecione a categoria e a finalidade do imóvel.", true);
      return;
    }

    const id = valueOf("propertyId");
    const selectedPhotos = [...state.selectedPhotos];
    try {
      validatePhotos(selectedPhotos);
    } catch (error) {
      showMessage($("formMessage"), error.message, true);
      return;
    }

    const path = id
      ? `/api/imoveis/${encodeURIComponent(id)}`
      : "/api/imoveis";
    const method = id ? "PUT" : "POST";
    const previousProperty = state.properties.find(
      (property) => String(property.id) === String(id),
    );
    state.saving = true;
    const submit = form?.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    showMessage($("formMessage"), "Salvando imóvel...");
    let saveConfirmed = false;
    let uploadStarted = false;
    let photosConfirmed = selectedPhotos.length === 0;

    try {
      const result = await request(path, {
        method,
        body: JSON.stringify(payload),
      });
      saveConfirmed = true;
      const savedId = getSavedPropertyId(result, id);
      if (!savedId) {
        throw new Error(
          "A API não retornou o identificador do imóvel. Verifique a resposta da rota de cadastro.",
        );
      }

      if (!result?.imovel) {
        throw new Error("A API não retornou os dados do imóvel confirmado.");
      }

      if ($("propertyId")) $("propertyId").value = String(savedId);
      let savedProperty = upsertProperty(result.imovel);

      if (selectedPhotos.length) {
        showMessage($("formMessage"), "Dados salvos. Enviando fotografias...");
        uploadStarted = true;
        const uploadResult = await uploadPhotos(savedId, selectedPhotos);
        photosConfirmed = true;

        if (!uploadResult?.imovel || !Array.isArray(uploadResult.imovel.fotos)) {
          throw new Error("A API não confirmou o envio das fotografias.");
        }
        savedProperty = upsertProperty(uploadResult.imovel);
        state.existingPhotos = uploadResult.imovel.fotos;
        state.selectedPhotos = [];
        renderPhotoPreview();
      }

      if (previousProperty?.destaque || savedProperty.destaque) {
        try {
          await loadHighlights();
        } catch (error) {
          showMessage(
            $("featuredMessage"),
            `Imóvel salvo, mas não foi possível atualizar os destaques: ${error.message}`,
            true,
          );
        }
      }
      resetForm();
      showMessage(
        $("formMessage"),
        selectedPhotos.length
          ? "Imóvel salvo e fotografias enviadas com sucesso."
          : result?.mensagem || (id
            ? "Imóvel atualizado com sucesso."
            : "Imóvel cadastrado com sucesso."),
      );
    } catch (error) {
      let errorMessage = error.message || "Não foi possível salvar o imóvel.";
      if (saveConfirmed) {
        errorMessage = uploadStarted && !photosConfirmed
          ? `Imóvel salvo, mas não foi possível concluir o envio das fotografias: ${error.message}`
          : `Imóvel salvo, mas não foi possível atualizar o painel: ${error.message}`;
      }
      showMessage(
        $("formMessage"),
        errorMessage,
        true,
      );
    } finally {
      state.saving = false;
      if (submit) submit.disabled = false;
    }
  }

  // ========================================================
  // CONTROLES DE FOTOGRAFIAS
  // ========================================================

  function setupPhotoControls() {
    const input = $("fotosUpload");
    $("addPhotosButton")?.addEventListener("click", (event) => {
      event.preventDefault();
      input?.click();
    });

    input?.addEventListener("change", () => {
      if (!input.files?.length) return;
      const newFiles = Array.from(input.files);
      input.value = "";

      const existingKeys = new Set(state.selectedPhotos.map(
        (file) => `${file.name}-${file.size}-${file.lastModified}`,
      ));
      const uniqueFiles = newFiles.filter((file) => {
        const key = `${file.name}-${file.size}-${file.lastModified}`;
        if (existingKeys.has(key)) return false;
        existingKeys.add(key);
        return true;
      });

      const combinedPhotos = [...state.selectedPhotos, ...uniqueFiles];
      try {
        validatePhotos(combinedPhotos);
      } catch (error) {
        showMessage($("formMessage"), error.message, true);
        return;
      }

      state.selectedPhotos.push(...uniqueFiles);
      renderPhotoPreview();
      showMessage(
        $("formMessage"),
        `${state.existingPhotos.length + state.selectedPhotos.length} de ${MAX_PHOTOS} fotografias.`,
      );
    });
  }

  // ========================================================
  // EVENTOS
  // ========================================================

  function setupEvents() {
    form?.addEventListener("submit", saveProperty);
    $("newPropertyButton")?.addEventListener("click", (event) => {
      event.preventDefault();
      resetForm();
      $("formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("cancelButton")?.addEventListener("click", (event) => {
      event.preventDefault();
      resetForm();
    });
    $("addHighlightButton")?.addEventListener("click", (event) => {
      event.preventDefault();
      addHighlight();
    });
    $("swapHighlightButton")?.addEventListener("click", (event) => {
      event.preventDefault();
      swapHighlight();
    });

    $("logoutButton")?.addEventListener("click", async (event) => {
      event.preventDefault();

      try {
        await request("/api/auth/logout", {
          method: "POST",
        });
      } catch (error) {
        console.warn("A sessão já pode estar encerrada:", error);
      }

      window.location.href = "login.html";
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
      await Promise.all([loadOptions(), loadProperties(), loadHighlights()]);
      populateHighlightCandidates();
      if ($("apiStatus")) $("apiStatus").textContent = "Conectada — painel carregado.";
      if ($("adminEmail")) $("adminEmail").textContent = "Administrador autenticado";
      if ($("photoCount")) {
        $("photoCount").textContent = `0 de ${MAX_PHOTOS} fotografias`;
      }
    } catch (error) {
      if ($("apiStatus")) $("apiStatus").textContent = "Falha ao carregar o painel.";
      showMessage(
        $("listMessage"),
        error.message || "Erro ao conectar com a API.",
        true,
      );
    }
  }

  document.addEventListener("DOMContentLoaded", initialize);
})();
