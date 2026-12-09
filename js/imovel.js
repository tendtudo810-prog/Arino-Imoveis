(function () {
  'use strict';

  var root = document.documentElement;
  var hd = document.getElementById('hd');
  var bar = document.getElementById('bar');

  /* ---------- Header: sombra e barra de progresso ---------- */
  function onScroll() {
    var y = window.scrollY || 0;
    hd.classList.toggle('is-scrolled', y > 8);
    var max = root.scrollHeight - window.innerHeight;
    bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(y / max, 1) : 0) + ')';
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- Busca ---------- */
  var toggle = document.querySelector('.hd-search-toggle');
  var cancel = document.querySelector('.hd-cancel');
  var input = document.getElementById('hd-q');
  var clear = document.querySelector('.hd-clear');

  function openSearch() {
    hd.classList.add('is-search');
    toggle.setAttribute('aria-expanded', 'true');
    input.focus();
  }
  function closeSearch() {
    hd.classList.remove('is-search');
    toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.addEventListener('click', openSearch);
  cancel.addEventListener('click', closeSearch);
  input.addEventListener('input', function () { clear.hidden = !input.value; });
  clear.addEventListener('click', function () {
    input.value = '';
    clear.hidden = true;
    input.focus();
  });

  /* ---------- Menu do celular ---------- */
  var burger = document.querySelector('.hd-burger');
  var drawer = document.getElementById('hd-drawer');

  function setMenu(open) {
    drawer.classList.toggle('is-open', open);
    drawer.inert = !open;
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    root.classList.toggle('hd-lock', open);
  }
  burger.addEventListener('click', function () {
    setMenu(burger.getAttribute('aria-expanded') !== 'true');
  });
  drawer.addEventListener('click', function (e) {
    if (e.target.closest('a')) setMenu(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    setMenu(false);
    closeSearch();
  });
  window.matchMedia('(min-width: 1100px)').addEventListener('change', function (e) {
    if (e.matches) setMenu(false);
  });

  /* ---------- Galeria ---------- */
  var stage = document.getElementById('stage');
  var thumbs = document.querySelectorAll('.im-thumbs button');
  thumbs.forEach(function (btn) {
    btn.addEventListener('click', function () {
      stage.src = btn.dataset.src;
      stage.alt = btn.dataset.alt || '';
      thumbs.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    });
  });

  /* ---------- Favoritos (localStorage) ---------- */
  var fav = document.getElementById('fav');
  var KEY = 'arino:favoritos';

  function readFavs() {
    try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; }
  }
  function writeFavs(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* sem armazenamento */ }
  }
  function paintFav(on) {
    fav.setAttribute('aria-pressed', String(on));
    fav.querySelector('span').textContent = on ? 'Salvo nos favoritos' : 'Salvar nos favoritos';
  }

  paintFav(readFavs().indexOf(fav.dataset.id) > -1);
  fav.addEventListener('click', function () {
    var list = readFavs();
    var i = list.indexOf(fav.dataset.id);
    if (i > -1) list.splice(i, 1); else list.push(fav.dataset.id);
    writeFavs(list);
    paintFav(i === -1);
  });

  /* ---------- Seção atual na sub-barra ---------- */
  var links = document.querySelectorAll('.hd-sub a');
  var map = {};
  links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        links.forEach(function (a) { a.removeAttribute('aria-current'); });
        var a = map[en.target.id];
        if (a) {
          a.setAttribute('aria-current', 'location');
          a.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
      });
    }, { rootMargin: '-35% 0px -60% 0px' });

    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) io.observe(el);
    });
  }
})();