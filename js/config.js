(function configureApi() {
  'use strict';

  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const authHandoffKey = 'arino-auth-handoff';
  const authHandoffMaxAge = 30000;

  window.ARINO_API_URL = window.ARINO_API_URL || (
    isLocal
      ? `http://${host}:5000`
      : 'https://arino-imoveis-api.onrender.com'
  );

  // This one-use value updates UI only; protected APIs still validate the session cookie.
  window.ArinoAuthHandoff = {
    store: function (tipoConta, usuario) {
      const id = Number(usuario && usuario.id);
      const nome = String(usuario && usuario.nome || '').trim();
      if (
        !['usuario', 'administrador'].includes(tipoConta) ||
        !Number.isSafeInteger(id) ||
        id < 1 ||
        !nome
      ) {
        return false;
      }

      try {
        window.sessionStorage.setItem(authHandoffKey, JSON.stringify({
          tipo_conta: tipoConta,
          usuario: { id: id, nome: nome },
          criado_em: Date.now()
        }));
        return true;
      } catch (error) {
        console.warn('Não foi possível guardar o estado temporário da sessão:', error);
        return false;
      }
    },

    consume: function () {
      let handoff;
      try {
        const stored = window.sessionStorage.getItem(authHandoffKey);
        window.sessionStorage.removeItem(authHandoffKey);
        if (!stored) return null;
        handoff = JSON.parse(stored);
      } catch (error) {
        console.warn('Não foi possível recuperar o estado temporário da sessão:', error);
        return null;
      }

      const age = Date.now() - Number(handoff && handoff.criado_em);
      const usuario = handoff && handoff.usuario;
      if (
        !['usuario', 'administrador'].includes(handoff && handoff.tipo_conta) ||
        !usuario ||
        !Number.isSafeInteger(Number(usuario.id)) ||
        !String(usuario.nome || '').trim() ||
        age < 0 ||
        age > authHandoffMaxAge
      ) {
        return null;
      }

      return {
        tipo_conta: handoff.tipo_conta,
        usuario: { id: Number(usuario.id), nome: String(usuario.nome).trim() }
      };
    }
  };
})();