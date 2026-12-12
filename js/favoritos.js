(function () {
  "use strict";

  var API_URL = window.ARINO_API_URL;
  var grid = document.getElementById("favorites-grid");
  var status = document.getElementById("favorites-status");
  var empty = document.getElementById("favorites-empty");
  var visitor = document.getElementById("favorites-visitor");

  function message(text, isError) {
    status.textContent = text || "";
    status.classList.toggle("is-error", Boolean(isError));
  }

  function imageUrl(value) {
    if (!value) return "";
    try {
      var url = new URL(value, API_URL);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function formatPrice(value) {
    var price = Number(value);
    return Number.isFinite(price) && price > 0
      ? price.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })
      : "Consulte o valor";
  }

  function createCard(property) {
    var card = document.createElement("article");
    card.className = "favorite-card";

    var source = imageUrl(property.imagemPrincipal);
    if (source) {
      var image = document.createElement("img");
      image.className = "favorite-card-image";
      image.src = source;
      image.alt = property.titulo ? "Foto de " + property.titulo : "Foto do imóvel";
      image.loading = "lazy";
      image.decoding = "async";
      card.appendChild(image);
    } else {
      var placeholder = document.createElement("div");
      placeholder.className = "favorite-card-placeholder";
      placeholder.textContent = "Imagem indisponível";
      card.appendChild(placeholder);
    }

    var content = document.createElement("div");
    content.className = "favorite-card-content";
    var location = [property.bairro, property.cidade, property.estado].filter(Boolean).join(", ");
    var locationElement = document.createElement("p");
    locationElement.className = "favorite-card-location";
    locationElement.textContent = location || "Localização não informada";
    var title = document.createElement("h2");
    title.className = "favorite-card-title";
    title.textContent = property.titulo || "Imóvel";
    var specs = [property.tipo, property.area ? property.area + " m²" : "", property.quartos != null ? property.quartos + " quartos" : ""]
      .filter(Boolean).join(" · ");
    var specsElement = document.createElement("p");
    specsElement.className = "favorite-card-specs";
    specsElement.textContent = specs;
    var footer = document.createElement("div");
    footer.className = "favorite-card-footer";
    var price = document.createElement("p");
    price.className = "favorite-card-price";
    price.textContent = formatPrice(property.preco);
    var actions = document.createElement("div");
    actions.className = "favorite-card-actions";
    var open = document.createElement("a");
    open.className = "favorite-card-open";
    open.href = "imovel-detalhado.html?id=" + encodeURIComponent(property.id);
    open.textContent = "Ver imóvel";
    var remove = document.createElement("button");
    remove.className = "favorite-card-remove";
    remove.type = "button";
    remove.textContent = "Remover";
    remove.addEventListener("click", function () {
      remover(property.id, card, remove);
    });
    actions.append(open, remove);
    footer.append(price, actions);
    content.append(locationElement, title, specsElement, footer);
    card.appendChild(content);
    return card;
  }

  function mostrarVazio() {
    empty.hidden = grid.children.length > 0;
  }

  window.addEventListener("arino:session-expired", function () {
    grid.replaceChildren();
    empty.hidden = true;
    visitor.hidden = false;
    message("");
  });

  async function request(path, options) {
    var response = await fetch(API_URL + path, Object.assign({ credentials: "include", cache: "no-store" }, options || {}));
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      var error = new Error(data.erro || "Não foi possível carregar seus favoritos.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function remover(id, card, button) {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "Removendo…";
    try {
      await request("/api/usuarios/me/favoritos/" + encodeURIComponent(id), { method: "DELETE" });
      card.remove();
      mostrarVazio();
      message(grid.children.length ? "Favorito removido." : "Lista atualizada.");
    } catch (error) {
      button.disabled = false;
      button.textContent = "Remover";
      message(error.message, true);
    }
  }

  async function carregar() {
    message("Carregando seus favoritos…");
    try {
      var sessao = window.ArinoAuthUI
        ? await window.ArinoAuthUI.aguardarSessao()
        : null;
      if (!sessao || sessao.tipo_conta !== "usuario") {
        grid.replaceChildren();
        empty.hidden = true;
        visitor.hidden = false;
        if (sessao && sessao.tipo_conta === "administrador") {
          visitor.querySelector("h2").textContent = "Favoritos são exclusivos da conta de cliente";
          visitor.querySelector("p").textContent = "Acesse o painel administrativo para continuar.";
          document.getElementById("favorites-login").href = "admin.html";
          document.getElementById("favorites-login").textContent = "Abrir painel";
        }
        message("");
        return;
      }
      visitor.hidden = true;
      var result = await request("/api/usuarios/me/favoritos");
      grid.replaceChildren();
      (result.favoritos || []).forEach(function (property) {
        grid.appendChild(createCard(property));
      });
      mostrarVazio();
      message(result.favoritos && result.favoritos.length
        ? result.favoritos.length + " imóvel(is) salvo(s)."
        : "");
    } catch (error) {
      if (error.status === 401) {
        grid.replaceChildren();
        visitor.hidden = false;
        empty.hidden = true;
        message("");
        return;
      }
      message(error.message || "Não foi possível carregar seus favoritos.", true);
    }
  }

  carregar();
})();
