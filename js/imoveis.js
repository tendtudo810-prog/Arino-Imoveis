
(function () {
    'use strict';

    // =====================================================
    // 1. CONFIGURAÇÕES
    // =====================================================

    const API_BASE = (
        window.ARINO_API_URL || window.location.origin
    ).replace(/\/+$/, '');

    const grids = {
        destaques: document.querySelector('#imoveis .prop-grid'),
        procurados: document.querySelector('#procurados .prop-grid'),
        localizados: document.querySelector('#localizados .prop-grid'),
        nobres: document.querySelector('#nobres .prop-grid'),
        disponiveis: document.querySelector('#disponiveis .prop-grid')
    };

    // =====================================================
    // 2. FUNÇÕES AUXILIARES
    // =====================================================

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, function (char) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#039;'
            }[char];
        });
    }

    function getList(payload) {
        if (Array.isArray(payload)) return payload;

        if (Array.isArray(payload?.imoveis)) return payload.imoveis;
        if (Array.isArray(payload?.data)) return payload.data;
        if (Array.isArray(payload?.properties)) return payload.properties;

        if (Array.isArray(payload?.data?.imoveis)) {
            return payload.data.imoveis;
        }

        return [];
    }

    function normalize(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    }

    function getKind(tipo) {
        const value = normalize(tipo);

        if (
            value.includes('aluguel') ||
            value.includes('alugar') ||
            value.includes('locacao')
        ) {
            return 'alugar';
        }

        if (value.includes('lancamento')) {
            return 'lancamento';
        }

        return 'comprar';
    }

    function getPriceValue(value) {
        if (typeof value === 'number') {
            return value;
        }

        if (value == null || value === '') {
            return 0;
        }

        const text = String(value)
            .trim()
            .replace(/[^\d,.-]/g, '');

        if (!text) return 0;

        // Exemplo: 150.000,50
        if (text.includes(',') && text.includes('.')) {
            return Number(
                text.replace(/\./g, '').replace(',', '.')
            ) || 0;
        }

        // Exemplo: 150.000
        if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
            return Number(text.replace(/\./g, '')) || 0;
        }

        // Exemplo: 150000,50
        if (text.includes(',')) {
            return Number(text.replace(',', '.')) || 0;
        }

        // Exemplo: 150000 ou 150000.50
        return Number(text) || 0;
    }

    function formatPrice(value) {
        const price = getPriceValue(value);

        if (!price) return 'Consulte o valor';

        return price.toLocaleString('pt-BR', {
            style: 'currency',
            currency: 'BRL',
            maximumFractionDigits: 0
        });
    }

    function getLocation(property) {
        const location = property.localizacao;
        const city = property.cidade;
        const state = property.estado;

        const details = [city, state].filter(Boolean).join(' - ');

        if (location && details) {
            return `${location} · ${details}`;
        }

        return location || details || 'Localização não informada';
    }

    function getImage(property) {
        let image =
            property.imagemPrincipal ||
            property.imagens?.find(img => img.principal)?.url ||
            property.imagens?.[0]?.url ||
            property.fotos?.[0]?.url ||
            property.fotos?.[0] ||
            '';

        if (typeof image === 'object') {
            image = image.url || image.src || '';
        }

        if (!image) return '';

        try {
            const url = new URL(image, API_BASE);

            if (!['http:', 'https:'].includes(url.protocol)) {
                return '';
            }

            return url.href;
        } catch {
            return '';
        }
    }

    function isSold(property) {
        return property.vendido === true ||
            normalize(property.status) === 'vendido';
    }

    // =====================================================
    // 3. CRIAÇÃO DOS CARDS
    // =====================================================

    function createCard(property, index) {
        const title = escapeHTML(
            property.titulo || 'Imóvel sem título'
        );

        const location = escapeHTML(getLocation(property));
        const kind = getKind(property.tipo);

        const tag = escapeHTML(
            property.tipo || 'Imóvel'
        );

        const image = getImage(property);

        const area = property.area
            ? `<li>${escapeHTML(property.area)} m²</li>`
            : '';

        const bedrooms = property.quartos != null
            ? `<li>${escapeHTML(property.quartos)} quartos</li>`
            : '';

        const parking = property.vagas != null
            ? `<li>${escapeHTML(property.vagas)} vagas</li>`
            : '';

        const specs = area + bedrooms + parking;

        const price = formatPrice(property.preco);

        const imageHTML = image
            ? `<img
           src="${escapeHTML(image)}"
           alt="${title}"
           loading="lazy"
           style="width:100%;height:100%;object-fit:cover;display:block;"
         >`
            : '';

        const propertyId = encodeURIComponent(property.id);

        return `
      <div class="prop-item reveal" data-kind="${kind}"
           style="--d: ${Math.min(index * 0.06, 0.36)}s">

        <article class="prop">

          <div class="prop-media">
            ${imageHTML}
            <span class="tag">${tag}</span>
          </div>

          <div class="prop-body">

            <p class="prop-loc">${location}</p>

            <h3>${title}</h3>

            <ul class="specs">
              ${specs || '<li>Consulte as características</li>'}
            </ul>

            <div class="prop-foot">

              <span class="price">${price}</span>

              <a class="arrow"
                 href="imovel-detalhado.html?id=${propertyId}"
                 aria-label="Ver detalhes de ${title}">

                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>

              </a>

            </div>

          </div>

        </article>

      </div>
    `;
    }

    // =====================================================
    // 4. RENDERIZAÇÃO DAS SEÇÕES
    // =====================================================

    function renderGrid(grid, properties) {
        if (!grid) return;

        if (!properties.length) {
            grid.innerHTML = `
        <p style="grid-column:1/-1;">
          Nenhum imóvel disponível nesta seção no momento.
        </p>
      `;

            return;
        }

        grid.innerHTML = properties
            .map((property, index) => createCard(property, index))
            .join('');
    }

    // =====================================================
    // 5. CARREGAMENTO DA API
    // =====================================================

    async function fetchProperties(endpoint) {
        const response = await fetch(`${API_BASE}${endpoint}`);

        if (!response.ok) {
            throw new Error(`Erro ao carregar imóveis: ${response.status}`);
        }

        const payload = await response.json();

        return getList(payload);
    }

    // =====================================================
    // 6. ORGANIZAÇÃO DOS IMÓVEIS
    // =====================================================

    async function loadProperties() {
        try {
            // Busca todos os imóveis públicos.
            const allProperties = await fetchProperties('/api/imoveis');

            // Busca os imóveis destacados pelo administrador.
            const featuredProperties = await fetchProperties(
                '/api/imoveis/destaques'
            );

            // Em alta: anúncios marcados como destaque.
            renderGrid(
                grids.destaques,
                featuredProperties
            );

            // Mais procurados: ainda não há métrica de procura
            // cadastrada no banco de dados.
            renderGrid(
                grids.procurados,
                []
            );

            // Bem localizados: anúncios com localização cadastrada.
            const wellLocated = allProperties
                .filter(property =>
                    property.localizacao || property.cidade
                )
                .sort((a, b) =>
                    getLocation(a).localeCompare(
                        getLocation(b),
                        'pt-BR'
                    )
                );

            renderGrid(
                grids.localizados,
                wellLocated
            );

            // Mais nobres: imóveis ordenados pelo maior preço.
            const premiumProperties = [...allProperties]
                .sort((a, b) =>
                    getPriceValue(b.preco) - getPriceValue(a.preco)
                );

            renderGrid(
                grids.nobres,
                premiumProperties
            );

            // Disponíveis: todos os imóveis que não foram vendidos.
            const availableProperties = allProperties
                .filter(property => !isSold(property));

            renderGrid(
                grids.disponiveis,
                availableProperties
            );

        } catch (error) {
            console.error(
                '[Arino Imóveis] Erro ao carregar anúncios:',
                error
            );

            Object.values(grids).forEach(grid => {
                if (grid) {
                    grid.innerHTML = `
            <p style="grid-column:1/-1;">
              Não foi possível carregar os imóveis.
              Tente novamente mais tarde.
            </p>
          `;
                }
            });
        }
    }

    // =====================================================
    // 7. INICIALIZAÇÃO
    // =====================================================

    loadProperties();

})();
