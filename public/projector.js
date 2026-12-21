// Proyector: modo "una foto", modo "collage" (bento) o alternando.
// Todo se ajusta en vivo desde /config.
const body = document.body;
const pics = [...document.querySelectorAll(".pic")];
const bgs = [...document.querySelectorAll(".bg")];
const collageEl = document.getElementById("collage");
const emptyEl = document.getElementById("empty");
const qrEl = document.getElementById("proj-qr");
const badge = document.getElementById("badge-new");
const fx = App.particles(document.getElementById("particles"), { mode: "ninguno" });

let cfg = {};
let photos = [];            // todas las fotos (más nuevas primero)
let priority = [];          // recién subidas: se muestran primero
const shownAt = new Map();  // id → última vez que se mostró
let paused = false;
let qrLocal = null;         // la tecla Q pisa la configuración hasta recargar
let modeLocal = null;       // la tecla C pisa la configuración hasta recargar
let activeMode = null;      // "foto" | "collage"
let alternarTimer = null;

// Espejo: la vista previa de /config (/proyector?espejo) repite lo que hace el proyector real
// (misma foto, transición y collage). Si no hay un proyector real abierto, se mueve sola.
const MIRROR = new URLSearchParams(location.search).has("espejo");
const SYNC_TIMEOUT = 25000;
let following = false; // true mientras copia al proyector real
let lastSync = 0;
let mirrors = 0;       // vistas previas abiertas: si no hay ninguna, no se manda nada
let lastFull = null;   // última foto o collage completo, para ponerse al día al abrir una vista previa
function report(msg) {
  if (MIRROR) return;
  if (msg.t === "foto" || msg.t === "armar") lastFull = msg;
  else if (msg.t === "cambiar" && lastFull?.t === "armar") lastFull.ids[msg.cell] = msg.id;
  if (!mirrors) return;
  fetch("/api/proyector/sync", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg), keepalive: true,
  }).catch(() => {});
}
const findPhoto = (id) => photos.find((p) => p.id === id) || (id ? { id, ts: Date.now() } : null);

const SPEED = { lenta: 1.6, normal: 1, rapida: 0.6 };
const MOTION = { ninguno: 0, suave: 1, marcado: 2.2 };
const EASE = "cubic-bezier(0.22, 0.8, 0.24, 1)";
const speed = () => SPEED[cfg.projSpeed] || 1;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const reset = (el) => el.getAnimations().forEach((a) => a.cancel());

// ==============================
// Transiciones del modo una foto
// ==============================
const TRANSITIONS = {
  fundido: {
    in: [{ opacity: 0 }, { opacity: 1 }],
    out: [{ opacity: 1 }, { opacity: 0 }],
  },
  zoom: {
    in: [{ opacity: 0, transform: "scale(0.82)" }, { opacity: 1, transform: "scale(1)" }],
    out: [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.14)" }],
  },
  deslizar: {
    in: [{ opacity: 0, transform: "translateX(18vw)" }, { opacity: 1, transform: "none" }],
    out: [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-18vw)" }],
  },
  desenfoque: {
    in: [{ opacity: 0, filter: "blur(30px)", transform: "scale(1.04)" }, { opacity: 1, filter: "blur(0)", transform: "none" }],
    out: [{ opacity: 1, filter: "blur(0)" }, { opacity: 0, filter: "blur(30px)" }],
  },
  giro: {
    in: [{ opacity: 0, transform: "translateY(10vh) rotate(-7deg) scale(0.75)" }, { opacity: 1, transform: "none" }],
    out: [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-6vh) rotate(6deg) scale(0.85)" }],
  },
  cortina: {
    in: [{ opacity: 1, clipPath: "inset(0 100% 0 0)" }, { opacity: 1, clipPath: "inset(0 0% 0 0)" }],
    out: [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
    outSlow: true,
  },
  iris: {
    in: [{ opacity: 1, clipPath: "circle(0% at 50% 50%)" }, { opacity: 1, clipPath: "circle(75% at 50% 50%)" }],
    out: [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
    outSlow: true,
  },
  voltear: {
    in: [{ opacity: 0, transform: "perspective(1800px) rotateY(-90deg)" }, { opacity: 1, transform: "perspective(1800px) rotateY(0)" }],
    out: [{ opacity: 1, transform: "perspective(1800px) rotateY(0)" }, { opacity: 0, transform: "perspective(1800px) rotateY(90deg)" }],
    sequential: true,
  },
  elevar: {
    in: [{ opacity: 0, transform: "translateY(16vh) scale(0.96)" }, { opacity: 1, transform: "none" }],
    out: [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-10vh) scale(0.98)" }],
  },
};

function pickTransition() {
  if (cfg.projTransition !== "aleatoria" && TRANSITIONS[cfg.projTransition]) return cfg.projTransition;
  return pick(Object.keys(TRANSITIONS));
}

/** Acercamiento lento sobre una imagen ("Ken Burns") */
function kenBurns(img, seconds, kb = null) {
  reset(img);
  const k = MOTION[cfg.projMotion] ?? 1;
  kb ||= { zoomIn: Math.random() > 0.3, dx: rnd(-1.5, 1.5), dy: rnd(-1.5, 1.5) };
  if (!k) return kb;
  const z = 1 + 0.06 * k;
  const { zoomIn } = kb;
  const dx = kb.dx * k;
  const dy = kb.dy * k;
  img.animate(
    [
      { transform: `scale(${zoomIn ? 1 : z}) translate(0, 0)` },
      { transform: `scale(${zoomIn ? z : 1}) translate(${dx}%, ${dy}%)` },
    ],
    { duration: seconds * 1000, easing: "ease-in-out", fill: "forwards" }
  );
  return kb;
}

// ==============================
// Elegir la siguiente foto
// ==============================
function nextPhoto(exclude = new Set()) {
  while (priority.length) {
    const p = priority.shift();
    if (photos.includes(p) && !exclude.has(p.id)) return { photo: p, isNew: true };
  }
  const pool = photos.filter((p) => !exclude.has(p.id));
  if (!pool.length) return { photo: null };
  if (cfg.projOrder === "recientes") {
    // la menos vista, empezando por las más nuevas
    pool.sort((a, b) => (shownAt.get(a.id) || 0) - (shownAt.get(b.id) || 0) || b.ts - a.ts);
    return { photo: pool[0], isNew: false };
  }
  // aleatorio entre las que hace más tiempo que no se ven
  pool.sort((a, b) => (shownAt.get(a.id) || 0) - (shownAt.get(b.id) || 0));
  return { photo: pick(pool.slice(0, Math.max(1, Math.ceil(pool.length / 3)))), isNew: false };
}

function preload(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(img));
    img.src = src;
  });
}

let bgSlot = 0;
async function setBackground(src) {
  const url = await App.softBg(src);
  const prev = bgSlot;
  bgSlot = 1 - bgSlot;
  bgs[bgSlot].style.backgroundImage = url;
  reset(bgs[bgSlot]);
  reset(bgs[prev]);
  bgs[prev].animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1800, fill: "forwards" });
  bgs[bgSlot].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1800, fill: "forwards" });
}

function celebrate() {
  if (cfg.projNewPhoto === "confeti") fx.burst();
  if (cfg.projNewPhoto === "brillo") {
    document.getElementById("flash").animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }], { duration: 1600, easing: "ease-out" });
  }
}

// ==============================
// Modo una foto
// ==============================
const single = {
  slot: 0,
  current: null,
  history: [],
  timer: null,
  busy: false,

  pending: null,

  async show(photo, isNew = false, plan = null) {
    if (!photo || this.busy) return;
    this.busy = true;
    // la vista previa de /config es chiquita: alcanza la versión mediana
    const src = MIRROR ? App.view(photo.id) : App.display(photo.id);
    await preload(src);
    if (activeMode !== "foto") { this.busy = false; return; }

    const prev = this.slot;
    this.slot = 1 - this.slot;
    const pic = pics[this.slot];
    const img = pic.querySelector("img");
    img.src = src;
    pic.querySelector("figcaption").textContent = `${App.eventName(cfg.eventName)} · ${App.time(photo.ts)}`;
    setBackground(App.thumb(photo.id)); // el fondo va desenfocado: alcanza la miniatura

    const trans = plan && TRANSITIONS[plan.trans] ? plan.trans : pickTransition();
    const t = TRANSITIONS[trans];
    const D = 1500 * speed();
    reset(pic);
    if (this.current) {
      reset(pics[prev]);
      pics[prev].animate(t.out, {
        duration: t.sequential ? D / 2 : t.outSlow ? D : D * 0.75,
        easing: t.sequential ? "ease-in" : EASE, fill: "forwards",
      });
    }
    pic.animate(t.in, {
      duration: t.sequential ? D / 2 : D,
      delay: t.sequential && this.current ? D / 2 : 0,
      easing: t.sequential ? "ease-out" : EASE, fill: "both",
    });
    const kb = kenBurns(img, cfg.projSeconds + 2.5, plan?.kb);
    report({ t: "foto", id: photo.id, isNew, trans, kb });

    badge.classList.toggle("show", isNew);
    if (isNew) celebrate();

    if (this.current && this.current !== photo) this.history.push(this.current);
    if (this.history.length > 50) this.history.shift();
    this.current = photo;
    shownAt.set(photo.id, Date.now());
    setTimeout(() => {
      this.busy = false;
      // en el espejo, si llegó otra foto mientras tanto, se muestra ahora
      if (this.pending) { const m = this.pending; this.pending = null; followSync(m); }
    }, 600);
  },

  advance() {
    if (!photos.length || this.busy) return;
    const { photo, isNew } = nextPhoto(new Set(this.current ? [this.current.id] : []));
    this.show(photo || this.current, isNew);
  },

  back() {
    if (!this.history.length || this.busy) return;
    const prev = this.history.pop();
    const cur = this.current;
    this.current = null;
    this.show(prev);
    if (cur) shownAt.delete(cur.id);
  },

  schedule() {
    clearInterval(this.timer);
    if (!paused && activeMode === "foto" && !following) this.timer = setInterval(() => this.advance(), (cfg.projSeconds || 7) * 1000);
  },

  start() {
    this.current = null;
    pics.forEach((p) => { reset(p); p.style.opacity = 0; });
    this.advance();
    this.schedule();
  },

  stop() {
    clearInterval(this.timer);
    badge.classList.remove("show");
  },

  removed(id) {
    this.history = this.history.filter((p) => p.id !== id);
    if (this.current?.id === id) {
      this.current = null;
      this.advance();
    }
  },
};

// ==============================
// Modo collage (bento)
// Diseños en una grilla: [columna, fila, ancho, alto] y la celda para el título.
// ==============================
const LAYOUTS = {
  landscape: {
    cols: 4, rows: 3,
    list: [
      { cells: [[1, 1, 2, 2], [3, 1, 1, 1], [4, 1, 1, 2], [3, 2, 1, 1], [1, 3, 1, 1], [2, 3, 2, 1], [4, 3, 1, 1]] },
      { cells: [[1, 1, 1, 2], [2, 1, 2, 1], [4, 1, 1, 1], [2, 2, 1, 1], [3, 2, 2, 2], [1, 3, 2, 1]] },
      { cells: [[1, 1, 1, 1], [2, 1, 2, 2], [4, 1, 1, 1], [1, 2, 1, 2], [4, 2, 1, 2], [2, 3, 1, 1], [3, 3, 1, 1]] },
      { cells: [[1, 1, 2, 1], [3, 1, 2, 2], [1, 2, 1, 1], [2, 2, 1, 2], [1, 3, 1, 1], [3, 3, 1, 1], [4, 3, 1, 1]] },
      { cells: [[1, 1, 1, 1], [2, 1, 1, 1], [3, 1, 2, 1], [1, 2, 2, 2], [3, 2, 1, 1], [4, 2, 1, 2], [3, 3, 1, 1]] },
      { cells: [[1, 1, 1, 1], [2, 1, 1, 1], [3, 1, 1, 1], [4, 1, 1, 1], [1, 2, 2, 2], [3, 2, 2, 2]] },
    ],
  },
  portrait: {
    cols: 3, rows: 5,
    list: [
      { cells: [[1, 1, 2, 2], [3, 1, 1, 1], [3, 2, 1, 2], [1, 3, 1, 1], [2, 3, 1, 1], [1, 4, 2, 2], [3, 4, 1, 1], [3, 5, 1, 1]] },
      { cells: [[1, 1, 3, 2], [1, 3, 1, 1], [2, 3, 2, 2], [1, 4, 1, 2], [2, 5, 1, 1], [3, 5, 1, 1]] },
      { cells: [[1, 1, 1, 1], [2, 1, 2, 1], [1, 2, 1, 2], [2, 2, 2, 2], [1, 4, 2, 2], [3, 4, 1, 1], [3, 5, 1, 1]] },
    ],
  },
};

const SWAPS = {
  fundido: () => ({ in: [{ opacity: 0 }, { opacity: 1 }] }),
  zoom: () => ({ in: [{ opacity: 0, transform: "scale(1.3)" }, { opacity: 1, transform: "scale(1)" }] }),
  deslizar: (v = 0) => {
    const [x, y] = [[100, 0], [-100, 0], [0, 100], [0, -100]][v % 4];
    return {
      in: [{ transform: `translate(${x}%, ${y}%)` }, { transform: "none" }],
      out: [{ transform: "none" }, { transform: `translate(${-x}%, ${-y}%)` }],
    };
  },
  cortina: (v = 0) => {
    const from = ["inset(0 100% 0 0)", "inset(0 0 0 100%)", "inset(100% 0 0 0)", "inset(0 0 100% 0)"][v % 4];
    return { in: [{ clipPath: from }, { clipPath: "inset(0 0 0 0)" }] };
  },
  voltear: () => ({
    sequential: true,
    in: [{ transform: "rotateY(-90deg)" }, { transform: "rotateY(0)" }],
    out: [{ transform: "rotateY(0)" }, { transform: "rotateY(90deg)" }],
  }),
};

const collage = {
  cells: [],         // { el, photo, area }
  layoutIndex: -1,
  swapTimer: null,
  layoutTimer: null,
  lastSwapped: [],
  building: false,

  orientation: () => (innerHeight > innerWidth ? "portrait" : "landscape"),

  onScreen() {
    return new Set(this.cells.filter((c) => c.photo).map((c) => c.photo.id));
  },

  // celdas chicas (o la vista previa): miniatura de 640px; las grandes, la versión mediana
  src(photo, cell) {
    return MIRROR || cell?.small ? App.thumb(photo.id) : App.view(photo.id);
  },

  face(photo, cell, loaded = null) {
    const face = document.createElement("div");
    face.className = "face";
    const img = loaded || new Image(); // si ya se precargó, se usa esa misma imagen (sin pedirla otra vez)
    img.alt = "";
    img.decoding = "async";
    if (!loaded) img.src = this.src(photo, cell);
    face.append(img);
    return face;
  },


  pendingPlan: null,

  async build(plan = null) {
    if (this.building) { if (plan) this.pendingPlan = plan; return; }
    this.building = true;
    const orient = plan?.orient || this.orientation();
    const { cols, rows, list } = LAYOUTS[orient];
    let idx;
    if (plan && list[plan.layout]) idx = plan.layout;
    else do idx = Math.floor(Math.random() * list.length); while (list.length > 1 && idx === this.layoutIndex);
    this.layoutIndex = idx;
    const layout = list[idx];

    // salida escalonada de las celdas actuales
    const old = [...collageEl.children];
    if (old.length) {
      await Promise.all(old.map((el, i) => el.animate(
        [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.92)" }],
        { duration: 500 * speed(), delay: i * 60, easing: "ease-in", fill: "forwards" }
      ).finished.catch(() => {})));
    }
    if (activeMode !== "collage") { this.building = false; return; }
    if (this.pendingPlan) { plan = this.pendingPlan; this.pendingPlan = null; return this.rebuild(plan); }

    collageEl.style.setProperty("--cols", cols);
    collageEl.style.setProperty("--rows", rows);
    collageEl.replaceChildren();
    this.cells = [];

    const used = new Set();
    // la celda más grande primero, para darle la foto destacada
    const order = layout.cells
      .map((a, i) => ({ a, i, size: a[2] * a[3] }))
      .sort((x, y) => y.size - x.size);
    const slots = [];
    for (const { a, i } of order) {
      const el = document.createElement("div");
      el.className = "cell";
      el.style.gridArea = `${a[1]} / ${a[0]} / span ${a[3]} / span ${a[2]}`;
      const dpr = devicePixelRatio || 1;
      const small = (innerWidth / cols) * a[2] * dpr <= 720 && (innerHeight / rows) * a[3] * dpr <= 720;
      const cell = { el, area: a[2] * a[3], photo: null, small };
      slots[i] = cell;
    }
    for (const { i } of order) {
      const cell = slots[i];
      const photo = plan ? findPhoto(plan.ids[i]) : nextPhoto(used).photo;
      if (!photo) continue;
      used.add(photo.id);
      cell.photo = photo;
      shownAt.set(photo.id, Date.now());
      const face = this.face(photo, cell);
      cell.el.append(face);
      kenBurns(face.querySelector("img"), 30);
    }
    slots.forEach((c) => { collageEl.append(c.el); this.cells.push(c); });
    report({ t: "armar", orient, layout: idx, ids: this.cells.map((c) => c.photo?.id || null) });

    const biggest = this.cells.filter((c) => c.photo).sort((a, b) => b.area - a.area)[0];
    if (biggest) setBackground(App.thumb(biggest.photo.id));

    // entrada escalonada
    await Promise.all(this.cells.map((c) => preloadCell(c)));
    this.cells.forEach((c, i) => c.el.animate(
      [{ opacity: 0, transform: "scale(0.9) translateY(3vh)" }, { opacity: 1, transform: "none" }],
      { duration: 800 * speed(), delay: i * 90 * speed(), easing: EASE, fill: "backwards" }
    ));
    this.building = false;
    if (this.pendingPlan) { const p = this.pendingPlan; this.pendingPlan = null; this.build(p); }
  },

  rebuild(plan) {
    this.building = false;
    return this.build(plan);
  },

  async swap(forcePhoto = null, isNew = false, plan = null) {
    if (this.building) return;
    const candidates = this.cells.filter((c) => c.photo);
    let cell, photo;
    if (plan) {
      // espejo: la celda y la foto que eligió el proyector real
      cell = this.cells[plan.cell];
      photo = findPhoto(plan.id);
      isNew = plan.isNew;
      if (!cell || !photo) return;
    } else {
      if (!candidates.length) return;
      if (isNew) {
        cell = [...candidates].sort((a, b) => b.area - a.area)[0];
      } else {
        const fresh = candidates.filter((c) => !this.lastSwapped.includes(c));
        cell = pick(fresh.length ? fresh : candidates);
      }
      const next = forcePhoto ? { photo: forcePhoto, isNew } : nextPhoto(this.onScreen());
      photo = next.photo;
      if (!photo) return;
      isNew = isNew || next.isNew;
      if (isNew && !forcePhoto) cell = [...candidates].sort((a, b) => b.area - a.area)[0];
    }

    this.lastSwapped = [cell, ...this.lastSwapped].slice(0, Math.min(3, candidates.length - 1));
    const loaded = await preload(this.src(photo, cell));
    if (activeMode !== "collage" || !cell.el.isConnected) return;

    const oldFace = cell.el.querySelector(".face");
    const face = this.face(photo, cell, loaded);
    const name = plan && SWAPS[plan.anim] ? plan.anim
      : cfg.projCollageAnim === "aleatoria" ? pick(Object.keys(SWAPS)) : cfg.projCollageAnim;
    const v = plan ? plan.v : Math.floor(Math.random() * 4); // dirección de "deslizar" y "cortina"
    const anim = (SWAPS[name] || SWAPS.fundido)(v);
    const D = 1100 * speed();
    report({ t: "cambiar", cell: this.cells.indexOf(cell), id: photo.id, isNew, anim: name, v });

    cell.el.querySelector(".tag")?.remove();
    cell.el.classList.remove("fresh");
    cell.el.append(face);
    if (anim.out && oldFace) oldFace.animate(anim.out, { duration: anim.sequential ? D / 2 : D, easing: anim.sequential ? "ease-in" : EASE, fill: "forwards" });
    const a = face.animate(anim.in, {
      duration: anim.sequential ? D / 2 : D, delay: anim.sequential ? D / 2 : 0,
      easing: anim.sequential ? "ease-out" : EASE, fill: "backwards",
    });
    kenBurns(face.querySelector("img"), 30);
    a.finished.then(() => oldFace?.remove()).catch(() => {});

    cell.photo = photo;
    shownAt.set(photo.id, Date.now());

    if (isNew) {
      cell.el.classList.add("fresh");
      const tag = document.createElement("div");
      tag.className = "tag";
      tag.innerHTML = `${App.icon("sparkle")}<span>Nueva foto</span>`;
      cell.el.append(tag);
      setTimeout(() => { tag.remove(); cell.el.classList.remove("fresh"); }, 9000);
      setBackground(App.thumb(photo.id));
      celebrate();
    }
  },

  schedule() {
    clearInterval(this.swapTimer);
    clearInterval(this.layoutTimer);
    if (paused || activeMode !== "collage" || following) return;
    this.swapTimer = setInterval(() => this.swap(), (cfg.projCollageSwap || 4) * 1000);
    this.layoutTimer = setInterval(() => this.build(), (cfg.projCollageLayout || 60) * 1000);
  },

  start() {
    this.layoutIndex = -1;
    this.build();
    this.schedule();
  },

  stop() {
    clearInterval(this.swapTimer);
    clearInterval(this.layoutTimer);
    collageEl.replaceChildren();
    this.cells = [];
  },

  removed(id) {
    const cell = this.cells.find((c) => c.photo?.id === id);
    if (cell) this.swap();
  },
};

function preloadCell(cell) {
  const img = cell.el.querySelector("img");
  if (!img || img.complete) return Promise.resolve();
  return new Promise((r) => { img.onload = img.onerror = r; });
}

// ==============================
// Cambio de modo
// ==============================
function wantedMode() {
  const m = modeLocal || cfg.projMode;
  if (photos.length < 4) return "foto"; // el collage necesita varias fotos
  if (m === "alternar") return activeMode || "collage";
  return m;
}

function setMode(mode) {
  if (!photos.length) {
    single.stop(); collage.stop();
    activeMode = null;
    return;
  }
  if (mode === activeMode) return;
  activeMode = mode;
  body.classList.toggle("mode-collage", mode === "collage");
  body.classList.toggle("mode-foto", mode === "foto");
  if (mode === "collage") { single.stop(); collage.start(); }
  else { collage.stop(); single.start(); }
  toggleQr(qrLocal ?? cfg.projShowQr);
  scheduleAlternar();
}

function scheduleAlternar() {
  clearTimeout(alternarTimer);
  if (following) return;
  if ((modeLocal || cfg.projMode) !== "alternar" || photos.length < 4) return;
  const secs = activeMode === "collage" ? cfg.projCollageLayout : cfg.projSeconds * 5;
  alternarTimer = setTimeout(() => {
    if (!paused) setMode(activeMode === "collage" ? "foto" : "collage");
    else scheduleAlternar();
  }, secs * 1000);
}

function refreshMode() {
  if (following) return; // el espejo cambia de modo cuando lo hace el proyector real
  const m = wantedMode();
  if (m !== activeMode) setMode(m);
}

// ==============================
// Configuración
// ==============================
function applyConfig(c) {
  const prev = cfg;
  cfg = c;
  const cls = (prefix, value, values) => {
    values.forEach((v) => body.classList.remove(`${prefix}-${v}`));
    body.classList.add(`${prefix}-${value}`);
  };
  cls("style", c.projStyle, ["elegante", "marco", "simple"]);
  // el marco ya tiene su propio borde
  cls("border", c.projStyle === "marco" ? "ninguno" : c.projPhotoBorder, ["dorado", "fino", "polaroid", "ninguno"]);
  cls("bg", c.projBackground, ["desenfocado", "oscuro", "dorado"]);
  body.classList.toggle("no-decor", !c.projDecor);
  body.classList.toggle("no-brand", !c.projBrand);
  body.style.setProperty("--size", c.projPhotoSize);
  collageEl.style.setProperty("--gap", `${c.projCollageGap / 10}vmin`);
  fx.setMode(c.projEffect);
  toggleQr(qrLocal ?? c.projShowQr);

  const msg = (c.projMessage || "").trim();
  body.classList.toggle("has-message", c.projMessageOn && Boolean(msg));
  document.querySelector("#message span").textContent = msg;
  document.querySelectorAll("#b-title, .marco-band .brand-title").forEach((el) => (el.innerHTML = App.brandTitle(c.eventName)));

  if (prev.projSeconds !== c.projSeconds) single.schedule();
  if (prev.projCollageSwap !== c.projCollageSwap || prev.projCollageLayout !== c.projCollageLayout) collage.schedule();
  if (prev.projMode !== c.projMode) { modeLocal = null; refreshMode(); scheduleAlternar(); }
}

function toggleQr(on) {
  qrEl.classList.toggle("hidden", !on);
  if (on && !qrEl.querySelector("img").src) qrEl.querySelector("img").src = App.qr("/fotos");
}

// ==============================
// Datos
// ==============================
function updateEmpty() {
  emptyEl.classList.toggle("hidden", photos.length > 0);
}

async function load(start = true) {
  try {
    const list = await App.photos();
    const byId = new Map(photos.map((p) => [p.id, p]));
    photos = list.map((p) => byId.get(p.id) || p);
    updateEmpty();
    if (start) refreshMode();
  } catch (e) {
    console.warn(e);
  }
}

function setPaused(value) {
  paused = value;
  App.toast(paused ? "Pausado" : "Reproduciendo", 1500, paused ? "pause" : "play");
  single.schedule();
  collage.schedule();
  scheduleAlternar();
}

App.live({
  added(p) {
    if (photos.some((x) => x.id === p.id)) return;
    photos.unshift(p);
    updateEmpty();
    if (following) return; // el proyector real decide dónde mostrarla
    if (!activeMode || (activeMode === "foto" && wantedMode() === "collage")) {
      refreshMode();
      if (activeMode === "foto") priority.push(p);
      return;
    }
    if (activeMode === "collage") collage.swap(p, true);
    else priority.push(p);
  },
  removed({ id }) {
    photos = photos.filter((p) => p.id !== id);
    priority = priority.filter((p) => p.id !== id);
    shownAt.delete(id);
    updateEmpty();
    if (following) return;
    if (photos.length < 4 && activeMode === "collage") return refreshMode();
    if (!photos.length) return setMode(null);
    if (activeMode === "foto") single.removed(id);
    else collage.removed(id);
  },
  config: applyConfig,
  control({ action }) {
    if (following) return; // lo hace el proyector real y el espejo lo copia
    if (action === "next") activeMode === "collage" ? collage.swap() : (single.advance(), single.schedule());
    if (action === "prev" && activeMode === "foto") { single.back(); single.schedule(); }
    if (action === "pause") setPaused(true);
    if (action === "play") setPaused(false);
    if (action === "collage" || action === "foto") { modeLocal = action; refreshMode(); }
  },
  onResync: () => { App.config().then(applyConfig); MIRROR ? resyncFromLeader() : load(); },
  sync: MIRROR ? followSync : undefined,
  espejo: MIRROR ? undefined : ({ n }) => {
    const opened = !mirrors && n > 0;
    mirrors = n;
    if (opened && lastFull) report(lastFull); // la vista previa recién abierta arranca igual
  },
});

// ==============================
// Espejo (vista previa de /config)
// ==============================
function followMode(mode) {
  if (activeMode === mode) return;
  activeMode = mode;
  body.classList.toggle("mode-collage", mode === "collage");
  body.classList.toggle("mode-foto", mode === "foto");
  if (mode === "collage") single.stop();
  else {
    collage.stop();
    single.current = null;
    pics.forEach((p) => { reset(p); p.style.opacity = 0; });
  }
  toggleQr(qrLocal ?? cfg.projShowQr);
}

function startFollowing() {
  if (following) return;
  following = true;
  clearInterval(single.timer);
  clearInterval(collage.swapTimer);
  clearInterval(collage.layoutTimer);
  clearTimeout(alternarTimer);
}

function stopFollowing() {
  following = false;
  activeMode = null; // sigue por su cuenta desde cero
  refreshMode();
}

function followSync(m) {
  lastSync = Date.now();
  if (!following) {
    startFollowing();
    // a mitad de un collage hace falta el estado completo
    if (m.t !== "foto" && m.t !== "armar") return resyncFromLeader();
  }
  if (m.t === "foto") {
    followMode("foto");
    if (single.busy) single.pending = m;
    else single.show(findPhoto(m.id), m.isNew, m);
  } else if (m.t === "armar") {
    followMode("collage");
    collage.build(m);
  } else if (m.t === "cambiar" && activeMode === "collage") {
    collage.swap(null, false, m);
  }
}

async function resyncFromLeader() {
  const s = await fetch("/api/proyector/estado", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
  if (!s || s.ago == null || s.ago > SYNC_TIMEOUT) {
    if (following) stopFollowing();
    return false;
  }
  startFollowing();
  lastSync = Date.now() - s.ago;
  if (s.mode === "foto" && s.foto) {
    followMode("foto");
    single.show(findPhoto(s.foto.id), false, s.foto);
  } else if (s.mode === "collage" && s.collage) {
    followMode("collage");
    collage.build(s.collage);
  }
  return true;
}

if (MIRROR) {
  // si el proyector real se cierra, la vista previa sigue sola
  setInterval(() => { if (following && Date.now() - lastSync > SYNC_TIMEOUT) stopFollowing(); }, 3000);
} else {
  // latido: avisa que el proyector real sigue abierto (aunque esté en pausa)
  setInterval(() => report({ t: "latido", paused }), 10000);
}

setInterval(load, 300000); // por las dudas; los cambios llegan en vivo y al reconectar se recarga todo

// ==============================
// Pantalla, teclado y mouse
// ==============================
function fitScreen() {
  const portrait = innerHeight > innerWidth;
  const changed = body.classList.contains("portrait-screen") !== portrait;
  body.classList.toggle("portrait-screen", portrait);
  if (changed && activeMode === "collage" && !following) collage.build();
}
addEventListener("resize", fitScreen);
fitScreen();

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

document.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === "f") toggleFullscreen();
  else if (k === "q") {
    qrLocal = !(qrLocal ?? cfg.projShowQr);
    toggleQr(qrLocal);
    if (activeMode === "collage") collage.build();
  } else if (k === "c") {
    modeLocal = activeMode === "collage" ? "foto" : "collage";
    if (photos.length < 4) App.toast("El collage necesita al menos 4 fotos", 2000);
    refreshMode();
  } else if (e.key === "ArrowRight") {
    activeMode === "collage" ? collage.swap() : (single.advance(), single.schedule());
  } else if (e.key === "ArrowLeft" && activeMode === "foto") {
    single.back();
    single.schedule();
  } else if (e.key === " ") {
    setPaused(!paused);
  }
});
document.addEventListener("dblclick", toggleFullscreen);

let cursorTimer;
document.addEventListener("mousemove", () => {
  body.classList.add("show-cursor");
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => body.classList.remove("show-cursor"), 2000);
});

setTimeout(() => document.getElementById("proj-hint").classList.add("fade"), 6000);

async function keepAwake() {
  try { await navigator.wakeLock?.request("screen"); } catch {}
}
keepAwake();
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && keepAwake());

App.config().then(async (c) => {
  applyConfig(c);
  if (!MIRROR) return load();
  await load(false);
  if (!following && !(await resyncFromLeader())) refreshMode();
});
