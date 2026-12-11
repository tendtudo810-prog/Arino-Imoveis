(function () {
  'use strict';

  var root = document.documentElement;
  var hd = document.getElementById('hd');
  var bar = document.getElementById('bar');
  var api = (window.ARINO_API_URL || window.location.origin).replace(/\/+$/, '');
  var propertyId = new URLSearchParams(window.location.search).get('id');
  var favoriteButton = document.getElementById('im-favorite');
  var favoriteMessage = document.getElementById('im-favorite-message');
  var favorite = false;
  var favoriteBusy = false;

  function onScroll() {
    var y = window.scrollY || 0;
    hd.classList.toggle('is-scrolled', y > 8);
    var max = root.scrollHeight - window.innerHeight;
    bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(y / max, 1) : 0) + ')';
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  var toggle = document.querySelector('.hd-search-toggle');
  var cancel = document.querySelector('.hd-cancel');
  var input = document.getElementById('hd-q');
  var clear = document.querySelector('.hd-clear');
  function openSearch() { hd.classList.add('is-search'); toggle.setAttribute('aria-expanded', 'true'); input.focus(); }
  function closeSearch() { hd.classList.remove('is-search'); toggle.setAttribute('aria-expanded', 'false'); }
  toggle.addEventListener('click', openSearch);
  cancel.addEventListener('click', closeSearch);
  input.addEventListener('input', function () { clear.hidden = !input.value; });
  clear.addEventListener('click', function () { input.value = ''; clear.hidden = true; input.focus(); });

  var burger = document.querySelector('.hd-burger');
  var drawer = document.getElementById('hd-drawer');
  function setMenu(open) {
    drawer.classList.toggle('is-open', open);
    drawer.inert = !open;
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    root.classList.toggle('hd-lock', open);
  }
  burger.addEventListener('click', function () { setMenu(burger.getAttribute('aria-expanded') !== 'true'); });
  drawer.addEventListener('click', function (event) { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    setMenu(false);
    closeSearch();
  });
  window.matchMedia('(min-width: 1100px)').addEventListener('change', function (event) { if (event.matches) setMenu(false); });

  function setField(name, value, fallback) {
    document.querySelectorAll('[data-field="' + name + '"]').forEach(function (element) {
      element.textContent = value === null || value === undefined || value === '' ? (fallback || '—') : value;
    });
  }
  function money(value) {
    var number = Number(value);
    return Number.isFinite(number) && number > 0
      ? number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
      : 'Consulte o valor';
  }
  function yesNo(value) { return value === true || value === 1 || value === '1' ? 'Sim' : 'Não'; }
  function hideMissingDetails(property) {
    ['area', 'areaConstruida', 'quartos', 'suites', 'banheiros', 'vagas', 'valorCondominio', 'valorIptu', 'codigo', 'aceitaFinanciamento', 'aceitaPermuta'].forEach(function (key) {
      var row = document.querySelector('[data-detail="' + key + '"]');
      if (row) row.hidden = property[key] === null || property[key] === undefined || property[key] === '';
    });
  }
  function photoUrl(value) {
    if (!value) return '';
    try { var url = new URL(value, api); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
    catch (_) { return ''; }
  }
  function showPhoto(url, alt, activeButton) {
    var stage = document.getElementById('stage');
    var empty = document.getElementById('gallery-empty');
    stage.src = url;
    stage.alt = alt;
    stage.hidden = false;
    empty.hidden = true;
    document.querySelectorAll('.im-thumbs button').forEach(function (button) {
      var active = button === activeButton;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }
  function renderPhotos(property) {
    var photos = Array.isArray(property.fotos) ? property.fotos : [];
    var usable = photos.map(function (photo) { return { url: photoUrl(photo.url), alt: property.titulo || 'Foto do imóvel' }; }).filter(function (photo) { return photo.url; });
    var gallery = document.getElementById('im-thumbs');
    gallery.replaceChildren();
    if (!usable.length) return;
    usable.forEach(function (photo, index) {
      var button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Ver foto ' + (index + 1));
      button.setAttribute('aria-pressed', 'false');
      button.dataset.src = photo.url;
      var image = document.createElement('img');
      image.src = photo.url;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      button.appendChild(image);
      button.addEventListener('click', function () { showPhoto(photo.url, photo.alt, button); });
      gallery.appendChild(button);
    });
    showPhoto(usable[0].url, usable[0].alt, gallery.firstElementChild);
  }
  function renderProperty(property) {
    var address = [property.logradouro, property.numero, property.complemento, property.bairro, property.cidade, property.estado]
      .filter(Boolean).join(', ');
    setField('categoria', property.categoria, 'Imóvel');
    setField('titulo', property.titulo, 'Imóvel');
    setField('endereco', address, 'Localização não informada');
    setField('area', property.area, '—');
    setField('areaConstruida', property.areaConstruida, '—');
    ['quartos', 'suites', 'banheiros', 'vagas'].forEach(function (key) { setField(key, property[key], '—'); });
    setField('valorCondominio', money(property.valorCondominio));
    setField('valorIptu', money(property.valorIptu));
    setField('codigo', property.codigo);
    setField('aceitaFinanciamento', yesNo(property.aceitaFinanciamento));
    setField('aceitaPermuta', yesNo(property.aceitaPermuta));
    setField('descricao', property.descricao, 'Descrição não informada.');
    setField('finalidade', property.finalidade, 'Valor do imóvel');
    setField('preco', money(property.preco));
    hideMissingDetails(property);
    var area = document.querySelector('#im-mobile-bar [data-field="area"]');
    if (area) area.textContent = property.area == null ? '—' : property.area + ' m²';
    renderPhotos(property);
    var whatsapp = 'https://wa.me/5561996973773?text=' + encodeURIComponent('Olá! Tenho interesse no imóvel ' + (property.codigo || property.titulo || property.id));
    document.querySelectorAll('#im-whatsapp, #im-whatsapp-mobile').forEach(function (link) { link.href = whatsapp; });
    document.title = (property.titulo || 'Detalhes do imóvel') + ' | Arino Imóveis';
  }
  function showLoadError(text) {
    document.querySelector('[data-field="titulo"]').textContent = text;
    document.querySelector('.im-content').setAttribute('aria-busy', 'false');
    document.getElementById('gallery-empty').textContent = text;
  }

  function paintFavorite() {
    favoriteButton.setAttribute('aria-pressed', String(favorite));
    favoriteButton.querySelector('span:last-child').textContent = favorite ? 'Remover dos favoritos' : 'Salvar nos favoritos';
    favoriteButton.querySelector('[aria-hidden="true"]').textContent = favorite ? '♥' : '♡';
  }
  async function updateFavorite() {
    if (favoriteBusy) return;
    var session = await (window.ArinoAuthUI ? window.ArinoAuthUI.aguardarSessao() : Promise.resolve(null));
    if (!session || session.tipo_conta !== 'usuario') {
      window.location.href = 'login.html?next=' + encodeURIComponent('imovel-detalhado.html?id=' + propertyId);
      return;
    }
    favoriteBusy = true;
    favoriteButton.disabled = true;
    try {
      var response = await fetch(api + '/api/usuarios/me/favoritos/' + encodeURIComponent(propertyId), {
        method: favorite ? 'DELETE' : 'POST', credentials: 'include', cache: 'no-store',
        headers: { 'Accept': 'application/json' }
      });
      var result = await response.json().catch(function () { return {}; });
      if (response.status === 401) {
        if (window.ArinoAuthUI) window.ArinoAuthUI.marcarDeslogado();
        window.location.href = 'login.html?next=' + encodeURIComponent('imovel-detalhado.html?id=' + propertyId);
        return;
      }
      if (!response.ok) throw new Error(result.erro || 'Não foi possível atualizar os favoritos.');
      favorite = Boolean(result.favoritado);
      paintFavorite();
      favoriteMessage.textContent = favorite ? 'Imóvel salvo nos favoritos.' : 'Imóvel removido dos favoritos.';
    } catch (error) {
      favoriteMessage.textContent = error.message;
    } finally {
      favoriteBusy = false;
      favoriteButton.disabled = false;
    }
  }
  async function initFavorite() {
    var session = await (window.ArinoAuthUI ? window.ArinoAuthUI.aguardarSessao() : Promise.resolve(null));
    if (session && session.tipo_conta === 'administrador') return;
    favoriteButton.hidden = false;
    if (!session || session.tipo_conta !== 'usuario') {
      favoriteMessage.textContent = 'Entre na sua conta para salvar este imóvel.';
      return;
    }
    try {
      var response = await fetch(api + '/api/usuarios/me/favoritos/' + encodeURIComponent(propertyId), { credentials: 'include', cache: 'no-store' });
      if (response.status === 401) {
        if (window.ArinoAuthUI) window.ArinoAuthUI.marcarDeslogado();
        favoriteMessage.textContent = 'Sua sessão expirou. Entre novamente para salvar este imóvel.';
        return;
      }
      if (!response.ok) throw new Error('Não foi possível verificar os favoritos.');
      var result = await response.json();
      favorite = Boolean(result.favoritado);
      paintFavorite();
    } catch (error) { favoriteMessage.textContent = error.message; }
  }
  favoriteButton.addEventListener('click', updateFavorite);

  var sections = document.querySelectorAll('.hd-sub a');
  var sectionMap = {};
  sections.forEach(function (link) { sectionMap[link.getAttribute('href').slice(1)] = link; });
  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        sections.forEach(function (link) { link.removeAttribute('aria-current'); });
        var link = sectionMap[entry.target.id];
        if (link) { link.setAttribute('aria-current', 'location'); link.scrollIntoView({ block: 'nearest', inline: 'center' }); }
      });
    }, { rootMargin: '-35% 0px -60% 0px' });
    Object.keys(sectionMap).forEach(function (id) { var element = document.getElementById(id); if (element) observer.observe(element); });
  }

  if (!/^\d+$/.test(propertyId || '')) {
    showLoadError('Imóvel não encontrado.');
    return;
  }
  fetch(api + '/api/imoveis/' + encodeURIComponent(propertyId), { headers: { Accept: 'application/json' } })
    .then(function (response) { if (!response.ok) throw new Error(response.status === 404 ? 'Imóvel não encontrado.' : 'Não foi possível carregar este imóvel.'); return response.json(); })
    .then(function (data) { if (!data.imovel) throw new Error('Imóvel não encontrado.'); renderProperty(data.imovel); initFavorite(); })
    .catch(function (error) { showLoadError(error.message); });
})();
