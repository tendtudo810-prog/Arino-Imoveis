(function () {
  'use strict';

  var FRESH_CACHE_AGE_MS = 30 * 1000;
  var MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  var MAX_CACHED_PROPERTIES = 250;
  var MAX_CACHED_DETAILS = 20;
  var MAX_DETAIL_PHOTOS = 20;
  var DEFAULT_TOTAL_TIMEOUT_MS = 75000;
  var FIRST_ATTEMPT_TIMEOUT_MS = 55000;
  var TRANSIENT_STATUSES = [408, 425, 429, 500, 502, 503, 504];
  var CACHE_VERSION = 2;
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
  var PUBLIC_DETAIL_FIELDS = [
    'categoria',
    'titulo',
    'logradouro',
    'numero',
    'complemento',
    'bairro',
    'cidade',
    'estado',
    'area',
    'areaConstruida',
    'quartos',
    'suites',
    'banheiros',
    'vagas',
    'valorCondominio',
    'valorIptu',
    'aceitaFinanciamento',
    'aceitaPermuta',
    'descricao',
    'finalidade',
    'preco',
    'imagemPrincipal'
  ];
  var CACHE_PREFIX = 'arino-public-properties:';
  var inFlightRequests = Object.create(null);

  function isPublicScalar(value, maxStringLength) {
    return value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && value.length <= maxStringLength);
  }

  function sanitizeProperties(properties) {
    if (!Array.isArray(properties)) return null;

    return properties.slice(0, MAX_CACHED_PROPERTIES).map(function (property) {
      var safeProperty = {};
      if (!property || typeof property !== 'object' || Array.isArray(property)) {
        return safeProperty;
      }
      PUBLIC_FIELDS.forEach(function (field) {
        var value = property[field];
        if (isPublicScalar(value, 2048)) {
          safeProperty[field] = value;
        }
      });
      return safeProperty;
    }).filter(function (property) {
      return property.id !== undefined;
    });
  }

  function normalizePropertyId(id) {
    var value = String(id == null ? '' : id).trim();
    if (!/^\d+$/.test(value)) return null;
    var numeric = Number(value);
    return Number.isSafeInteger(numeric) && numeric > 0
      ? String(numeric)
      : null;
  }

  function sanitizePropertyDetail(id, property) {
    var propertyId = normalizePropertyId(id);
    if (
      !propertyId ||
      !property ||
      typeof property !== 'object' ||
      Array.isArray(property)
    ) {
      return null;
    }

    var returnedId = property.id == null
      ? propertyId
      : normalizePropertyId(property.id);
    if (returnedId !== propertyId) return null;

    var safeProperty = { id: propertyId };
    PUBLIC_DETAIL_FIELDS.forEach(function (field) {
      var value = property[field];
      var limit = field === 'descricao' ? 8192 : 2048;
      if (isPublicScalar(value, limit)) safeProperty[field] = value;
    });

    if (property.fotos !== undefined) {
      if (!Array.isArray(property.fotos)) return null;
      safeProperty.fotos = property.fotos.slice(0, MAX_DETAIL_PHOTOS)
        .map(function (photo) {
          var url = typeof photo === 'string' ? photo : photo && photo.url;
          return typeof url === 'string' && url.length <= 2048
            ? { url: url }
            : null;
        })
        .filter(Boolean);
    }

    return safeProperty;
  }

  function readStorage(storageName, key) {
    try {
      var storage = window[storageName];
      return storage ? storage.getItem(key) : null;
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível ler ' + storageName + ':', error);
      return null;
    }
  }

  function removeStorage(storageName, key) {
    try {
      var storage = window[storageName];
      if (storage) storage.removeItem(key);
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível limpar ' + storageName + ':', error);
    }
  }

  function writeCache(key, record) {
    var serialized;
    try {
      serialized = JSON.stringify(Object.assign({
        version: CACHE_VERSION
      }, record));
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível serializar o cache público:', error);
      return false;
    }

    try {
      var persistentStorage = window.localStorage;
      if (persistentStorage) {
        persistentStorage.setItem(key, serialized);
        return true;
      }
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível persistir o cache público:', error);
    }

    try {
      var sessionStorage = window.sessionStorage;
      if (sessionStorage) {
        sessionStorage.setItem(key, serialized);
        return true;
      }
    } catch (error) {
      console.warn('[Arino Imóveis] Não foi possível salvar o cache da sessão:', error);
    }

    return false;
  }

  function readPropertyCache(key) {
    var storageNames = ['localStorage', 'sessionStorage'];
    var newest = null;

    storageNames.forEach(function (storageName) {
      var raw = readStorage(storageName, key);
      if (!raw) return;

      var cached;
      try {
        cached = JSON.parse(raw);
      } catch (error) {
        console.warn('[Arino Imóveis] Cache público inválido:', error);
        removeStorage(storageName, key);
        return;
      }

      var savedAt = Number(cached && cached.savedAt);
      var age = Date.now() - savedAt;
      var properties = sanitizeProperties(cached && cached.properties);
      if (
        !cached ||
        (cached.version !== 1 && cached.version !== CACHE_VERSION) ||
        !Number.isFinite(age) ||
        age < 0 ||
        age > MAX_CACHE_AGE_MS ||
        !properties
      ) {
        removeStorage(storageName, key);
        return;
      }

      var candidate = {
        properties: properties,
        savedAt: savedAt,
        ageMs: age,
        partial: cached.partial === true ||
          (cached.version === 1 && properties.length === MAX_CACHED_PROPERTIES),
        storageName: storageName,
        version: cached.version
      };
      if (!newest || candidate.savedAt > newest.savedAt) newest = candidate;
    });

    if (!newest) return null;

    if (
      newest.storageName !== 'localStorage' ||
      newest.version !== CACHE_VERSION
    ) {
      writeCache(key, {
        savedAt: newest.savedAt,
        properties: newest.properties,
        partial: newest.partial
      });
    }

    return {
      properties: newest.properties,
      savedAt: newest.savedAt,
      ageMs: newest.ageMs,
      isFresh: newest.ageMs <= FRESH_CACHE_AGE_MS && !newest.partial,
      partial: newest.partial
    };
  }

  function readDetailEntries() {
    var key = CACHE_PREFIX + 'details';
    var merged = Object.create(null);
    ['localStorage', 'sessionStorage'].forEach(function (storageName) {
      var raw = readStorage(storageName, key);
      if (!raw) return;

      var cached;
      try {
        cached = JSON.parse(raw);
      } catch (error) {
        console.warn('[Arino Imóveis] Cache de detalhes inválido:', error);
        removeStorage(storageName, key);
        return;
      }

      if (
        !cached ||
        cached.version !== CACHE_VERSION ||
        !Array.isArray(cached.details)
      ) {
        removeStorage(storageName, key);
        return;
      }

      cached.details.forEach(function (entry) {
        var id = normalizePropertyId(entry && entry.id);
        var savedAt = Number(entry && entry.savedAt);
        var age = Date.now() - savedAt;
        var property = sanitizePropertyDetail(
          id,
          entry && entry.property
        );
        if (
          !id ||
          !Number.isFinite(age) ||
          age < 0 ||
          age > MAX_CACHE_AGE_MS ||
          !property
        ) {
          return;
        }
        if (!merged[id] || savedAt > merged[id].savedAt) {
          merged[id] = { id: id, savedAt: savedAt, property: property };
        }
      });
    });

    return Object.keys(merged).map(function (id) {
      return merged[id];
    }).sort(function (a, b) {
      return b.savedAt - a.savedAt;
    }).slice(0, MAX_CACHED_DETAILS);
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

  async function fetchJSONWithRetry(url, options) {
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

  function fetchJSON(url, options) {
    var requestKey = String(url);
    if (inFlightRequests[requestKey]) return inFlightRequests[requestKey];

    var request = fetchJSONWithRetry(url, options);
    inFlightRequests[requestKey] = request;
    request.then(function () {
      if (inFlightRequests[requestKey] === request) {
        delete inFlightRequests[requestKey];
      }
    }, function () {
      if (inFlightRequests[requestKey] === request) {
        delete inFlightRequests[requestKey];
      }
    });
    return request;
  }

  function readProperties(key) {
    return readPropertyCache(CACHE_PREFIX + key);
  }

  function saveProperties(key, properties) {
    var safeProperties = sanitizeProperties(properties);
    if (!safeProperties) {
      throw new TypeError('O cache público aceita apenas listas de imóveis.');
    }
    writeCache(CACHE_PREFIX + key, {
      savedAt: Date.now(),
      properties: safeProperties,
      partial: properties.length > MAX_CACHED_PROPERTIES
    });
  }

  function readPropertyDetails(id) {
    var propertyId = normalizePropertyId(id);
    if (!propertyId) return null;
    var entry = readDetailEntries().find(function (item) {
      return item.id === propertyId;
    });
    if (!entry) return null;
    var age = Date.now() - entry.savedAt;
    return {
      property: entry.property,
      savedAt: entry.savedAt,
      ageMs: age,
      isFresh: age <= FRESH_CACHE_AGE_MS
    };
  }

  function savePropertyDetails(id, property) {
    var propertyId = normalizePropertyId(id);
    var safeProperty = sanitizePropertyDetail(propertyId, property);
    if (!safeProperty) return false;

    var details = readDetailEntries().filter(function (entry) {
      return entry.id !== propertyId;
    });
    details.unshift({
      id: propertyId,
      savedAt: Date.now(),
      property: safeProperty
    });
    writeCache(CACHE_PREFIX + 'details', {
      savedAt: Date.now(),
      details: details.slice(0, MAX_CACHED_DETAILS)
    });
    return true;
  }

  function fetchPropertyDetails(apiBase, id, options) {
    var propertyId = normalizePropertyId(id);
    if (!propertyId) {
      return Promise.reject(new TypeError('Identificador de imóvel inválido.'));
    }
    var base = String(apiBase || '').replace(/\/+$/, '');
    if (!base) {
      return Promise.reject(new TypeError('Endereço da API não configurado.'));
    }

    return fetchJSON(
      base + '/api/imoveis/' + encodeURIComponent(propertyId),
      options
    ).then(function (data) {
      if (!data || !data.imovel || typeof data.imovel !== 'object') {
        throw new TypeError('Formato de resposta dos detalhes do imóvel inválido.');
      }
      var returnedId = normalizePropertyId(data.imovel.id);
      if (returnedId !== propertyId) {
        throw new TypeError('A API retornou detalhes para outro imóvel.');
      }
      savePropertyDetails(propertyId, data.imovel);
      return data.imovel;
    });
  }

  function prefetchPropertyDetails(apiBase, id, options) {
    var cached = readPropertyDetails(id);
    if (cached && cached.isFresh) return Promise.resolve(cached.property);
    return fetchPropertyDetails(apiBase, id, options);
  }

  function createPropertyPrefetcher(apiBase, options) {
    var maximum = options && Number.isInteger(options.maxPrefetches)
      ? Math.max(0, options.maxPrefetches)
      : 3;
    var started = Object.create(null);
    var startedCount = 0;
    var containers = [];
    var observedCards = [];
    var observer = null;

    if (typeof window.IntersectionObserver === 'function') {
      observer = new window.IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          prefetch(entry.target);
        });
      }, { rootMargin: '400px 0px' });
    }

    function prefetch(card) {
      var id = normalizePropertyId(
        card && card.dataset && card.dataset.propertyId
      );
      if (!id || started[id] || startedCount >= maximum) return;
      var cached = readPropertyDetails(id);
      if (cached && cached.isFresh) return;

      started[id] = true;
      startedCount += 1;
      prefetchPropertyDetails(apiBase, id).catch(function (error) {
        console.warn('[Arino Imóveis] Pré-carregamento do imóvel ' + id + ' falhou:', error);
      });
    }

    function getCard(event) {
      return event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.prop-item[data-property-id]')
        : null;
    }

    function onPointerOver(event) {
      if (event.pointerType !== 'mouse') return;
      var card = getCard(event);
      if (
        card &&
        (!event.relatedTarget ||
          typeof card.contains !== 'function' ||
          !card.contains(event.relatedTarget))
      ) {
        prefetch(card);
      }
    }

    function onPointerDown(event) {
      if (event.pointerType === 'touch') prefetch(getCard(event));
    }

    function onFocusIn(event) {
      prefetch(getCard(event));
    }

    function observe(container) {
      if (!container) return;
      if (containers.indexOf(container) === -1) {
        containers.push(container);
        container.addEventListener('pointerover', onPointerOver);
        container.addEventListener('pointerdown', onPointerDown, { passive: true });
        container.addEventListener('focusin', onFocusIn);
      }
      if (!observer || typeof container.querySelectorAll !== 'function') return;

      var cards = Array.prototype.slice.call(
        container.querySelectorAll('.prop-item[data-property-id]')
      );
      observedCards = observedCards.filter(function (observed) {
        if (
          observed.container === container &&
          cards.indexOf(observed.card) === -1
        ) {
          observer.unobserve(observed.card);
          return false;
        }
        return true;
      });
      cards.forEach(function (card) {
        var alreadyObserved = observedCards.some(function (observed) {
          return observed.container === container && observed.card === card;
        });
        if (alreadyObserved) return;
        observedCards.push({ container: container, card: card });
        observer.observe(card);
      });
    }

    return {
      observe: observe,
      disconnect: function () {
        if (observer) observer.disconnect();
        containers.forEach(function (container) {
          container.removeEventListener('pointerover', onPointerOver);
          container.removeEventListener('pointerdown', onPointerDown);
          container.removeEventListener('focusin', onFocusIn);
        });
        containers = [];
        observedCards = [];
      }
    };
  }

  function isTemporaryError(error) {
    return isRetryable(error);
  }

  window.ArinoPublicApi = {
    fetchJSON: fetchJSON,
    readProperties: readProperties,
    saveProperties: saveProperties,
    readPropertyDetails: readPropertyDetails,
    savePropertyDetails: savePropertyDetails,
    fetchPropertyDetails: fetchPropertyDetails,
    prefetchPropertyDetails: prefetchPropertyDetails,
    createPropertyPrefetcher: createPropertyPrefetcher,
    isTemporaryError: isTemporaryError
  };
})();
