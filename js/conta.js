(function () {
  "use strict";

  var API_URL = window.ARINO_API_URL;
  var form = document.getElementById("account-form");
  var loading = document.getElementById("account-loading");
  var message = document.getElementById("account-message");
  var fields = {
    nome: document.getElementById("account-name"),
    email: document.getElementById("account-email"),
    telefone: document.getElementById("account-phone")
  };

  function showMessage(text, isError) {
    message.textContent = text || "";
    message.classList.toggle("is-error", Boolean(isError));
  }

  function handleUnauthorized() {
    if (window.ArinoAuthUI) window.ArinoAuthUI.marcarDeslogado();
    window.location.replace("login.html?next=conta.html");
  }

  window.addEventListener("arino:session-expired", handleUnauthorized);

  async function request(path, options) {
    var response = await fetch(API_URL + path, Object.assign({ credentials: "include", cache: "no-store" }, options || {}));
    var data = await response.json().catch(function () { return {}; });
    if (response.status === 401) {
      handleUnauthorized();
      throw new Error("Faça login para acessar sua conta.");
    }
    if (!response.ok) throw new Error(data.erro || "Não foi possível acessar sua conta.");
    return data;
  }

  function displayUser(user, expiresAt) {
    fields.nome.value = user.nome || "";
    fields.email.value = user.email || "";
    fields.telefone.value = user.telefone || "";
    form.hidden = false;
    loading.hidden = true;
    if (window.ArinoAuthUI) window.ArinoAuthUI.marcarLogado(user, expiresAt);
  }

  async function loadProfile() {
    try {
      var result = await request("/api/usuarios/me", { method: "GET" });
      displayUser(result.usuario, result.expira_em);
    } catch (error) {
      if (error.message !== "Faça login para acessar sua conta.") {
        loading.textContent = error.message;
        loading.classList.add("is-error");
      }
    }
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = form.querySelector(".account-save");
    button.disabled = true;
    showMessage("Salvando seus dados...");
    try {
      var result = await request("/api/usuarios/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: fields.nome.value,
          email: fields.email.value,
          telefone: fields.telefone.value
        })
      });
      displayUser(result.usuario, result.expira_em);
      showMessage(result.mensagem || "Dados atualizados.");
    } catch (error) {
      if (error.message !== "Faça login para acessar sua conta.") showMessage(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("account-logout").addEventListener("click", async function (event) {
    var button = event.currentTarget;
    button.disabled = true;
    showMessage("Encerrando sua sessão...");
    try {
      await request("/api/auth/logout", { method: "POST" });
      if (window.ArinoAuthUI) window.ArinoAuthUI.marcarDeslogado();
      showMessage("Sessão encerrada.");
      window.setTimeout(function () { window.location.assign("index.html"); }, 250);
    } catch (error) {
      showMessage(error.message, true);
      button.disabled = false;
    }
  });

  loadProfile();
})();
