/* Header Arino Imóveis — js/header.js (carregar antes dos outros scripts) */
(function () {
  var root = document.documentElement;
  var hd = document.getElementById("hd");
  if (!hd) return;

  var drawer = document.getElementById("hd-drawer");
  var burger = hd.querySelector(".hd-burger");
  var toggle = hd.querySelector(".hd-search-toggle");
  var form = document.getElementById("hd-search");
  var input = document.getElementById("hd-q");
  var clearBtn = hd.querySelector(".hd-clear");
  var cancelBtn = hd.querySelector(".hd-cancel");
  var empty = document.getElementById("hd-empty");
  var emptyQ = document.getElementById("hd-empty-q");
  var emptyBtn = empty && empty.querySelector("button");
  var mqPanel = window.matchMedia("(max-width: 767px)");
  var mqDesktop = window.matchMedia("(min-width: 1100px)");
  var drawerOpen = false;
  var searchOpen = false;

  /* ---------- Menu ---------- */
  function setDrawer(open) {
    drawerOpen = open;
    if (!drawer || !burger) return;
    if (open && searchOpen) setSearch(false);
    drawer.classList.toggle("is-open", open);
    if (open) drawer.removeAttribute("inert"); else drawer.setAttribute("inert", "");
    burger.setAttribute("aria-expanded", String(open));
    burger.setAttribute("aria-label", open ? "Fechar menu" : "Abrir menu");
    root.classList.toggle("hd-lock", open);
  }

  /* ---------- Busca (barra cheia no celular) ---------- */
  function syncSearchInert() {
    if (!form) return;
    if (mqPanel.matches && !searchOpen) form.setAttribute("inert", "");
    else form.removeAttribute("inert");
  }
  function setSearch(open) {
    searchOpen = open;
    if (open && drawerOpen) setDrawer(false);
    hd.classList.toggle("is-search", open);
    if (toggle) toggle.setAttribute("aria-expanded", String(open));
    syncSearchInert();
    if (open && mqPanel.matches && input) input.focus();
    if (!open && mqPanel.matches && input) input.blur();
  }

  if (burger) burger.addEventListener("click", function () { setDrawer(!drawerOpen); });
  if (toggle) toggle.addEventListener("click", function () { setSearch(!searchOpen); });
  if (cancelBtn) cancelBtn.addEventListener("click", function () { setSearch(false); });
  if (drawer) drawer.addEventListener("click", function (e) {
    if (e.target.closest("a")) setDrawer(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (drawerOpen) setDrawer(false);
    else if (searchOpen && mqPanel.matches) setSearch(false);
  });
  function onMq() {
    if (mqDesktop.matches && drawerOpen) setDrawer(false);
    if (!mqPanel.matches && searchOpen) setSearch(false);
    syncSearchInert();
  }
  (mqPanel.addEventListener ? mqPanel.addEventListener("change", onMq) : mqPanel.addListener(onMq));
  (mqDesktop.addEventListener ? mqDesktop.addEventListener("change", onMq) : mqDesktop.addListener(onMq));
  if (drawer) drawer.setAttribute("inert", "");
  syncSearchInert();

  /* ---------- Filtro de busca nos imóveis ---------- */
  function norm(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  var sections = Array.prototype.slice.call(
    document.querySelectorAll("main section.section")
  );
  var timer;

  function runFilter() {
    var raw = input ? input.value.trim() : "";
    var tokens = norm(raw).split(/\s+/).filter(Boolean);
    var items = Array.prototype.slice.call(
      document.querySelectorAll("main .prop-item")
    );
    if (clearBtn) clearBtn.hidden = !raw;
    items.forEach(function (it) {
      var t = norm(it.textContent);
      var ok = tokens.every(function (k) { return t.indexOf(k) !== -1; });
      it.toggleAttribute("data-hd-hide", !ok);
    });
    var any = false;
    sections.forEach(function (s) {
      var has = !tokens.length || !!s.querySelector(".prop-item:not([data-hd-hide])");
      s.toggleAttribute("data-hd-hide", !has);
      if (has) any = true;
    });
    if (empty) {
      var none = tokens.length && !any;
      empty.hidden = !none;
      if (emptyQ) emptyQ.textContent = raw;
    }
    spy();
  }

  window.addEventListener("arino:properties-updated", runFilter);

  if (input) {
    input.addEventListener("input", function () {
      if (clearBtn) clearBtn.hidden = !input.value;
      clearTimeout(timer);
      timer = setTimeout(runFilter, 120);
    });
  }
  if (form) form.addEventListener("submit", function (e) {
    e.preventDefault();
    runFilter();
    var first = document.querySelector("main section.section:not([data-hd-hide])");
    if (input && input.value.trim() && first) first.scrollIntoView({ behavior: "smooth", block: "start" });
    if (mqPanel.matches) setSearch(false);
  });
  function clearSearch() {
    if (!input) return;
    input.value = "";
    runFilter();
    if (!emptyBtn || document.activeElement !== emptyBtn) input.focus();
  }
  if (clearBtn) clearBtn.addEventListener("click", clearSearch);
  if (emptyBtn) emptyBtn.addEventListener("click", clearSearch);

  /* ---------- Header: sombra ao rolar + seção ativa ---------- */
  var subLinks = Array.prototype.slice.call(hd.querySelectorAll(".hd-sub a"));
  var targets = subLinks.map(function (a) {
    return document.getElementById(a.getAttribute("href").slice(1));
  });
  var ticking = false;

  function spy() {
    var y = hd.offsetHeight + 90;
    var current = -1;
    targets.forEach(function (el, i) {
      if (el && !el.hasAttribute("data-hd-hide") && el.getBoundingClientRect().top <= y) current = i;
    });
    subLinks.forEach(function (a, i) {
      if (i === current) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
  }
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      hd.classList.toggle("is-scrolled", window.scrollY > 8);
      spy();
      ticking = false;
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  onScroll();
})();
