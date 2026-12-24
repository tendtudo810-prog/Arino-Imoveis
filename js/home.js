(function () {
  'use strict';

  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (v) { return Math.min(1, Math.max(0, v)); };

  /* ---------- mobile menu ---------- */
  var toggle = document.querySelector('.menu-btn');
  var mnav = document.getElementById('mnav');
  var mlinks = mnav ? Array.prototype.slice.call(mnav.querySelectorAll('a')) : [];

  function isOpen() {
    return !!toggle && toggle.getAttribute('aria-expanded') === 'true';
  }

  function setMenu(open, returnFocus) {
    if (!toggle || !mnav) return;

    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    mnav.classList.toggle('is-open', open);
    mnav.setAttribute('aria-hidden', String(!open));
    root.classList.toggle('menu-open', open);

    if (open) {
      setTimeout(function () {
        if (isOpen() && mlinks[0]) mlinks[0].focus();
      }, 60);
    } else if (returnFocus) {
      toggle.focus();
    }
  }

  if (toggle && mnav) {
    toggle.addEventListener('click', function () {
      setMenu(!isOpen());
    });

    mlinks.forEach(function (a) {
      a.addEventListener('click', function () {
        setMenu(false);
      });
    });

    document.addEventListener('keydown', function (e) {
      if (!isOpen()) return;

      if (e.key === 'Escape') {
        setMenu(false, true);
        return;
      }

      if (e.key !== 'Tab') return;

      var items = [toggle].concat(mlinks);
      var i = items.indexOf(document.activeElement);

      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && (i === -1 || i === items.length - 1)) {
        e.preventDefault();
        items[0].focus();
      }
    });

    window.matchMedia('(min-width: 768px)').addEventListener('change', function (e) {
      if (e.matches) setMenu(false);
    });
  }

  /* ---------- smooth anchors ---------- */
  document.querySelectorAll('a[href^="#"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var id = a.getAttribute('href').slice(1);
      var target = id && document.getElementById(id);

      if (!target) return;

      e.preventDefault();

      target.scrollIntoView({
        behavior: reduce ? 'auto' : 'smooth',
        block: 'start'
      });

      history.replaceState(null, '', '#' + id);
    });
  });

  /* ---------- scroll reveal ---------- */
  var revealEls = document.querySelectorAll('.reveal');

  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (entries, obs) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add('in');
          obs.unobserve(en.target);
        }
      });
    }, {
      threshold: 0.15,
      rootMargin: '0px 0px -8% 0px'
    });

    revealEls.forEach(function (el) {
      io.observe(el);
    });
  } else {
    revealEls.forEach(function (el) {
      el.classList.add('in');
    });
  }

  /* ---------- manifesto ---------- */
  var wordsEl = document.querySelector('[data-words]');
  var words = [];

  if (wordsEl) {
    var parts = wordsEl.textContent.trim().split(/\s+/);

    wordsEl.innerHTML = parts.map(function (w) {
      return '<span class="w">' + w + '</span>';
    }).join(' ');

    words = Array.prototype.slice.call(wordsEl.querySelectorAll('.w'));
  }

  /* ---------- sticky cards ---------- */
  var stackCards = Array.prototype.slice.call(
    document.querySelectorAll('.stack-card')
  );

  /* ---------- process steps ---------- */
  var stepsEl = document.querySelector('.steps');
  var steps = stepsEl
    ? Array.prototype.slice.call(stepsEl.querySelectorAll('.step'))
    : [];

  var ticking = false;

  function paint() {
    ticking = false;

    var vh = window.innerHeight;

    if (wordsEl && words.length) {
      if (reduce) {
        words.forEach(function (s) {
          s.style.opacity = '1';
        });
      } else {
        var r = wordsEl.getBoundingClientRect();
        var p = clamp((vh * 0.85 - r.top) / (r.height + vh * 0.5));
        var n = words.length;

        for (var i = 0; i < n; i++) {
          var t = clamp((p * (n + 3) - i) / 3);
          words[i].style.opacity = (0.18 + 0.82 * t).toFixed(3);
        }
      }
    }

    if (!reduce) {
      stackCards.forEach(function (card, i) {
        var next = stackCards[i + 1];
        if (!next) return;

        var stickyTop = parseFloat(getComputedStyle(next).top) || 0;

        var t = clamp(
          1 - (next.getBoundingClientRect().top - stickyTop) / (vh * 0.6)
        );

        card.style.transform = 'scale(' + (1 - 0.05 * t).toFixed(4) + ')';
        card.style.filter = 'brightness(' + (1 - 0.25 * t).toFixed(3) + ')';
      });
    }

    /* navbar */
    var navEl = document.querySelector('.nav');
    var heroEl = document.querySelector('.hero');

    if (navEl) {
      var past = heroEl
        ? heroEl.getBoundingClientRect().bottom <= navEl.getBoundingClientRect().bottom
        : window.scrollY > 0;

      navEl.classList.toggle('is-scrolled', past);
    }

    if (stepsEl) {
      var sr = stepsEl.getBoundingClientRect();
      var sp = clamp((vh * 0.7 - sr.top) / sr.height);

      stepsEl.style.setProperty('--p', sp.toFixed(3));

      steps.forEach(function (s) {
        s.classList.toggle(
          'on',
          reduce || s.getBoundingClientRect().top < vh * 0.7
        );
      });
    }
  }

  function requestPaint() {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(paint);
    }
  }

  window.addEventListener('scroll', requestPaint, { passive: true });
  window.addEventListener('resize', requestPaint);

  paint();

  /* ---------- dynamic properties and filters ---------- */

  var grid = document.getElementById('destaques-grid');
  var chipsContainer = document.getElementById('destaques-chips');
  var form = document.getElementById('search');

  var properties = [];
  var activeFilter = 'all';

  var apiBase = String(window.ARINO_API_URL || '').replace(/\/+$/, '');
  var propertyPrefetcher = apiBase
    ? window.ArinoPublicApi.createPropertyPrefetcher(apiBase)
    : null;

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[char];
    });
  }

  function getKind(property) {
    var type = String(property.tipo || '').toLowerCase();
    var finalidade = String(property.finalidade || '').toLowerCase();

    if (
      finalidade.includes('aluguel') ||
      finalidade.includes('alugar') ||
      finalidade.includes('locação') ||
      finalidade.includes('locacao')
    ) {
      return 'alugar';
    }

    if (
      type.includes('lançamento') ||
      type.includes('lancamento')
    ) {
      return 'lancamento';
    }

    return 'comprar';
  }

  function getImage(property) {
    var image = property.imagemPrincipal;

    if (!image && Array.isArray(property.fotos) && property.fotos.length) {
      image = property.fotos[0];
    }

    if (
      !image &&
      Array.isArray(property.fotosGerenciadas) &&
      property.fotosGerenciadas.length
    ) {
      image = property.fotosGerenciadas[0];
    }

    if (image && typeof image === 'object') {
      image = image.url || image.src || image.path || image.caminho;
    }

    if (!image) return '';

    image = String(image);

    if (/^(https?:\/\/|data:|blob:)/i.test(image)) {
      return image;
    }

    return apiBase + '/' + image.replace(/^\/+/, '');
  }

  function formatPrice(price) {
    if (price === null || price === undefined || price === '') {
      return 'Consulte o valor';
    }

    if (
      typeof price === 'number' ||
      /^\d+([.,]\d+)?$/.test(String(price).trim())
    ) {
      var value = Number(String(price).replace(',', '.'));

      if (Number.isFinite(value)) {
        return value.toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
          maximumFractionDigits: 0
        });
      }
    }

    return String(price);
  }

  /* ---------- property card ---------- */

  function createCard(property) {
    var kind = getKind(property);
    var image = getImage(property);

    var location = [
      property.localizacao,
      property.cidade,
      property.estado
    ].filter(Boolean).join(', ');

    var specs = [];

    if (property.area) {
      specs.push(escapeHTML(property.area) + ' m²');
    }

    if (property.quartos) {
      specs.push(escapeHTML(property.quartos) + ' quartos');
    }

    if (property.banheiros) {
      specs.push(escapeHTML(property.banheiros) + ' banheiros');
    }

    if (property.vagas) {
      specs.push(escapeHTML(property.vagas) + ' vagas');
    }

    var card = document.createElement('article');

    card.className = 'prop-item reveal in';
    card.dataset.kind = kind;
    card.dataset.propertyId = String(property.id);

    card.innerHTML =
      '<a class="prop" href="imovel-detalhado.html?id=' +
        encodeURIComponent(property.id) + '">' +

        '<div class="prop-media">' +

          (image
            ? '<img src="' + escapeHTML(image) +
              '" alt="' + escapeHTML(property.titulo || 'Imóvel') +
              '" loading="lazy" decoding="async" width="800" height="600" fetchpriority="low" onerror="this.hidden=true">'
            : '<div class="prop-image-placeholder">Imagem indisponível</div>') +

          '<span class="tag">' +
            escapeHTML(property.tipo || 'Imóvel') +
          '</span>' +

        '</div>' +

        '<div class="prop-body">' +

          '<p class="prop-loc">' +
            escapeHTML(location || 'Localização não informada') +
          '</p>' +

          '<h3>' +
            escapeHTML(property.titulo || 'Imóvel sem título') +
          '</h3>' +

          '<div class="specs">' +
            specs.join(' · ') +
          '</div>' +

          '<div class="prop-foot">' +

            '<span class="price">' +
              escapeHTML(formatPrice(property.preco)) +
            '</span>' +

            '<span class="arrow" aria-hidden="true">' +
              '<svg viewBox="0 0 24 24" focusable="false">' +
                '<path d="M5 12h14"></path>' +
                '<path d="m12 5 7 7-7 7"></path>' +
              '</svg>' +
            '</span>' +

          '</div>' +

        '</div>' +

      '</a>';

    return card;
  }

  /* ---------- filters ---------- */

  function applyFilter(kind) {
    activeFilter = kind;

    if (chipsContainer) {
      chipsContainer.querySelectorAll('.chip').forEach(function (chip) {
        chip.setAttribute(
          'aria-pressed',
          String(chip.dataset.filter === kind)
        );
      });
    }

    if (grid) {
      grid.querySelectorAll('.prop-item').forEach(function (item) {
        item.hidden = !(kind === 'all' || item.dataset.kind === kind);
      });
    }
  }

  function createFilters() {
    if (!chipsContainer) return;

    var filters = [
      { value: 'all', label: 'Todos' },
      { value: 'comprar', label: 'À venda' },
      { value: 'alugar', label: 'Para alugar' },
      { value: 'lancamento', label: 'Lançamentos' }
    ];

    chipsContainer.innerHTML = filters.map(function (filter) {
      return '<button type="button" class="chip" data-filter="' +
        filter.value + '" aria-pressed="' +
        String(filter.value === activeFilter) + '">' +
        filter.label +
        '</button>';
    }).join('');

    chipsContainer.hidden = false;

    chipsContainer.querySelectorAll('.chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        applyFilter(chip.dataset.filter);
      });
    });
  }

  /* ---------- render properties ---------- */

  function renderProperties(data) {
    if (!grid) return;

    var list = Array.isArray(data)
      ? data
      : data && [data.imoveis, data.items, data.data].find(Array.isArray);

    if (!Array.isArray(list)) {
      throw new Error('Formato de resposta da API inválido.');
    }

    properties = list.filter(function (property) {
      return String(property.status || '').toLowerCase() !== 'rascunho';
    });

    grid.innerHTML = '';

    if (!properties.length) {
      grid.innerHTML =
        '<p class="grid-status">Nenhum imóvel em destaque no momento.</p>';

      if (chipsContainer) chipsContainer.hidden = true;

      return;
    }

    properties.forEach(function (property) {
      grid.appendChild(createCard(property));
    });

    createFilters();
    applyFilter(activeFilter);
    if (propertyPrefetcher) propertyPrefetcher.observe(grid);
  }

  var HIGHLIGHTS_CACHE_KEY = 'home-highlights';
  var highlightsRequest = null;
  var hasCachedHighlights = false;
  var cachedHighlights = null;

  function showHighlightsStatus(message, retry) {
    if (!grid) return;
    grid.querySelectorAll('.grid-status, .property-retry').forEach(function (element) {
      element.remove();
    });
    var status = document.createElement('p');
    status.className = 'grid-status';
    status.setAttribute('role', 'status');
    status.textContent = message;
    grid.appendChild(status);
    if (retry) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn property-retry';
      button.textContent = 'Tentar novamente';
      button.addEventListener('click', function () {
        loadHighlights(true);
      });
      grid.appendChild(button);
    }
  }

  /* ---------- load highlights ---------- */

  async function loadHighlights(force) {
    if (!grid) return;
    if (highlightsRequest) return highlightsRequest;

    if (cachedHighlights && cachedHighlights.isFresh && !force) {
      showHighlightsStatus('Destaques carregados do cache recente deste dispositivo.');
      return Promise.resolve(cachedHighlights.properties);
    }

    if (!apiBase) {
      showHighlightsStatus('Endereço da API não configurado.');
      console.error('ARINO_API_URL não foi definido em js/config.js.');
      return;
    }

    if (!hasCachedHighlights) {
      showHighlightsStatus('Carregando imóveis em destaque...');
    } else {
      showHighlightsStatus(
        'Exibindo destaques salvos neste dispositivo enquanto atualizamos. Esses dados podem estar desatualizados.'
      );
    }

    highlightsRequest = window.ArinoPublicApi.fetchJSON(
      apiBase + '/api/imoveis/destaques'
    ).then(function (data) {
      renderProperties(data);
      window.ArinoPublicApi.saveProperties(HIGHLIGHTS_CACHE_KEY, properties);
      cachedHighlights = {
        properties: properties.slice(),
        isFresh: true,
        partial: false
      };
      hasCachedHighlights = true;
    }).catch(function (error) {
      console.error('Erro ao carregar imóveis destacados:', error);
      var temporary = window.ArinoPublicApi.isTemporaryError(error);
      var message = temporary
        ? (hasCachedHighlights
          ? 'Não foi possível atualizar os destaques. O servidor pode estar iniciando; os dados salvos podem estar desatualizados.'
          : 'Não foi possível carregar os destaques. O servidor pode estar iniciando; tente novamente em instantes.')
        : 'A API não aceitou a consulta de destaques. Tente novamente ou volte mais tarde.';
      showHighlightsStatus(message, loadHighlights);
    }).finally(function () {
      highlightsRequest = null;
    });
    return highlightsRequest;
  }

  /* ---------- search ---------- */

  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();

      var finalidade = document.getElementById('finalidade');

      if (finalidade) {
        var value = finalidade.value;
        applyFilter(value || 'all');
      }

      var listings = document.getElementById('imoveis');

      if (listings) {
        listings.scrollIntoView({
          behavior: reduce ? 'auto' : 'smooth',
          block: 'start'
        });
      }
    });
  }

  cachedHighlights = window.ArinoPublicApi.readProperties(
    HIGHLIGHTS_CACHE_KEY
  );
  if (cachedHighlights) {
    hasCachedHighlights = true;
    renderProperties(cachedHighlights.properties);
    showHighlightsStatus(
      cachedHighlights.isFresh
        ? 'Destaques carregados do cache recente deste dispositivo.'
        : 'Exibindo destaques salvos neste dispositivo enquanto atualizamos. Esses dados podem estar desatualizados.'
    );
  } else {
    showHighlightsStatus('Carregando imóveis em destaque...');
  }

  loadHighlights();

})();