(function configureApi() {
  'use strict';

  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';

  window.ARINO_API_URL = window.ARINO_API_URL || (
    isLocal
      ? 'http://127.0.0.1:5000'
      : 'https://arino-imoveis-api.onrender.com'
  );
})();
