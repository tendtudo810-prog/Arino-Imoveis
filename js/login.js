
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

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);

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
                signal: controller.signal,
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

        if (resultado.tipo_conta === "usuario" && window.ArinoAuthHandoff) {
            window.ArinoAuthHandoff.store(resultado.tipo_conta, resultado.usuario);
        }

        if (resultado.tipo_conta === "administrador") {
            window.location.href = "admin.html";
        } else if (resultado.tipo_conta === "usuario") {
            window.location.href = destinoSeguro();
        } else {
            mensagem.textContent = "Tipo de conta não reconhecido.";
        }

    } catch (erro) {
        if (erro.name === "AbortError") {
            console.error("Tempo limite excedido ao realizar login.");
            mensagem.textContent =
                "O servidor demorou para responder. Tente novamente em alguns instantes.";
        } else {
            console.error("Erro ao realizar login:", erro);
            mensagem.textContent =
                erro.message || "Não foi possível conectar ao servidor.";
        }
    } finally {
        window.clearTimeout(timeoutId);
        botaoEntrar.disabled = false;
        botaoEntrar.removeAttribute("aria-busy");
    }
});
