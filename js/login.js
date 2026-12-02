
"use strict";

const API_URL = "https://arino-imoveis-api.onrender.com";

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

        const resposta = await fetch(`${API_URL}/api/auth/login`, {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(dadosLogin)
        });

        const resultado = await resposta.json();

        if (!resposta.ok) {
            throw new Error(
                resultado.mensagem || resultado.erro ||
                "E-mail ou senha incorretos."
            );
        }

        console.log("Resposta do login:", resultado);
        console.log("Tipo de conta:", resultado.tipo_conta);

        mensagem.textContent =
            resultado.mensagem || "Login realizado com sucesso!";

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
