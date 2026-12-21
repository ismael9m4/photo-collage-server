// Galería para buscar y descargar fotos.
// /kiosco: pantalla táctil del evento (descarga con QR, protector de pantalla)
// /fotos:   celular del invitado (descarga directa)
const KIOSK = location.pathname.startsWith("/kiosco");
if (KIOSK) {
  const qrLib = document.createElement("script");
  qrLib.src = "/vendor/qrcode.js";
  document.head.append(qrLib);
}
document.body.classList.add(KIOSK ? "mode-kiosk" : "mode-phone");
// Kiosco con pocos recursos: sin desenfoques, partículas ni animaciones continuas (es lo que más cuesta dibujar).
// Se detecta solo; se fuerza con /kiosco?liviano=1 o se apaga con ?liviano=0.
const LITE = (() => {
  const forced = new URLSearchParams(location.search).get("liviano");
  if (forced) return forced === "1";
  return KIOSK && ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4);
})();
document.body.classList.toggle("lite", LITE);

const $ = (s) => document.getElementById(s);
const grid = $("grid");
const viewer = $("viewer");

let cfg = { kioskIdle: 60, kioskScreensaver: true, downloadStyle: "elegante" };
let photos = [];
let filter = "all";     // "all" o la hora de inicio (timestamp)
let visible = [];       // fotos con el filtro actual
let index = -1;         // foto abierta en el visor
let unseen = 0;         // fotos nuevas que llegaron mientras se navegaba
const isOpen = () => viewer.classList.contains("open");

// ==============================
// Filtros por hora
// ==============================
function hourStart(ts) {
  const d = new Date(ts);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}

function renderChips() {
  const buckets = new Map();
  for (const p of photos) {
    const h = hourStart(p.ts);
    buckets.set(h, (buckets.get(h) || 0) + 1);
  }
  if (filter !== "all" && !buckets.has(filter)) filter = "all";

  const chips = $("chips");
  chips.innerHTML = "";
  const add = (key, label, n) => {
    const b = document.createElement("button");
    b.className = "chip" + (filter === key ? " on" : "");
    b.innerHTML = `${key === "all" ? App.icon("grid") : App.icon("clock")}<span>${label}</span><small>${n}</small>`;
    b.onclick = () => {
      filter = key;
      renderChips();
      renderGrid();
      scrollTo({ top: 0 });
    };
    chips.append(b);
  };
  add("all", "Todas", photos.length);
  if (buckets.size > 1) {
    for (const [h, n] of [...buckets].sort((a, b) => b[0] - a[0])) {
      add(h, `${App.time(h)} – ${App.time(h + 3600000)}`, n);
    }
  }
}

// ==============================
// Grilla
// ==============================
function tile(p, i, { featured = false, pop = false } = {}) {
  const btn = document.createElement("button");
  btn.className = "tile" + (featured ? " featured" : "") + (pop ? " pop" : "");
  btn.dataset.id = p.id;
  btn.style.setProperty("--i", Math.min(i, 18));
  const img = new Image();
  img.loading = i < 12 ? "eager" : "lazy";
  img.decoding = "async";
  img.alt = "";
  img.onload = () => img.classList.add("loaded");
  // la destacada usa la versión mediana para que se vea nítida
  img.src = featured ? App.view(p.id) : App.thumb(p.id);
  const time = document.createElement("time");
  time.textContent = App.time(p.ts);
  btn.append(img, time);
  if (featured) {
    const label = document.createElement("span");
    label.className = "label";
    label.innerHTML = `${App.icon("sparkle")}<span>Última foto</span>`;
    btn.append(label);
  }
  return btn;
}

function renderGrid(popId) {
  visible = filter === "all" ? photos : photos.filter((p) => hourStart(p.ts) === filter);
  $("count").textContent = photos.length ? `${photos.length} foto${photos.length === 1 ? "" : "s"} del evento` : "";
  grid.replaceChildren(
    ...visible.map((p, i) => tile(p, i, { featured: filter === "all" && i === 0, pop: p.id === popId }))
  );
  if (!visible.length) {
    grid.innerHTML = `<div class="g-empty"><div class="title">Muy pronto</div><div class="rule"><i></i></div><p>Las fotos van a ir apareciendo aquí</p></div>`;
  }
}

grid.addEventListener("click", (e) => {
  const t = e.target.closest(".tile");
  if (t) openViewer(visible.findIndex((p) => p.id === t.dataset.id));
});

function refreshAll(popId) {
  unseen = 0;
  $("new-pill").classList.remove("show");
  renderChips();
  renderGrid(popId);
}

async function load() {
  try {
    photos = await App.photos();
    refreshAll();
  } catch {
    App.toast("Sin conexión con el servidor. Reintentando…");
    setTimeout(load, 4000);
  }
}

// ==============================
// Configuración y fotos en vivo
// ==============================
function applyConfig(c) {
  cfg = c;
  $("event-name").textContent = App.eventName(c.eventName);
  document.title = App.eventName(c.eventName);
  $("s-title").innerHTML = App.brandTitle(c.eventName);
  renderStyles();
  resetIdle();
}

// Foto nueva arriba de todo sin rearmar la grilla entera (con cientos de fotos se notaba)
function prependTile(p) {
  const old = grid.querySelector(".tile.featured");
  if (old) {
    old.classList.remove("featured");
    old.querySelector(".label")?.remove();
    old.querySelector("img").src = App.thumb(old.dataset.id);
  }
  grid.querySelector(".g-empty")?.remove();
  grid.prepend(tile(p, 0, { featured: true, pop: true }));
  $("count").textContent = `${photos.length} foto${photos.length === 1 ? "" : "s"} del evento`;
  renderChips();
}

App.live({
  added(p) {
    if (photos.some((x) => x.id === p.id)) return;
    const openId = visible[index]?.id;
    photos = [p, ...photos];
    if (filter === "all") visible = photos;
    if (openId) index = visible.findIndex((x) => x.id === openId); // la foto abierta no cambia
    if (scrollY < 80 && !isOpen() && filter === "all" && !unseen) {
      prependTile(p);
    } else {
      unseen++;
      $("new-pill").querySelector("span").textContent = `${unseen} foto${unseen === 1 ? " nueva" : "s nuevas"}`;
      $("new-pill").classList.add("show");
    }
  },
  removed({ id }) {
    const openId = visible[index]?.id;
    photos = photos.filter((p) => p.id !== id);
    const el = grid.querySelector(`.tile[data-id="${id}"]`);
    if (el && !el.classList.contains("featured") && filter === "all") {
      el.remove();
      visible = photos;
      $("count").textContent = photos.length ? `${photos.length} foto${photos.length === 1 ? "" : "s"} del evento` : "";
      renderChips();
    } else {
      renderChips();
      renderGrid();
    }
    if (isOpen()) {
      if (openId === id) closeViewer();
      else index = visible.findIndex((p) => p.id === openId);
    }
  },
  config: applyConfig,
  onResync: () => { load(); App.config().then(applyConfig); },
});

$("new-pill").onclick = () => {
  filter = "all";
  refreshAll();
  scrollTo({ top: 0, behavior: "smooth" });
};
$("to-top").onclick = () => scrollTo({ top: 0, behavior: "smooth" });
addEventListener("scroll", () => $("to-top").classList.toggle("show", scrollY > 600), { passive: true });

// ==============================
// Visor
// ==============================
function openViewer(i) {
  if (i < 0) return;
  viewer.classList.add("open");
  viewer.setAttribute("aria-hidden", "false");
  showAt(i, 0);
}

function closeViewer() {
  if (!isOpen()) return;
  marcoParty(false);
  chosenStyle = null; // el próximo invitado empieza con el estilo predeterminado
  chosenEffect = "";
  renderStyles();
  viewer.classList.remove("open");
  viewer.setAttribute("aria-hidden", "true");
  index = -1;
  if (unseen && scrollY < 80) refreshAll();
}

// Estilo de descarga elegido en el visor (si no eligen, el de /config)
let chosenStyle = null;
// Efecto del marco elegido ("" = sin efecto): se ve en pantalla y queda en la foto descargada
let chosenEffect = "";

$("v-effects-row").innerHTML = Decor.buttons();
const STYLE_NAMES = { elegante: "con firma", marco: "con marco", original: "original" };
const currentStyle = () => chosenStyle || cfg.downloadStyle || "elegante";

function renderStyles() {
  const s = currentStyle();
  document.querySelectorAll("#v-styles button").forEach((b) => {
    const on = b.dataset.style === s;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on);
  });
  $("v-dl-main").querySelector("span").textContent = `Descargar ${STYLE_NAMES[s]}`;
  document.querySelectorAll("#v-effects-row button").forEach((b) => {
    const on = b.dataset.effect === chosenEffect;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on);
  });
}

$("v-effects-row").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || b.dataset.effect === chosenEffect) return;
  chosenEffect = b.dataset.effect;
  renderStyles();
  if (index < 0) return;
  layoutPhoto();
  updateDownload();
  marcoParty();
});

$("v-styles").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || b.dataset.style === currentStyle()) return;
  chosenStyle = b.dataset.style;
  renderStyles();
  if (index < 0) return;
  // la vista previa se dibuja aquí mismo: cambiar de estilo es instantáneo
  layoutPhoto();
  $("v-photo").animate([{ opacity: 0.4, transform: "scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: EASE });
  updateDownload();
  marcoParty();
});

// Explosiones del estilo Marco sobre la vista previa: una vez al elegir el efecto y al cambiar de foto
const marcoFx = Burst($("v-burst"), { density: LITE ? 0.45 : 1 });
let marcoTimers = [];
function marcoParty(on = true) {
  marcoTimers.forEach((t) => (clearTimeout(t), clearInterval(t)));
  marcoTimers = [];
  marcoFx.clear();
  if (!on || !isOpen() || !chosenEffect) return;
  marcoFx.setKind(chosenEffect);
  const fire = () => {
    const st = $("v-stage").getBoundingClientRect();
    const r = $("v-photo").getBoundingClientRect();
    if (r.width) marcoFx.celebrate({ x: r.left - st.left, y: r.top - st.top, w: r.width, h: r.height });
  };
  marcoTimers = [setTimeout(fire, 250)]; // una sola vez: al elegir el efecto o al cambiar de foto
}

// ==============================
// Vista previa del estilo (misma composición que arma el servidor para la descarga)
// ==============================
const EASE = "cubic-bezier(0.2, 0.8, 0.3, 1)";
const MARCO = { side: 0.045, bottom: 0.19 }; // proporciones del marco respecto del lado corto de la foto

// Ajusta el título para que entre en el espacio, como hace el servidor
function fitTitle(el, maxW, maxH) {
  if (el.dataset.name !== cfg.eventName) {
    el.innerHTML = App.brandTitle(cfg.eventName);
    el.dataset.name = cfg.eventName;
  }
  el.style.fontSize = "100px";
  const k = Math.min(maxW / el.offsetWidth, maxH / el.offsetHeight) * 0.88;
  el.style.fontSize = `${100 * k}px`;
}

function layoutPhoto() {
  const p = visible[index];
  const img = $("v-img");
  if (!p || !img.naturalWidth) return;
  const fig = $("v-photo");
  const stage = $("v-stage");
  const style = currentStyle();
  const cs = getComputedStyle(stage);
  const SW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const SH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);

  // tamaño de la foto para que entre todo (foto + marco) en el escenario
  const a = img.naturalWidth / img.naturalHeight;
  const shortK = Math.min(a, 1);
  const side = style === "marco" ? MARCO.side : 0;
  const bottom = style === "marco" ? MARCO.bottom : 0;
  const h = Math.min(SW / (a + 2 * side * shortK), SH / (1 + (side + bottom) * shortK));
  const w = h * a;
  const s = h * shortK;

  fig.className = `v-photo st-${style}`;
  fig.style.setProperty("--w", `${w}px`);
  fig.style.setProperty("--h", `${h}px`);
  fig.style.setProperty("--s", `${s}px`);

  if (style === "elegante") {
    const land = w >= h;
    const band = h * (land ? 0.26 : 0.2);
    fig.style.setProperty("--fb", `${band}px`);
    fig.style.setProperty("--fm", `${s * 0.035}px`);
    fitTitle(fig.querySelector(".vp-firma .brand-title"), w * (land ? 0.2 : 0.34), band * 0.72);
    fig.querySelector(".vp-firma .vp-logo").style.width = `${w * (land ? 0.13 : 0.22)}px`;
  } else if (style === "marco") {
    const pad = s * MARCO.side;
    const W = w + pad * 2;
    const bandH = s * MARCO.bottom - pad * 0.62;
    fitTitle(fig.querySelector(".vp-band .brand-title"), W * 0.52, bandH * 0.8);
    // el logo del archivo tiene un tope de 380px: se respeta la misma proporción
    const fileScale = Math.min(1, 2400 / Math.max(p.w, p.h));
    const fileW = (p.w + 2 * MARCO.side * Math.min(p.w, p.h)) * fileScale;
    fig.querySelector(".vp-band .vp-logo").style.width = `${Math.min(W * 0.22, bandH * 0.5 * (248 / 88), (380 * W) / fileW)}px`;
  }

  // adornos fijos del efecto elegido: el mismo dibujo que lleva la foto descargada
  const decor = fig.querySelector(".vp-decor");
  const key = chosenEffect ? `${p.id}|${style}|${chosenEffect}` : "";
  if (decor.dataset.key !== key) {
    decor.dataset.key = key;
    decor.innerHTML = key && window.Decor ? Decor.svg(chosenEffect, Decor.geometry(style, p.w, p.h), p.id) : "";
  }
}
addEventListener("resize", () => isOpen() && layoutPhoto());

// QR y botón de descarga con el estilo elegido; el servidor lo va preparando de fondo
let prepTimer;
function updateDownload() {
  const p = visible[index];
  if (!p) return;
  const style = currentStyle();
  const effect = chosenEffect;
  const query = `estilo=${style}${effect ? `&efecto=${effect}` : ""}`;
  if (KIOSK) {
    const qr = $("v-qr");
    const target = `/foto/${p.id}?${query}`;
    // el QR se dibuja acá mismo (instantáneo, sin pedirlo al servidor); si no cargó el script, lo pide
    qr.src = window.QRSvg && cfg.baseUrl
      ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(QRSvg(cfg.baseUrl + target))
      : App.qr(target);
    qr.parentElement.animate([{ transform: "scale(0.9)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 350, easing: "ease-out" });
  }
  $("v-dl-main").href = `/descargar/${p.id}?${query}`;
  clearTimeout(prepTimer);
  // solo si el invitado se queda en la foto (no mientras pasa fotos rápido)
  if (style !== "original") {
    prepTimer = setTimeout(() => fetch(`/api/preparar/${p.id}?${query}`, { method: "POST" }).catch(() => {}), 1200);
  }
}

let loadToken = 0;
let leaving = null;
function showAt(i, dir) {
  if (!visible.length) return closeViewer();
  index = (i + visible.length) % visible.length;
  const p = visible[index];
  const fig = $("v-photo");
  const stage = $("v-stage");
  const token = ++loadToken;

  App.softBg(App.thumb(p.id)).then((url) => token === loadToken && ($("v-bg").style.backgroundImage = url));
  leaving?.cancel();
  leaving = dir
    ? fig.animate([{ opacity: 1, transform: "none" }, { opacity: 0.25, transform: `translateX(${-dir * 60}px)` }], { duration: 200, fill: "forwards" })
    : null;
  stage.classList.add("loading");

  App.loadImage(App.view(p.id)).then(
    (loaded) => {
      if (token !== loadToken) return;
      stage.classList.remove("loading");
      $("v-img").src = loaded.src; // ya está en memoria y decodificada
      layoutPhoto();
      leaving?.cancel(); // sin esto la foto quedaba transparente y corrida
      leaving = null;
      fig.animate(
        dir
          ? [{ opacity: 0, transform: `translateX(${dir * 80}px) scale(0.97)` }, { opacity: 1, transform: "none" }]
          : [{ opacity: 0, transform: "scale(0.92)" }, { opacity: 1, transform: "none" }],
        { duration: 420, easing: EASE }
      );
      marcoParty();
    },
    () => {
      if (token !== loadToken) return;
      stage.classList.remove("loading");
      leaving?.cancel();
      App.toast("No se pudo cargar la foto", 2600, "alert");
    }
  );

  updateDownload();
  $("v-meta").textContent = `Foto ${index + 1} de ${visible.length} · ${App.time(p.ts)}`;

  // las vecinas quedan listas para pasar sin esperar
  [index + 1, index - 1].forEach((j) => {
    const n = visible[(j + visible.length) % visible.length];
    if (n) App.loadImage(App.view(n.id)).catch(() => {});
  });
}

$("v-close").onclick = closeViewer;
$("v-prev").onclick = () => showAt(index - 1, -1);
$("v-next").onclick = () => showAt(index + 1, 1);

// Deslizar con el dedo
let startX = null;
const stage = $("v-stage");
stage.addEventListener("pointerdown", (e) => { if (!e.target.closest(".v-nav")) startX = e.clientX; });
stage.addEventListener("pointerup", (e) => {
  if (startX == null) return;
  const dx = e.clientX - startX;
  startX = null;
  if (Math.abs(dx) > 60) dx < 0 ? showAt(index + 1, 1) : showAt(index - 1, -1);
});
stage.addEventListener("pointercancel", () => { startX = null; });

document.addEventListener("keydown", (e) => {
  if (!isOpen()) return;
  if (e.key === "Escape") closeViewer();
  if (e.key === "ArrowRight") showAt(index + 1, 1);
  if (e.key === "ArrowLeft") showAt(index - 1, -1);
});

// ==============================
// Protector de pantalla (solo kiosco)
// ==============================
const saver = {
  el: $("saver"),
  slides: [...document.querySelectorAll(".s-slide")],
  slot: 0,
  timer: null,
  fx: null,
  swallowUntil: 0,

  show() {
    if (!cfg.kioskScreensaver || !photos.length || this.el.classList.contains("show")) return;
    this.el.classList.add("show");
    if (!LITE) this.fx ??= App.particles($("saver-fx"), { mode: "ninguno" });
    this.fx?.setMode(cfg.projEffect && cfg.projEffect !== "ninguno" ? cfg.projEffect : "destellos");
    this.next();
    this.timer = setInterval(() => this.next(), 6000);
  },

  hide() {
    if (!this.el.classList.contains("show")) return;
    this.el.classList.remove("show");
    clearInterval(this.timer);
    this.fx?.setMode("ninguno");
    this.swallowUntil = Date.now() + 500; // que el toque no abra una foto
  },

  next() {
    if (!photos.length) return this.hide();
    // más chances para las fotos recientes
    const pool = photos.slice(0, Math.max(12, Math.ceil(photos.length / 2)));
    const p = Math.random() < 0.6 ? pool[Math.floor(Math.random() * pool.length)] : photos[Math.floor(Math.random() * photos.length)];
    const src = App.view(p.id);
    const pre = new Image();
    pre.onload = () => {
      const prev = this.slides[this.slot];
      this.slot = 1 - this.slot;
      const s = this.slides[this.slot];
      App.softBg(App.thumb(p.id)).then((url) => (s.querySelector(".s-bg").style.backgroundImage = url));
      const img = s.querySelector("img");
      img.src = src;
      prev.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1500, fill: "forwards" });
      s.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1500, fill: "forwards" });
      img.animate([{ scale: 1 }, { scale: 1.08 }], { duration: 7500, easing: "ease-in-out", fill: "forwards" });
    };
    pre.src = src;
  },
};

let idleTimer;
function goIdle() {
  closeViewer();
  if (filter !== "all" || unseen) {
    filter = "all";
    refreshAll();
  }
  scrollTo({ top: 0, behavior: "smooth" });
  saver.show();
}
function resetIdle() {
  if (!KIOSK) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(goIdle, (cfg.kioskIdle || 60) * 1000);
}

if (KIOSK) {
  $("gallery-qr").src = App.qr("/fotos");

  saver.el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    saver.hide();
  });
  document.addEventListener("click", (e) => {
    if (Date.now() < saver.swallowUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Sin menú contextual, zoom con dos dedos ni arrastrar imágenes
  document.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("dragstart", (e) => e.preventDefault());
  ["gesturestart", "gesturechange"].forEach((t) => document.addEventListener(t, (e) => e.preventDefault()));
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  // ni zoom con Ctrl + rueda / teclado, ni atajos para recargar, imprimir, buscar o abrir otra ventana
  addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && /^[-+=0prfsnotwhjlu]$/i.test(e.key)) e.preventDefault();
    if (["F3", "F5", "F6", "F7", "F11", "F12", "BrowserBack", "BrowserForward"].includes(e.key)) e.preventDefault();
  });

  ["pointerdown", "scroll", "keydown"].forEach((t) => addEventListener(t, resetIdle, { passive: true }));
  resetIdle();

  const keepAwake = () => navigator.wakeLock?.request("screen").catch(() => {});
  keepAwake();
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && keepAwake());
} else {
  $("sub").querySelector("span").textContent = "Tocá una foto para verla y descargarla";
}

App.config().then(applyConfig);
load();
