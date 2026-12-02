const API_URL = "https://arino-imoveis-api.onrender.com";

async function apiFetch(endpoint, options = {}) {
    const response = await fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...options.headers
        }
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.erro || data.mensagem || "Erro na comunicação com o servidor.");
    }

    return data;
}