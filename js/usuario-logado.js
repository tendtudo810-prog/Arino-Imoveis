(function () {
  "use strict";

  var API_URL = window.ARINO_API_URL;
  var selectors = 'header a[href="login.html"], header a[href="cadastro.html"], header a.arino-account-link';
  var expirationTimer = null;

  function setVisitor() {
    if (expirationTimer) window.clearTimeout(expirationTimer);
    expirationTimer = null;
    document.querySelectorAll(selectors).forEach(function (link) {
      link.href = link.dataset.visitorHref || link.getAttribute("href") || "login.html";
      link.textContent = link.dataset.visitorLabel || (link.classList.contains("hd-signup") ? "Cadastrar" : "Entrar");
      link.removeAttribute("aria-label");
      link.classList.remove("arino-account-link");
      link.hidden = false;
    });
  }

  function setUser(user) {
    var name = String(user && user.nome || "").trim();
    if (!name) {
      setVisitor();
      return;
    }
    document.querySelectorAll(selectors).forEach(function (link) {
      if (!link.dataset.visitorLabel) link.dataset.visitorLabel = link.textContent.trim();
      if (!link.dataset.visitorHref) link.dataset.visitorHref = link.getAttribute("href") || "login.html";
      link.hidden = link.getAttribute("href") === "cadastro.html";
      if (!link.hidden) {
        link.href = "conta.html";
        link.textContent = name + " | Cliente";
        link.setAttribute("aria-label", "Acessar conta de " + name);
        link.classList.add("arino-account-link");
      }
    });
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
    try {
      var resposta = await fetch(API_URL + "/api/auth/me", {
        method: "GET",
        credentials: "include",
        cache: "no-store"
      });
      if (!resposta.ok) {
        setVisitor();
        return;
      }
      var dados = await resposta.json();
      if (dados && dados.autenticado && dados.tipo_conta === "usuario" && dados.usuario) {
        setUser(dados.usuario);
        scheduleExpiration(dados.expira_em);
      } else {
        setVisitor();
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
    verificarSessao();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }

  window.ArinoAuthUI = {
    marcarLogado: function (usuario, expiraEm) {
      setUser(usuario);
      scheduleExpiration(expiraEm);
    },
    marcarDeslogado: setVisitor,
    atualizarUsuario: setUser
  };
})();
