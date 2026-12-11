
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

        const resposta = await fetch(
            `${window.ARINO_API_URL}/api/auth/login`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                credentials: "include",
                body: JSON.stringify(dadosLogin)
            }
        );

        const resultado = await resposta.json();
        console.log("Resposta do login:", resultado);
        console.log("Tipo de conta:", resultado.tipo_conta);

        if (!resposta.ok) {
            mensagem.textContent =
                resultado.erro || "Não foi possível realizar o login.";
            return;
        }

        mensagem.textContent = resultado.mensagem;

        // Redireciona conforme o tipo de conta
        if (resultado.tipo_conta === "administrador") {
            window.location.href = "admin.html";
        } else if (resultado.tipo_conta === "usuario") {
            const destino = new URLSearchParams(window.location.search).get("next");
            window.location.href = destino === "conta.html" ? destino : "index.html";
        } else {
            mensagem.textContent = "Tipo de conta não reconhecido.";
        }

    } catch (erro) {
        console.error("Erro ao realizar login:", erro);

        mensagem.textContent =
            "Não foi possível conectar ao servidor.";
    }
});
