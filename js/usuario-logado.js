(function () {
  "use strict";

  var API_URL = window.ARINO_API_URL;
  var selectors = 'header a[href="login.html"], header a[href="cadastro.html"], header a.arino-account-link, .mnav-auth a[href="login.html"], .mnav-auth a[href="cadastro.html"], .mnav-auth a.arino-account-link';
  var expirationTimer = null;
  var stateVersion = 0;
  var originalDisplays = new WeakMap();
  var resolveSessionReady;
  var sessionReady = new Promise(function (resolve) { resolveSessionReady = resolve; });
  var sessionAccount = null;

  function setLinkVisible(link, visible) {
    if (!originalDisplays.has(link)) {
      originalDisplays.set(link, {
        value: link.style.getPropertyValue("display"),
        priority: link.style.getPropertyPriority("display")
      });
    }

    if (visible) {
      link.hidden = false;
      var original = originalDisplays.get(link);
      if (original.value) {
        link.style.setProperty("display", original.value, original.priority);
      } else {
        link.style.removeProperty("display");
      }
    } else {
      link.hidden = true;
      link.style.setProperty("display", "none", "important");
    }
  }

  function setVisitor() {
    stateVersion += 1;
    sessionAccount = null;
    if (expirationTimer) window.clearTimeout(expirationTimer);
    expirationTimer = null;
    document.querySelectorAll(selectors).forEach(function (link) {
      var visitorHref = link.dataset.visitorHref || link.getAttribute("href") || "login.html";
      link.href = visitorHref;
      link.textContent = visitorHref === "cadastro.html" ? "Cadastrar" : "Entrar";
      link.removeAttribute("aria-label");
      link.classList.remove("arino-account-link");
      link.classList.remove("arino-auth-hidden");
      setLinkVisible(link, true);
      link.replaceChildren(document.createTextNode(link.textContent));
    });
    return null;
  }

  function setAccount(user, tipoConta) {
    var name = String(user && user.nome || "").trim();
    if (!name) {
      setVisitor();
      return;
    }
    stateVersion += 1;
    var administrador = tipoConta === "administrador";
    var hrefConta = administrador ? "admin.html" : "conta.html";
    var identificacao = administrador ? "Administrador" : "Cliente";
    sessionAccount = { tipo_conta: tipoConta, usuario: user };
    if (expirationTimer) window.clearTimeout(expirationTimer);
    expirationTimer = null;
    document.querySelectorAll(selectors).forEach(function (link) {
      if (!link.dataset.visitorLabel) link.dataset.visitorLabel = link.textContent.trim();
      if (!link.dataset.visitorHref) link.dataset.visitorHref = link.getAttribute("href") || "login.html";
      if (link.dataset.visitorHref === "cadastro.html") {
        link.classList.add("arino-auth-hidden");
        setLinkVisible(link, false);
        return;
      }
      setLinkVisible(link, true);
      link.href = hrefConta;
      var initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(function (part) {
        return part.charAt(0).toLocaleUpperCase();
      }).join("");
      var avatar = document.createElement("span");
      avatar.className = "arino-profile-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = initials;
      var details = document.createElement("span");
      details.className = "arino-profile-details";
      var nameElement = document.createElement("span");
      nameElement.className = "arino-profile-name";
      nameElement.textContent = name;
      var roleElement = document.createElement("span");
      roleElement.className = "arino-profile-role";
      roleElement.textContent = identificacao;
      details.append(nameElement, roleElement);
      link.replaceChildren(avatar, details);
      link.setAttribute("aria-label", administrador ? "Acessar painel administrativo" : "Acessar conta de " + name);
      link.classList.add("arino-account-link");
    });
    return sessionAccount;
  }

  function scheduleExpiration(expiraEm) {
    if (expirationTimer) window.clearTimeout(expirationTimer);
    expirationTimer = null;
    var deadline = Number(expiraEm) * 1000;
    if (!Number.isFinite(deadline) || deadline <= 0) return;
    function check() {
      var remaining = deadline - Date.now();
      if (remaining <= 0) {
        setVisitor();
        window.dispatchEvent(new Event("arino:session-expired"));
        return;
      }
      expirationTimer = window.setTimeout(check, Math.min(remaining, 2147000000));
    }
    check();
  }

  async function verificarSessao() {
    var versaoConsulta = stateVersion;
    try {
      var resposta = await fetch(API_URL + "/api/auth/me", {
        method: "GET",
        credentials: "include",
        cache: "no-store"
      });
      if (versaoConsulta !== stateVersion) return sessionAccount;
      if (!resposta.ok) {
        setVisitor();
        return null;
      }
      var dados = await resposta.json();
      if (versaoConsulta !== stateVersion) return sessionAccount;
      if (dados && dados.autenticado && (dados.tipo_conta === "usuario" || dados.tipo_conta === "administrador") && dados.usuario) {
        var conta = setAccount(dados.usuario, dados.tipo_conta);
        if (dados.tipo_conta === "usuario") scheduleExpiration(dados.expira_em);
        return conta;
      } else {
        setVisitor();
        return null;
      }
    } catch (erro) {
      setVisitor();
      console.warn("Não foi possível verificar a sessão:", erro);
    }
  }

  function iniciar() {
    document.querySelectorAll(selectors).forEach(function (link) {
      link.dataset.visitorLabel = link.textContent.trim();
      link.dataset.visitorHref = link.getAttribute("href") || "login.html";
    });
    setVisitor();
    var handoff = window.ArinoAuthHandoff
      ? window.ArinoAuthHandoff.consume()
      : null;
    if (handoff) {
      var conta = setAccount(handoff.usuario, handoff.tipo_conta);
      if (conta) {
        resolveSessionReady(conta);
        return;
      }
    }
    verificarSessao().then(resolveSessionReady);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }

  window.ArinoAuthUI = {
    marcarLogado: function (usuario, expiraEm) {
      setAccount(usuario, "usuario");
      scheduleExpiration(expiraEm);
    },
    marcarDeslogado: setVisitor,
    aguardarSessao: function () { return sessionReady.then(function () { return sessionAccount; }); },
    marcarAdministradorLogado: function (administrador) {
      setAccount(administrador, "administrador");
    },
    atualizarUsuario: function (usuario) {
      setAccount(usuario, "usuario");
    }
  };
})();
