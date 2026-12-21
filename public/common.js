// Utilidades compartidas por todas las pantallas
const App = {
  thumb: (id) => `/media/thumb/${id}.webp`,
  display: (id) => `/media/display/${id}.jpg`, // 2560px, para el proyector
  view: (id) => `/media/view/${id}.webp`,       // 1600px liviana, para kiosco y celulares
  // v = brandTag de la config: la URL cambia cuando cambia la firma
  framed: (id, style, v, effect) => {
    const q = new URLSearchParams();
    if (v) q.set("v", v);
    if (effect) q.set("efecto", effect);
    return `/media/framed/${style}/${id}.jpg${q.size ? `?${q}` : ""}`;
  },
  qr: (path) => `/api/qr?path=${encodeURIComponent(path)}`,

  /** Nombre del evento en una línea ("Reunión | de Fin de Año" → "Reunión de Fin de Año") */
  eventName: (name) => String(name || "").replace(/\s*\|\s*/g, " ").trim(),

  /** Título del evento con estilo: primera parte grande en cursiva, el resto en versalitas */
  brandTitle(name) {
    const s = String(name || "").trim();
    let main = s, sub = "";
    if (s.includes("|")) {
      const [a, ...b] = s.split("|");
      main = a.trim(); sub = b.join(" ").trim();
    } else if (s.includes(" ")) {
      main = s.slice(0, s.indexOf(" ")); sub = s.slice(s.indexOf(" ") + 1).trim();
    }
    const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    return `<span class="bt-main">${esc(main)}</span>${sub ? `<span class="bt-sub">${esc(sub)}</span>` : ""}`;
  },

  /** HTML de un ícono del sprite /icons.svg */
  icon: (name, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`,

  /**
   * Carga y decodifica una imagen una sola vez. Las últimas quedan en memoria,
   * así volver a una foto es instantáneo y no se le pide de nuevo al servidor.
   */
  _images: new Map(),
  loadImage(src) {
    const cache = App._images;
    let job = cache.get(src);
    if (job) {
      cache.delete(src); // pasa a ser la más reciente
    } else {
      const img = new Image();
      img.decoding = "async";
      img.src = src;
      job = img.decode().then(() => img);
      job.catch(() => cache.delete(src));
    }
    cache.set(src, job);
    if (cache.size > 30) cache.delete(cache.keys().next().value);
    return job;
  },

  /**
   * Fondo desenfocado barato: la miniatura achicada a 48px y estirada ya se ve borrosa,
   * así el navegador solo aplica un desenfoque chico (el de 40px sobre una foto grande es lo que más cuesta).
   */
  softBg(src) {
    const cache = App._soft;
    if (!cache.has(src)) {
      cache.set(src, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const k = 48 / Math.max(img.naturalWidth, img.naturalHeight);
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.naturalWidth * k));
          c.height = Math.max(1, Math.round(img.naturalHeight * k));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(`url("${c.toDataURL("image/jpeg", 0.85)}")`);
        };
        img.onerror = () => resolve(`url("${src}")`);
        img.src = src;
      }));
      if (cache.size > 80) cache.delete(cache.keys().next().value);
    }
    return cache.get(src);
  },
  _soft: new Map(),

  async photos() {
    const res = await fetch("/api/photos", { cache: "no-store" });
    if (!res.ok) throw new Error("No se pudo cargar la lista de fotos");
    return res.json();
  },

  async config() {
    const res = await fetch("/api/config", { cache: "no-store" });
    return res.json();
  },

  /**
   * Escucha fotos nuevas/borradas, configuración, control remoto y (la vista previa) el proyector.
   * Todas las pestañas de este navegador comparten UNA conexión con el servidor: por http el navegador
   * admite solo 6 a la vez y, con proyector + kiosco + subir + config abiertos, se trababa todo.
   * Una pestaña mantiene la conexión y reparte los avisos a las demás (BroadcastChannel);
   * si se cierra, otra toma su lugar.
   */
  live(handlers) {
    const { sync, onResync } = handlers;
    const TYPES = ["added", "removed", "config", "control", "sync", "espejo"];
    const deliver = (type, data) => {
      // al reconectarse se recarga todo por si se perdió algún aviso (no al abrir la página)
      if (type === "open") return performance.now() > 5000 && onResync?.();
      const fn = handlers[type];
      if (fn) fn(JSON.parse(data));
    };
    const direct = () => {
      const es = new EventSource(sync ? "/api/events?espejo" : "/api/events");
      es.addEventListener("open", () => deliver("open"));
      for (const type of TYPES) es.addEventListener(type, (e) => deliver(type, e.data));
    };
    let storage = null;
    try { storage = window.localStorage; storage.getItem("x"); } catch { storage = null; }
    if (!window.BroadcastChannel || !storage) return direct();

    // Quién tiene la conexión se anota en localStorage (funciona también por http://IP)
    const KEY = "fotos-eventos-lider";
    const STALE = 150000; // las pestañas en segundo plano pueden demorar sus timers hasta 1 minuto
    const id = Math.random().toString(36).slice(2);
    const channel = new BroadcastChannel("fotos-eventos");
    const hello = () => channel.postMessage({ kind: "hello", id, sync: Boolean(sync) });
    const readLeader = () => { try { return JSON.parse(storage.getItem(KEY)); } catch { return null; } };
    const writeLeader = () => { try { storage.setItem(KEY, JSON.stringify({ id, t: Date.now() })); } catch {} };
    const otherLeader = () => {
      const cur = readLeader();
      return cur && cur.id !== id && Date.now() - cur.t < STALE;
    };
    let leader = null; // solo en la pestaña que tiene la conexión

    function becomeLeader() {
      leader = {
        tabs: new Map(),
        es: null,
        withSync: null,
        connect() {
          const now = Date.now();
          for (const [k, t] of this.tabs) if (now - t.seen > STALE) this.tabs.delete(k);
          // "?espejo" solo si alguna pestaña es la vista previa de /config
          const withSync = Boolean(sync) || [...this.tabs.values()].some((t) => t.sync);
          if (this.es && this.withSync === withSync) return;
          this.es?.close();
          this.withSync = withSync;
          const es = (this.es = new EventSource(withSync ? "/api/events?espejo" : "/api/events"));
          const relay = (type, data) => {
            deliver(type, data);
            channel.postMessage({ kind: "event", type, data });
          };
          es.addEventListener("open", () => relay("open"));
          for (const type of TYPES) es.addEventListener(type, (e) => relay(type, e.data));
        },
      };
      channel.postMessage({ kind: "who" }); // las demás pestañas avisan si son vista previa
      leader.connect();
      App.liveLeader = true;
    }

    function tryLead() {
      if (leader || otherLeader()) return;
      writeLeader();
      // si dos pestañas lo intentan a la vez, gana la última que escribió
      setTimeout(() => { if (!leader && readLeader()?.id === id) becomeLeader(); }, 120 + Math.random() * 180);
    }

    let waitingPong = false;
    channel.onmessage = ({ data: m }) => {
      if (m.kind === "event") return deliver(m.type, m.data);
      if (m.kind === "leader-gone") return setTimeout(tryLead, Math.random() * 200);
      if (m.kind === "pong") return (waitingPong = false);
      if (m.kind === "ping") return leader && channel.postMessage({ kind: "pong" });
      if (!leader) return m.kind === "who" && hello();
      if (m.kind === "hello") leader.tabs.set(m.id, { sync: m.sync, seen: Date.now() });
      if (m.kind === "bye") leader.tabs.delete(m.id);
      leader.connect();
    };

    setInterval(() => {
      if (!leader) return tryLead();
      if (otherLeader()) { leader.es?.close(); leader = null; App.liveLeader = false; return; } // quedaron dos: esta se retira
      writeLeader();
      leader.connect();
    }, 2000);
    setInterval(() => !leader && hello(), 30000);
    // ¿sigue abierta la pestaña que tiene la conexión? (si se cerró sin avisar, otra toma su lugar)
    const checkLeader = () => {
      if (leader) return;
      waitingPong = true;
      channel.postMessage({ kind: "ping" });
      setTimeout(() => {
        if (!waitingPong || leader) return;
        try { storage.removeItem(KEY); } catch {}
        tryLead();
      }, 1500);
    };
    setInterval(checkLeader, 5000);
    checkLeader(); // al abrir: si quedó anotada una pestaña que ya no existe, no esperar
    addEventListener("pagehide", () => {
      channel.postMessage({ kind: "bye", id });
      if (leader) {
        leader.es?.close();
        leader = null;
        try { storage.removeItem(KEY); } catch {}
        channel.postMessage({ kind: "leader-gone" });
      }
    });
    addEventListener("pageshow", (e) => { if (e.persisted) { hello(); tryLead(); } });
    hello();
    tryLead();
  },

  time(ts) {
    return new Date(ts).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  },

  toast(msg, ms = 2600, icon = null) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.append(el);
    }
    el.innerHTML = (icon ? App.icon(icon) : "") + "<span></span>";
    el.querySelector("span").textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), ms);
  },

  /**
   * Efectos de partículas en un <canvas>.
   * Modos: "destellos", "bokeh", "estrellas", "nieve", "ninguno".
   * Devuelve { setMode(modo), burst() }
   */
  particles(canvas, { mode = "destellos" } = {}) {
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(2, devicePixelRatio || 1);
    let W = 0, H = 0, raf = 0, current = "ninguno";
    let dots = [];
    const confetti = [];
    const rnd = (a, b) => a + Math.random() * (b - a);

    const resize = () => {
      W = canvas.width = innerWidth * dpr;
      H = canvas.height = innerHeight * dpr;
    };
    resize();
    addEventListener("resize", resize);

    const MODES = {
      destellos: {
        count: 48,
        make: (d, anywhere) => Object.assign(d, {
          x: rnd(0, W), y: anywhere ? rnd(0, H) : H + 20 * dpr, r: rnd(0.6, 3) * dpr,
          vx: rnd(-0.08, 0.08) * dpr, vy: -rnd(0.08, 0.4) * dpr, a: rnd(0.2, 0.8), tw: rnd(0, 6.3),
        }),
        out: (d) => d.y < -20 * dpr,
        draw(d) {
          const alpha = d.a * (0.6 + 0.4 * Math.sin(d.tw));
          const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r * 4);
          g.addColorStop(0, `rgba(255, 228, 160, ${alpha})`);
          g.addColorStop(1, "rgba(255, 200, 90, 0)");
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(d.x, d.y, d.r * 4, 0, 7); ctx.fill();
        },
      },
      bokeh: {
        count: 18,
        make: (d, anywhere) => Object.assign(d, {
          x: rnd(0, W), y: anywhere ? rnd(0, H) : H + 120 * dpr, r: rnd(25, 90) * dpr,
          vx: rnd(-0.1, 0.1) * dpr, vy: -rnd(0.05, 0.22) * dpr, a: rnd(0.04, 0.13), tw: rnd(0, 6.3),
        }),
        out: (d) => d.y < -d.r,
        draw(d) {
          const alpha = d.a * (0.7 + 0.3 * Math.sin(d.tw * 0.5));
          const g = ctx.createRadialGradient(d.x, d.y, d.r * 0.2, d.x, d.y, d.r);
          g.addColorStop(0, `rgba(240, 205, 130, ${alpha})`);
          g.addColorStop(0.85, `rgba(217, 174, 85, ${alpha * 0.8})`);
          g.addColorStop(1, "rgba(217, 174, 85, 0)");
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill();
        },
      },
      estrellas: {
        count: 70,
        make: (d) => Object.assign(d, {
          x: rnd(0, W), y: rnd(0, H), r: rnd(1.5, 4.5) * dpr, vx: 0, vy: 0, a: rnd(0.3, 1), tw: rnd(0, 6.3), sp: rnd(0.01, 0.04),
        }),
        out: () => false,
        draw(d) {
          d.tw += d.sp;
          const alpha = Math.max(0, Math.sin(d.tw)) * d.a;
          if (alpha < 0.02) return;
          const r = d.r * (0.6 + 0.6 * alpha);
          ctx.fillStyle = `rgba(255, 236, 190, ${alpha})`;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y - r * 2.4);
          ctx.quadraticCurveTo(d.x, d.y, d.x + r * 2.4, d.y);
          ctx.quadraticCurveTo(d.x, d.y, d.x, d.y + r * 2.4);
          ctx.quadraticCurveTo(d.x, d.y, d.x - r * 2.4, d.y);
          ctx.quadraticCurveTo(d.x, d.y, d.x, d.y - r * 2.4);
          ctx.fill();
        },
      },
      nieve: {
        count: 90,
        make: (d, anywhere) => Object.assign(d, {
          x: rnd(0, W), y: anywhere ? rnd(0, H) : -10 * dpr, r: rnd(1, 3.5) * dpr,
          vx: rnd(-0.2, 0.2) * dpr, vy: rnd(0.3, 1.1) * dpr, a: rnd(0.35, 0.85), tw: rnd(0, 6.3),
        }),
        out: (d) => d.y > H + 10 * dpr,
        draw(d) {
          d.x += Math.sin(d.tw) * 0.3 * dpr;
          ctx.fillStyle = `rgba(255, 255, 255, ${d.a})`;
          ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill();
        },
      },
    };

    function frame() {
      ctx.clearRect(0, 0, W, H);
      const m = MODES[current];
      if (m) {
        for (const d of dots) {
          d.x += d.vx; d.y += d.vy; d.tw += 0.03;
          if (m.out(d)) m.make(d, false);
          m.draw(d);
        }
      }
      for (let i = confetti.length - 1; i >= 0; i--) {
        const c = confetti[i];
        c.vy += 0.12 * dpr; c.vx *= 0.99; c.x += c.vx; c.y += c.vy; c.rot += c.vr; c.life--;
        if (c.life <= 0 || c.y > H + 40) { confetti.splice(i, 1); continue; }
        ctx.save();
        ctx.translate(c.x, c.y); ctx.rotate(c.rot);
        ctx.globalAlpha = Math.min(1, c.life / 40);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
        ctx.restore();
      }
      raf = m || confetti.length ? requestAnimationFrame(frame) : 0;
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };

    const api = {
      setMode(next) {
        if (next === current) return;
        current = next;
        const m = MODES[next];
        dots = m ? Array.from({ length: m.count }, () => m.make({}, true)) : [];
        if (!m) ctx.clearRect(0, 0, W, H);
        kick();
      },
      /** Lluvia de papelitos dorados (para fotos nuevas) */
      burst() {
        const colors = ["#f1d89a", "#d9ae55", "#fff4d0", "#b8842e", "#ffffff"];
        for (let i = 0; i < 150; i++) {
          confetti.push({
            x: W / 2 + rnd(-0.18, 0.18) * W, y: H * 0.35,
            vx: rnd(-11, 11) * dpr, vy: rnd(-18, -4) * dpr,
            w: rnd(5, 12) * dpr, h: rnd(3, 7) * dpr, rot: rnd(0, 6), vr: rnd(-0.2, 0.2),
            color: colors[i % colors.length], life: rnd(160, 220),
          });
        }
        kick();
      },
    };
    api.setMode(mode);
    return api;
  },
};

// Guarda en el dispositivo las fotos y recursos que ya se descargaron (funciona en https o localhost;
// en http por IP el navegador no lo permite y se usa solo la caché normal)
if ("serviceWorker" in navigator) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
