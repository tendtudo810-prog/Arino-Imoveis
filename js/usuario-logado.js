(function () {
  "use strict";
 
  var API_URL = window.ARINO_API_URL || "http://127.0.0.1:5000";
  var CHAVE = "arino_logado";
 
  // Todo link que leva para login ou cadastro (menos os de "voltar" das telas de senha)
  var SELETOR =
    'a[href="login.html"]:not(.voltar), a[href="cadastro.html"]:not(.voltar)';
 
  function esconder() {
    document.querySelectorAll(SELETOR).forEach(function (link) {
      var alvo = link.closest("li") || link;
      alvo.style.setProperty("display", "none", "important");
    });
  }
 
  function mostrar() {
    document.querySelectorAll(SELETOR).forEach(function (link) {
      var alvo = link.closest("li") || link;
      alvo.style.removeProperty("display");
    });
  }
 
  function lerFlag() {
    try { return localStorage.getItem(CHAVE) === "1"; } catch (e) { return false; }
  }
  function gravarFlag(logado) {
    try {
      if (logado) localStorage.setItem(CHAVE, "1");
      else localStorage.removeItem(CHAVE);
    } catch (e) { }
  }
 
  // Confirma com o servidor (o cookie da sessao e httponly, o JS nao consegue le-lo)
  async function verificarSessao() {
    try {
      var resposta = await fetch(API_URL + "/api/auth/me", {
        method: "GET",
        credentials: "include"
      });
 
      if (resposta.ok) {
        var dados = await resposta.json();
        if (dados && dados.autenticado) {
          gravarFlag(true);
          esconder();
          return;
        }
      }
 
      // 401 ou nao autenticado: volta a mostrar login e cadastro
      gravarFlag(false);
      mostrar();
    } catch (erro) {
      // Servidor fora do ar: mantem o que ja estava (nao troca nada)
      console.warn("Não foi possivel verificar a sessao:", erro);
    }
  }
 
  function iniciar() {
    if (lerFlag()) esconder(); // esconde na hora, sem esperar o servidor
    verificarSessao();         // e confirma em seguida
  }
 
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }
 
  // Disponivel para o login.js / botao de sair, se quiser usar
  window.ArinoAuthUI = {
    marcarLogado: function () { gravarFlag(true); esconder(); },
    marcarDeslogado: function () { gravarFlag(false); mostrar(); }
  };
})();