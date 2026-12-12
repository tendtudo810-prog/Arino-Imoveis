
"use strict";

const formulario = document.getElementById("login-form");
const campoEmail = document.getElementById("email");
const campoSenha = document.getElementById("password");
const mensagem = document.getElementById("login-mensagem");
const botaoEntrar = formulario.querySelector('button[type="submit"]');

function destinoSeguro() {
    const destino = new URLSearchParams(window.location.search).get("next") || "";

    if (["index.html", "imoveis.html", "favoritos.html", "conta.html"].includes(destino)) {
        return destino;
    }

    if (/^imovel-detalhado\.html\?id=\d+$/.test(destino)) {
        return destino;
    }

    return "index.html";
}

formulario.addEventListener("submit", async function (evento) {
    evento.preventDefault();

    const email = campoEmail.value.trim();
    const senha = campoSenha.value;

    if (!email || !senha) {
        mensagem.textContent = "Preencha o e-mail e a senha.";
        return;
    }

    const dadosLogin = { email, senha };

    if (botaoEntrar.disabled) return;

    try {
        botaoEntrar.disabled = true;
        botaoEntrar.setAttribute("aria-busy", "true");
        mensagem.textContent = "Verificando seus dados...";

        const resposta = await fetch(
            `${window.ARINO_API_URL}/api/auth/login`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                credentials: "include",
                cache: "no-store",
                body: JSON.stringify(dadosLogin)
            }
        );

        const resultado = await resposta.json().catch(() => ({}));

        if (!resposta.ok) {
            throw new Error(
                resultado.erro ||
                resultado.mensagem ||
                "E-mail ou senha incorretos."
            );
        }

        if (resultado.tipo_conta === "administrador") {
            window.location.href = "admin.html";
        } else if (resultado.tipo_conta === "usuario") {
            window.location.href = destinoSeguro();
        } else {
            mensagem.textContent = "Tipo de conta não reconhecido.";
        }

    } catch (erro) {
        console.error("Erro ao realizar login:", erro);
        mensagem.textContent =
            erro.message || "Não foi possível conectar ao servidor.";
    } finally {
        botaoEntrar.disabled = false;
        botaoEntrar.removeAttribute("aria-busy");
    }
});
