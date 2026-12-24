(function () {
  'use strict';

  var MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  var MAX_CACHED_PROPERTIES = 250;
  var DEFAULT_TOTAL_TIMEOUT_MS = 75000;
  var FIRST_ATTEMPT_TIMEOUT_MS = 55000;
  var TRANSIENT_STATUSES = [408, 425, 429, 500, 502, 503, 504];
  var PUBLIC_FIELDS = [
    'id',
    'titulo',
    'preco',
    'tipo',
    'finalidade',
    'cidade',
    'estado',
    'bairro',
    'localizacao',
    'imagemPrincipal',
    'area',
    'quartos',
    'banheiros',
    'vagas',
    'status',
    'posicao_destaque'
  ];
  var CACHE_PREFIX = 'arino-public-properties:';

  function sanitizeProperties(properties) {
    if (!Array.isArray(properties)) return null;

    return properties.slice(0, MAX_CACHED_PROPERTIES).map(function (property) {
      var safeProperty = {};
      if (!property || typeof property !== 'object' || Array.isArray(property)) {
        return safeProperty;
      }
      PUBLIC_FIELDS.forEach(function (field) {
        var value = property[field];
        if (
          value === null ||
          typeof value === 'number' ||
          typeof value === 'boolean' ||
          (typeof value === 'string' && value.length <= 2048)
        ) {
          safeProperty[field] = value;
        }
      });
      return safeProperty;
    }).filter(function (property) {
      return property.id !== undefined;
    });
  }

  function isRetryable(error) {
    return error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      error.retryable === true ||
      error instanceof TypeError;
  }

  async function requestOnce(url, timeoutMs) {
    var controller = new AbortController();
    var timedOut = false;
    var timeout = window.setTimeout(function () {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      var response = await window.fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });

      if (!response.ok) {
        var httpError = new Error('A API respondeu com HTTP ' + response.status + '.');
        httpError.status = response.status;
        httpError.retryable = TRANSIENT_STATUSES.indexOf(response.status) !== -1;
        throw httpError;
      }

      try {
        return await response.json();
      } catch (error) {
        var parseError = error && typeof error === 'object'
          ? error
          : new Error('A API retornou um JSON inválido.');
        parseError.retryable = true;
        throw parseError;
      }
    } catch (error) {
      if (timedOut) {
        var timeoutError = new Error('A API demorou mais que o tempo limite.');
        timeoutError.name = 'TimeoutError';
        timeoutError.retryable = true;
        throw timeoutError;
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function fetchJSON(url, options) {
    var requestedTotalTimeout = options && (
      options.totalTimeoutMs || options.timeoutMs
    );
    var totalTimeoutMs = Number.isFinite(requestedTotalTimeout) &&
      requestedTotalTimeout > 0
      ? requestedTotalTimeout
      : DEFAULT_TOTAL_TIMEOUT_MS;
    var requestedFirstTimeout = options && options.firstAttemptTimeoutMs;
    var firstAttemptTimeoutMs = Number.isFinite(requestedFirstTimeout) &&
      requestedFirstTimeout > 0
      ? requestedFirstTimeout
      : FIRST_ATTEMPT_TIMEOUT_MS;
    var retryDelayMs = options && options.retryDelayMs !== undefined
      ? options.retryDelayMs
      : 750;
    var deadline = Date.now() + totalTimeoutMs;

    for (var attempt = 0; attempt < 2; attempt += 1) {
      var remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        var overallTimeoutError = new Error('A API demorou mais que o tempo limite total.');
        overallTimeoutError.name = 'TimeoutError';
        overallTimeoutError.retryable = true;
        throw overallTimeoutError;
      }
      try {
        var attemptTimeoutMs = attempt === 0
          ? Math.min(firstAttemptTimeoutMs, remainingMs)
          : remainingMs;
        return await requestOnce(url, attemptTimeoutMs);
      } catch (error) {
        if (attempt > 0 || !isRetryable(error)) throw error;
        remainingMs = deadline - Date.now();
        if (remainingMs <= 0) throw error;
        await new Promise(function (resolve) {
          window.setTimeout(resolve, Math.min(retryDelayMs, remainingMs));
        });
      }
    }
    throw new Error('Não foi possível concluir a requisição pública.');
  }

  function readProperties(key) {
    try {
      var raw = window.sessionStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      var cached = JSON.parse(raw);
      var age = Date.now() - Number(cached.savedAt);
      var properties = sanitizeProperties(cached.properties);
      if (
        cached.version !== 1 ||
        !Number.isFinite(age) ||
        age < 0 ||
        age > MAX_CACHE_AGE_MS ||
        !properties
      ) {
        window.sessionStorage.removeItem(CACHE_PREFIX + key);
        return null;
      }
      return { properties: properties, savedAt: Number(cached.savedAt) };
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível ler o cache público:', error);
      return null;
    }
  }

  function saveProperties(key, properties) {
    var safeProperties = sanitizeProperties(properties);
    if (!safeProperties) {
      throw new TypeError('O cache público aceita apenas listas de imóveis.');
    }
    try {
      window.sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        properties: safeProperties
      }));
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível salvar o cache público:', error);
    }
  }

  function isTemporaryError(error) {
    return isRetryable(error);
  }

  window.ArinoPublicApi = {
    fetchJSON: fetchJSON,
    readProperties: readProperties,
    saveProperties: saveProperties,
    isTemporaryError: isTemporaryError
  };
})();
