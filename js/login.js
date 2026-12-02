
"use strict";

const formulario = document.getElementById("login-form");
const campoEmail = document.getElementById("email");
const campoSenha = document.getElementById("password");
const mensagem = document.getElementById("login-mensagem");

formulario.addEventListener("submit", async function (evento) {
    evento.preventDefault();

    const email = campoEmail.value.trim();
    const senha = campoSenha.value;

    if (!email || !senha) {
        mensagem.textContent = "Preencha o e-mail e a senha.";
        return;
    }

    const dadosLogin = {
        email: email,
        senha: senha
    };

    try {
        mensagem.textContent = "Verificando seus dados...";

        const resultado = await apiFetch("/api/auth/login", {
            method: "POST",
            credentials: "include",
            body: JSON.stringify(dadosLogin)
        });

        console.log("Resposta do login:", resultado);

        if (resultado.tipo_conta === "administrador") {
            window.location.href = "admin.html";

        } else if (resultado.tipo_conta === "usuario") {
            window.location.href = "index.html";

        } else {
            mensagem.textContent = "Tipo de conta não reconhecido.";
        }

    } catch (erro) {
        console.error("Erro ao realizar login:", erro);

        mensagem.textContent =
            erro.message || "Não foi possível conectar ao servidor.";
    }
});
