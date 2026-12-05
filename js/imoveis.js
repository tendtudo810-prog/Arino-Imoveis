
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

    function normalize(value) {
        return String(value ?? '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    }

    function getList(payload) {
        if (Array.isArray(payload)) return payload;

        if (Array.isArray(payload?.imoveis)) {
            return payload.imoveis;
        }

        return [];
    }

    function getKind(finalidade) {
        const value = normalize(finalidade);

        if (
            value.includes('aluguel') ||
            value.includes('alugar') ||
            value.includes('locacao')
        ) {
            return 'alugar';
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

        if (text.includes(',') && text.includes('.')) {
            return Number(
                text.replace(/\./g, '').replace(',', '.')
            ) || 0;
        }

        if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
            return Number(text.replace(/\./g, '')) || 0;
        }

        if (text.includes(',')) {
            return Number(text.replace(',', '.')) || 0;
        }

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
        const neighborhood = property.bairro;
        const city = property.cidade;
        const state = property.estado;

        const cityState = [city, state]
            .filter(Boolean)
            .join(' - ');

        if (neighborhood && cityState) {
            return `${neighborhood} · ${cityState}`;
        }

        return neighborhood ||
            cityState ||
            'Localização não informada';
    }

    function getImage(property) {
        let image =
            property.imagemPrincipal ||
            property.fotos?.find(
                foto => foto.imagem_principal || foto.principal
            )?.url ||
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

    // =====================================================
    // 3. CRIAÇÃO DOS CARDS
    // =====================================================

    function createCard(property, index) {
        const title = escapeHTML(
            property.titulo || 'Imóvel sem título'
        );

        const location = escapeHTML(
            getLocation(property)
        );

        const kind = getKind(property.finalidade);

        const tag = escapeHTML(
            property.tipo || 'Imóvel'
        );

        const image = getImage(property);

        const area = property.area != null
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
            <div class="prop-item reveal"
                 data-kind="${kind}"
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
    // 5. COMUNICAÇÃO COM A API
    // =====================================================

    async function fetchJSON(endpoint) {
        const response = await fetch(`${API_BASE}${endpoint}`);

        if (!response.ok) {
            throw new Error(
                `Erro ao carregar dados da API: ${response.status}`
            );
        }

        return response.json();
    }

    async function fetchFeaturedProperties() {
        const payload = await fetchJSON('/api/imoveis/destaques');

        return getList(payload);
    }

    async function fetchAllPublicProperties() {
        const perPage = 50;

        const firstPayload = await fetchJSON(
            `/api/imoveis?page=1&per_page=${perPage}`
        );

        const properties = getList(firstPayload);

        const totalPages = Number(
            firstPayload?.paginacao?.total_paginas
        ) || 1;

        for (let page = 2; page <= totalPages; page++) {
            const payload = await fetchJSON(
                `/api/imoveis?page=${page}&per_page=${perPage}`
            );

            properties.push(...getList(payload));
        }

        return properties;
    }

    // =====================================================
    // 6. ORGANIZAÇÃO DOS IMÓVEIS
    // =====================================================

    async function loadProperties() {
        try {
            const [
                allProperties,
                featuredProperties
            ] = await Promise.all([
                fetchAllPublicProperties(),
                fetchFeaturedProperties()
            ]);

            // EM ALTA
            // Imóveis selecionados pelo administrador.

            renderGrid(
                grids.destaques,
                featuredProperties
            );

            // BEM LOCALIZADOS
            // Imóveis que possuem bairro ou cidade cadastrados.

            const wellLocated = allProperties
                .filter(property =>
                    property.bairro || property.cidade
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

            // MAIS NOBRES
            // Imóveis organizados pelo maior preço.

            const premiumProperties = [...allProperties]
                .sort((a, b) =>
                    getPriceValue(b.preco) -
                    getPriceValue(a.preco)
                );

            renderGrid(
                grids.nobres,
                premiumProperties
            );

            // DISPONÍVEIS
            // A API pública já retorna somente imóveis
            // publicados e disponíveis.

            renderGrid(
                grids.disponiveis,
                allProperties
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
