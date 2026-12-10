
const formulario = document.getElementById("cadastro-form");

const campoNome = document.getElementById("nome");
const campoEmail = document.getElementById("email");
const campoSenha = document.getElementById("password");
const campoConfirmarSenha = document.getElementById("confirm-password");

formulario.addEventListener("submit", async function (evento) {
  evento.preventDefault();

  const nome = campoNome.value.trim();
  const email = campoEmail.value.trim();
  const senha = campoSenha.value;
  const confirmarSenha = campoConfirmarSenha.value;

  // Validação dos campos
  if (!nome || !email || !senha || !confirmarSenha) {
    alert("Preencha todos os campos.");
    return;
  }

  if (senha !== confirmarSenha) {
    alert("As senhas não coincidem!");
    return;
  }

  if (senha.length < 8) {
    alert("A senha precisa ter pelo menos 8 caracteres.");
    return;
  }

  // Organiza os dados para envio
  const dadosUsuario = {
    nome: nome,
    email: email,
    senha: senha
  };

  try {
    const resposta = await fetch(
      `${window.ARINO_API_URL}/api/usuarios`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(dadosUsuario)
      }
    );

    const resultado = await resposta.json();

    if (!resposta.ok) {
      alert(resultado.erro || "Não foi possível realizar o cadastro.");
      return;
    }

    alert("Cadastro realizado com sucesso!");

    formulario.reset();

  } catch (erro) {
    console.error("Erro ao realizar cadastro:", erro);
    alert("Não foi possível conectar ao servidor.");
  }
});
