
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
    const propertyPrefetcher = window.ArinoPublicApi.createPropertyPrefetcher(
        API_BASE
    );

    const PER_PAGE = 50;
    const INITIAL_VISIBLE_PROPERTIES = 12;
    const MAX_PARALLEL_PAGE_REQUESTS = 2;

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

        throw new TypeError('Formato de resposta da API de imóveis inválido.');
    }

    // A API separa categoria (tipo) de finalidade.
    // Ex.: tipo = Casa; finalidade = Venda.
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

    // Utiliza os campos efetivamente retornados pela API.
    // Remove informações repetidas de localização.
    function getLocation(property) {
        const parts = [
            property.bairro,
            property.localizacao,
            property.cidade,
            property.estado
        ]
            .filter(Boolean)
            .map(value => String(value).trim())
            .filter((value, index, array) =>
                array.findIndex(item =>
                    normalize(item) === normalize(value)
                ) === index
            );

        return parts.length
            ? parts.join(' · ')
            : 'Localização não informada';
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

        const location = escapeHTML(getLocation(property));

        // Finalidade determina o comportamento do filtro.
        const kind = getKind(property.finalidade);

        // Tipo continua sendo a categoria exibida no card.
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
                decoding="async"
                width="800"
                height="600"
                fetchpriority="low"
                onerror="this.hidden=true"
                style="width:100%;height:100%;object-fit:cover;display:block;"
            >`
            : '';

        const propertyId = encodeURIComponent(property.id ?? '');
        const propertyDataId = escapeHTML(property.id ?? '');

        return `
            <div class="prop-item reveal"
                 data-kind="${kind}"
                 data-property-id="${propertyDataId}"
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

    function renderGrid(grid, properties, emptyMessage) {
        if (!grid) return;

        if (!properties.length) {
            grid.innerHTML = `
                <p style="grid-column:1/-1;">
                    ${escapeHTML(
                        emptyMessage ||
                        'Nenhum imóvel disponível nesta seção no momento.'
                    )}
                </p>
            `;

            return;
        }

        grid.innerHTML = properties
            .map((property, index) => createCard(property, index))
            .join('');
        propertyPrefetcher.observe(grid);
    }

    // =====================================================
    // 5. COMUNICAÇÃO COM A API
    // =====================================================

    async function requestJSON(endpoint) {
        return window.ArinoPublicApi.fetchJSON(`${API_BASE}${endpoint}`);
    }

    // Percorre todas as páginas da listagem pública.
    async function fetchAllProperties(onFirstPage) {
        const firstPayload = await requestJSON(
            `/api/imoveis?page=1&per_page=${PER_PAGE}`
        );

        const firstPage = getList(firstPayload);

        const totalPages = Math.max(
            1,
            Number(firstPayload?.paginacao?.total_paginas) || 1
        );

        onFirstPage(firstPage, totalPages > 1);

        if (totalPages === 1) return firstPage;

        // Permite pintar os primeiros resultados antes de buscar o restante.
        await new Promise(resolve => window.setTimeout(resolve, 0));

        const remainingProperties = [];
        for (
            let firstPageNumber = 2;
            firstPageNumber <= totalPages;
            firstPageNumber += MAX_PARALLEL_PAGE_REQUESTS
        ) {
            const pageNumbers = Array.from(
                { length: Math.min(
                    MAX_PARALLEL_PAGE_REQUESTS,
                    totalPages - firstPageNumber + 1
                ) },
                (_, index) => firstPageNumber + index
            );
            const pageResults = await Promise.allSettled(
                pageNumbers.map(async page => {
                    const payload = await requestJSON(
                        `/api/imoveis?page=${page}&per_page=${PER_PAGE}`
                    );
                    return getList(payload);
                })
            );
            const failedPage = pageResults.find(result => result.status === 'rejected');
            if (failedPage) throw failedPage.reason;
            remainingProperties.push(
                ...pageResults.flatMap(result => result.value)
            );
        }

        return [...firstPage, ...remainingProperties];
    }

    // =====================================================
    // 6. ORGANIZAÇÃO DOS IMÓVEIS
    // =====================================================

    function renderPropertyGroups(
        allProperties,
        featuredProperties,
        initial = false
    ) {
        const visibleProperties = properties => initial
            ? properties.slice(0, INITIAL_VISIBLE_PROPERTIES)
            : properties;
        renderGrid(grids.destaques, featuredProperties);
        renderGrid(grids.procurados, [], 'Em breve, você poderá conferir os imóveis mais procurados.');
        const wellLocated = allProperties
            .filter(property => property.bairro || property.localizacao || property.cidade)
            .sort((a, b) => getLocation(a).localeCompare(getLocation(b), 'pt-BR'));
        renderGrid(grids.localizados, visibleProperties(wellLocated));
        const premiumProperties = [...allProperties]
            .sort((a, b) => getPriceValue(b.preco) - getPriceValue(a.preco));
        renderGrid(grids.nobres, visibleProperties(premiumProperties));
        renderGrid(grids.disponiveis, visibleProperties(allProperties));
        window.dispatchEvent(new Event('arino:properties-updated'));
    }

    function getFeaturedFromPage(properties) {
        return properties
            .filter(property =>
                property.posicao_destaque !== null &&
                property.posicao_destaque !== undefined
            )
            .sort((a, b) =>
                Number(a.posicao_destaque) - Number(b.posicao_destaque)
            )
            .map(property => ({ ...property, destaque: true }));
    }

    function appendGridNotice(grid, message, retry) {
        if (!grid) return;
        const notice = document.createElement('p');
        notice.className = 'grid-status';
        notice.setAttribute('role', 'status');
        notice.textContent = message;
        grid.appendChild(notice);
        if (retry) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn property-retry';
            button.textContent = 'Tentar novamente';
            button.addEventListener('click', retry);
            grid.appendChild(button);
        }
    }

    function clearGridNotices() {
        Object.values(grids).forEach(grid => {
            if (!grid) return;
            grid.querySelectorAll('.grid-status, .property-retry').forEach(
                element => element.remove()
            );
        });
    }

    const PROPERTY_CACHE_KEY = 'catalog';
    let loadPromise = null;
    let hasDisplayedProperties = false;
    let cachedCatalog = null;

    async function loadPropertiesOnce() {
        let initialPageRendered = false;
        let catalogHasMorePages = false;

        try {
            clearGridNotices();
            if (hasDisplayedProperties) {
                appendGridNotice(
                    grids.disponiveis,
                    cachedCatalog && cachedCatalog.partial
                        ? 'Exibindo parte do catálogo salvo enquanto atualizamos. A lista pode estar incompleta ou desatualizada.'
                        : cachedCatalog
                            ? 'Exibindo imóveis salvos neste dispositivo enquanto atualizamos. Esses dados podem estar desatualizados.'
                            : 'Exibindo imóveis já carregados enquanto atualizamos. A lista pode estar incompleta.'
                );
            } else {
                Object.values(grids).forEach(grid => {
                    if (grid) {
                        grid.innerHTML = '<p class="grid-status">Carregando imóveis...</p>';
                    }
                });
            }

            const allProperties = await fetchAllProperties((firstPage, hasMorePages) => {
                initialPageRendered = true;
                catalogHasMorePages = hasMorePages;
                if (hasDisplayedProperties && hasMorePages) return;

                hasDisplayedProperties = true;
                renderPropertyGroups(
                    firstPage,
                    getFeaturedFromPage(firstPage),
                    hasMorePages
                );
                if (!hasMorePages) {
                    window.ArinoPublicApi.saveProperties(
                        PROPERTY_CACHE_KEY,
                        firstPage
                    );
                    cachedCatalog = {
                        properties: firstPage,
                        isFresh: firstPage.length <= 250,
                        partial: firstPage.length > 250
                    };
                }
            });
            if (catalogHasMorePages) {
                window.ArinoPublicApi.saveProperties(
                    PROPERTY_CACHE_KEY,
                    allProperties
                );
                cachedCatalog = {
                    properties: allProperties.slice(0, 250),
                    isFresh: allProperties.length <= 250,
                    partial: allProperties.length > 250
                };
                renderPropertyGroups(
                    allProperties,
                    getFeaturedFromPage(allProperties)
                );
            }

            console.info(
                `[Arino Imóveis] ${allProperties.length} imóveis carregados.`
            );

        } catch (error) {
            console.error(
                '[Arino Imóveis] Erro ao carregar anúncios:',
                error
            );

            if (initialPageRendered) {
                clearGridNotices();
                appendGridNotice(
                    grids.disponiveis,
                    hasDisplayedProperties && cachedCatalog
                        ? 'Não foi possível atualizar o catálogo. Os imóveis salvos foram mantidos e podem estar desatualizados.'
                        : 'Não foi possível atualizar todo o catálogo. Os imóveis exibidos podem estar incompletos ou desatualizados.',
                    loadProperties
                );
            } else {
                if (!hasDisplayedProperties) {
                    Object.values(grids).forEach(grid => {
                        if (grid) grid.innerHTML = '';
                    });
                }
                const temporary = window.ArinoPublicApi.isTemporaryError(error);
                let message;
                if (!temporary) {
                    message = 'A API não aceitou a consulta de imóveis. Tente novamente ou volte mais tarde.';
                } else if (cachedCatalog) {
                    message = 'Não foi possível atualizar os imóveis. O servidor pode estar iniciando; os dados salvos podem estar desatualizados.';
                } else if (hasDisplayedProperties) {
                    message = 'Não foi possível concluir o carregamento. Os imóveis já exibidos podem estar incompletos.';
                } else {
                    message = 'Não foi possível carregar os imóveis. O servidor pode estar iniciando; tente novamente em instantes.';
                }
                Object.values(grids).forEach(grid => appendGridNotice(
                    grid,
                    message,
                    loadProperties
                ));
            }
        }
    }

    function loadProperties(force) {
        if (loadPromise) return loadPromise;
        if (cachedCatalog && cachedCatalog.isFresh && !force) {
            clearGridNotices();
            appendGridNotice(
                grids.disponiveis,
                'Imóveis carregados do cache recente deste dispositivo.'
            );
            return Promise.resolve();
        }
        loadPromise = loadPropertiesOnce().finally(() => {
            loadPromise = null;
        });
        return loadPromise;
    }

    // =====================================================
    // 7. INICIALIZAÇÃO
    // =====================================================

    cachedCatalog = window.ArinoPublicApi.readProperties(
        PROPERTY_CACHE_KEY
    );
    if (cachedCatalog) {
        hasDisplayedProperties = true;
        renderPropertyGroups(
            cachedCatalog.properties,
            getFeaturedFromPage(cachedCatalog.properties),
            cachedCatalog.properties.length > INITIAL_VISIBLE_PROPERTIES
        );
        appendGridNotice(
            grids.disponiveis,
            cachedCatalog.isFresh
                ? 'Imóveis carregados do cache recente deste dispositivo.'
                : cachedCatalog.partial
                    ? 'Exibindo parte do catálogo salvo; a lista pode estar incompleta ou desatualizada.'
                    : 'Exibindo imóveis salvos neste dispositivo enquanto atualizamos. Esses dados podem estar desatualizados.'
        );
    } else {
        Object.values(grids).forEach(grid => {
            if (grid) {
                grid.innerHTML = '<p class="grid-status">Carregando imóveis...</p>';
            }
        });
    }

    loadProperties();

})();
