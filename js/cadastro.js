
(function () {
  "use strict";

  var formulario = document.getElementById("cadastro-form");
  var mensagem = document.getElementById("cadastro-mensagem");

  if (!formulario || !mensagem) {
    console.error("Elementos do formulário de cadastro não encontrados.");
    return;
  }

  var botao = formulario.querySelector('button[type="submit"]');
  var labelBotao = botao ? botao.querySelector("span") : null;

  function mostrarMensagem(texto, erro) {
    mensagem.textContent = texto || "";
    mensagem.classList.toggle("is-error", Boolean(erro));
  }

  formulario.addEventListener("submit", async function (evento) {
    evento.preventDefault();

    var nome = document.getElementById("nome").value.trim();
    var email = document.getElementById("email").value.trim();
    var senha = document.getElementById("password").value;
    var confirmarSenha = document.getElementById("confirm-password").value;

    if (!nome || !email || !senha || !confirmarSenha) {
      mostrarMensagem("Preencha todos os campos.", true);
      return;
    }

    if (nome.length > 150 || email.length > 254) {
      mostrarMensagem(
        "O nome pode ter até 150 caracteres e o e-mail até 254.",
        true
      );
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      mostrarMensagem("Informe um e-mail válido.", true);
      return;
    }

    if (senha.length < 8 || senha.length > 1024) {
      mostrarMensagem("A senha precisa ter entre 8 e 1024 caracteres.", true);
      return;
    }

    if (senha !== confirmarSenha) {
      mostrarMensagem("As senhas não coincidem.", true);
      return;
    }

    if (botao && botao.disabled) return;

    if (botao) botao.disabled = true;
    if (labelBotao) labelBotao.textContent = "Criando sua conta...";
    mostrarMensagem("Enviando seu cadastro...");

    try {
      var resposta = await fetch(window.ARINO_API_URL + "/api/usuarios", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          nome: nome,
          email: email,
          senha: senha
        })
      });

      var resultado = await resposta.json().catch(function () {
        return {};
      });

      if (!resposta.ok) {
        mostrarMensagem(
          resultado.erro || resultado.mensagem ||
          "Não foi possível realizar o cadastro.",
          true
        );
        return;
      }

      if (window.ArinoAuthHandoff) {
        window.ArinoAuthHandoff.store(resultado.tipo_conta, resultado.usuario);
      }
      mostrarMensagem("Conta criada. Redirecionando para sua conta...");
      window.location.assign("conta.html");

    } catch (erro) {
      console.error("Erro ao realizar cadastro:", erro);
      mostrarMensagem(
        "Não foi possível conectar ao servidor. Tente novamente.",
        true
      );
    } finally {
      if (botao) botao.disabled = false;
      if (labelBotao) labelBotao.textContent = "Criar conta";
    }
  });
})();
