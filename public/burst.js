/* ==========================================================
   Explosiones animadas del estilo Marco: corazones, estrellas, burbujas y papelitos.
   Un mismo motor para el proyector, el kiosco, el celular y el video que se descarga.
   Se mueve por tiempo (no por cuadros), así va igual de rápido en una PC lenta o en el video.
   ========================================================== */
(() => {
  const TAU = Math.PI * 2;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[(Math.random() * a.length) | 0];

  const KINDS = {
    corazones: ["heart"],
    estrellas: ["star"],
    burbujas: ["bubble"],
    confeti: ["confetti"],
    mezcla: ["heart", "heart", "heart", "star", "star", "bubble", "confetti", "confetti"],
  };
  const HEARTS = ["#ff3b5c", "#ff6f91", "#ff9eb5", "#e8294b", "#ffc2d1", "#f1d89a"];
  const STARS = ["#fff4d0", "#f1d89a", "#e3bd68", "#ffffff"];
  const BUBBLES = [190, 230, 290, 330, 45];
  const CONFETTI = ["#f1d89a", "#d9ae55", "#ffffff", "#7fb2ff", "#ff6f91", "#4b7cc0", "#ffd36e"];

  // ---------- Dibujos pre-renderizados (dibujar una imagen es mucho más barato que una forma) ----------
  const S = 128;
  const sprites = new Map();
  function sprite(key, paint) {
    let c = sprites.get(key);
    if (!c) {
      c = document.createElement("canvas");
      c.width = c.height = S;
      const g = c.getContext("2d");
      g.translate(S / 2, S / 2);
      paint(g);
      sprites.set(key, c);
    }
    return c;
  }
  const shade = (hex, f) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.round(Math.min(255, Math.max(0, f > 0 ? v + (255 - v) * f : v * (1 + f))));
    return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
  };

  function heartPath(g, s) {
    g.beginPath();
    g.moveTo(0, s * 0.36);
    g.bezierCurveTo(-s * 0.08, s * 0.28, -s * 0.5, 0, -s * 0.5, -s * 0.2);
    g.bezierCurveTo(-s * 0.5, -s * 0.42, -s * 0.22, -s * 0.5, 0, -s * 0.26);
    g.bezierCurveTo(s * 0.22, -s * 0.5, s * 0.5, -s * 0.42, s * 0.5, -s * 0.2);
    g.bezierCurveTo(s * 0.5, 0, s * 0.08, s * 0.28, 0, s * 0.36);
    g.closePath();
  }
  const heartSprite = (color) => sprite("h" + color, (g) => {
    const s = S * 0.78;
    g.shadowColor = color; g.shadowBlur = S * 0.12;
    const gr = g.createRadialGradient(-s * 0.18, -s * 0.2, s * 0.05, 0, 0, s * 0.6);
    gr.addColorStop(0, shade(color, 0.45)); gr.addColorStop(0.6, color); gr.addColorStop(1, shade(color, -0.35));
    g.fillStyle = gr; heartPath(g, s); g.fill();
    g.shadowBlur = 0;
    g.fillStyle = "rgba(255,255,255,0.55)";
    g.beginPath(); g.ellipse(-s * 0.24, -s * 0.22, s * 0.11, s * 0.065, -0.7, 0, TAU); g.fill();
  });
  function starPath(g, r, inner = 0.45, points = 5) {
    g.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const rr = i % 2 ? r * inner : r;
      const a = (i * Math.PI) / points - Math.PI / 2;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
  }
  const starSprite = (color) => sprite("s" + color, (g) => {
    const r = S * 0.36;
    g.shadowColor = "rgba(255, 214, 120, 0.9)"; g.shadowBlur = S * 0.14;
    const gr = g.createLinearGradient(0, -r, 0, r);
    gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.45, color); gr.addColorStop(1, shade(color, -0.3));
    g.fillStyle = gr; starPath(g, r); g.fill();
  });
  const bubbleSprite = (hue) => sprite("b" + hue, (g) => {
    const r = S * 0.44;
    const gr = g.createRadialGradient(0, 0, r * 0.55, 0, 0, r);
    gr.addColorStop(0, `hsla(${hue}, 90%, 85%, 0.04)`);
    gr.addColorStop(0.8, `hsla(${hue}, 90%, 80%, 0.22)`);
    gr.addColorStop(1, `hsla(${hue + 40}, 95%, 88%, 0.6)`);
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
    g.lineWidth = S * 0.018; g.strokeStyle = "rgba(255,255,255,0.75)"; g.stroke();
    g.fillStyle = "rgba(255,255,255,0.85)";
    g.beginPath(); g.ellipse(-r * 0.4, -r * 0.42, r * 0.2, r * 0.11, -0.8, 0, TAU); g.fill();
    g.lineWidth = S * 0.02; g.strokeStyle = "rgba(255,255,255,0.45)";
    g.beginPath(); g.arc(0, 0, r * 0.78, 0.2, 1.1); g.stroke();
  });
  const glowSprite = () => sprite("glow", (g) => {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, S / 2);
    gr.addColorStop(0, "rgba(255, 246, 215, 1)");
    gr.addColorStop(0.25, "rgba(255, 220, 140, 0.6)");
    gr.addColorStop(1, "rgba(255, 200, 90, 0)");
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, S / 2, 0, TAU); g.fill();
  });

  /**
   * Burst(canvas, { kind, density, manual })
   *  - auto (por defecto): el canvas toma el tamaño de su caja en pantalla y se anima solo;
   *    las coordenadas son en px de pantalla relativos al canvas.
   *  - manual: lo maneja quien lo usa (video) con update(dt) y draw(); coordenadas en px del canvas.
   */
  function Burst(canvas, { kind = "mezcla", density = 1, manual = false } = {}) {
    const ctx = canvas.getContext("2d");
    let parts = [];
    let queue = [];
    let time = 0;
    let scale = 1; // px de canvas por px de pantalla
    let raf = 0;
    let last = 0;
    let types = KINDS[kind] || KINDS.mezcla;

    function resize() {
      if (manual) return;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      scale = dpr;
    }
    const unit = () => Math.min(canvas.width, canvas.height) / 1000;

    function spawn(type, x, y, power) {
      const u = unit() * power;
      const a = rnd(0, TAU);
      const p = { type, x, y, age: 0, rot: rnd(0, TAU), vr: rnd(-3, 3), alpha: 1, wob: rnd(0, TAU) };
      if (type === "heart") {
        const v = rnd(320, 900) * u;
        Object.assign(p, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 220 * u, drag: 2.4, grav: -70 * u, size: rnd(34, 78) * u, life: rnd(2.4, 3.6), img: heartSprite(pick(HEARTS)), vr: rnd(-1.2, 1.2), rot: rnd(-0.4, 0.4) });
      } else if (type === "star") {
        const v = rnd(450, 1200) * u;
        Object.assign(p, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 150 * u, drag: 1.7, grav: 420 * u, size: rnd(22, 54) * u, life: rnd(1.8, 2.8), img: starSprite(pick(STARS)), vr: rnd(-7, 7), trail: 0 });
      } else if (type === "bubble") {
        const v = rnd(160, 520) * u;
        Object.assign(p, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120 * u, drag: 1.3, grav: -160 * u, size: rnd(30, 92) * u, life: rnd(2.2, 4.2), img: bubbleSprite(pick(BUBBLES)), vr: 0 });
      } else if (type === "confetti") {
        const v = rnd(520, 1400) * u;
        Object.assign(p, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 380 * u, drag: 1.5, grav: 780 * u, w: rnd(12, 24) * u, h: rnd(7, 13) * u, life: rnd(2.4, 3.4), color: pick(CONFETTI), vr: rnd(-9, 9), flip: rnd(0, TAU), vf: rnd(6, 14) });
      }
      parts.push(p);
    }

    /** Una explosión en (x, y). power ~1 = normal. */
    function fire(x, y, power = 1) {
      if (!manual) { resize(); x *= scale; y *= scale; }
      const u = unit() * power;
      const n = Math.round(46 * density * power);
      for (let i = 0; i < n; i++) spawn(pick(types), x, y, power);
      // onda dorada y destello en el centro
      parts.push({ type: "ring", x, y, age: 0, life: 0.7, r: 300 * u });
      parts.push({ type: "flash", x, y, age: 0, life: 0.45, size: 340 * u });
      kick();
    }

    /** Festejo sobre un rectángulo (la foto): una grande al centro y varias alrededor, escalonadas. */
    function celebrate(rect, power = 1) {
      const { x, y, w, h } = rect;
      const pts = [
        [0, x + w / 2, y + h * 0.45, 1.25],
        [0.28, x + w * 0.12, y + h * 0.18, 0.8],
        [0.42, x + w * 0.88, y + h * 0.18, 0.8],
        [0.62, x + w * 0.18, y + h * 0.85, 0.75],
        [0.78, x + w * 0.82, y + h * 0.85, 0.75],
      ];
      for (const [d, px, py, p] of pts) queue.push({ at: time + d, x: px, y: py, p: p * power });
      kick();
    }

    function update(dt) {
      dt = Math.min(dt, 0.05);
      time += dt;
      if (queue.length) {
        const due = queue.filter((q) => q.at <= time);
        queue = queue.filter((q) => q.at > time);
        for (const q of due) fire(q.x, q.y, q.p);
      }
      const extra = [];
      for (const p of parts) {
        p.age += dt;
        if (p.type === "ring" || p.type === "flash" || p.type === "glow" || p.type === "pop") continue;
        const k = Math.exp(-p.drag * dt);
        p.vx *= k; p.vy *= k;
        p.vy += p.grav * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.rot += p.vr * dt;
        p.wob += dt * 3;
        if (p.type === "heart" || p.type === "bubble") p.x += Math.sin(p.wob) * p.size * 0.6 * dt;
        if (p.type === "confetti") p.flip += p.vf * dt;
        if (p.type === "star" && (p.trail += dt) > 0.045 && density >= 0.75) {
          p.trail = 0;
          extra.push({ type: "glow", x: p.x, y: p.y, age: 0, life: 0.45, size: p.size * 0.9 });
        }
        if (p.type === "bubble" && p.age >= p.life) extra.push({ type: "pop", x: p.x, y: p.y, age: 0, life: 0.28, r: p.size * 0.5 });
      }
      parts = parts.filter((p) => p.age < p.life);
      if (extra.length) parts.push(...extra);
    }

    function draw() {
      ctx.save();
      for (const p of parts) {
        const t = p.age / p.life;
        if (p.type === "ring") {
          const e = 1 - (1 - t) ** 3;
          ctx.globalAlpha = (1 - t) * 0.8;
          ctx.strokeStyle = "#f6e2ab";
          ctx.lineWidth = p.r * 0.05 * (1 - t) + 1;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * e, 0, TAU); ctx.stroke();
          continue;
        }
        if (p.type === "pop") {
          ctx.globalAlpha = 1 - t;
          ctx.strokeStyle = "rgba(255,255,255,0.9)";
          ctx.lineWidth = p.r * 0.08;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 + t * 0.8), 0, TAU); ctx.stroke();
          continue;
        }
        if (p.type === "flash" || p.type === "glow") {
          const s = p.size * (p.type === "flash" ? 0.6 + t * 0.6 : 1 - t * 0.6);
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = (1 - t) * (p.type === "flash" ? 0.9 : 0.5);
          ctx.drawImage(glowSprite(), p.x - s / 2, p.y - s / 2, s, s);
          ctx.globalCompositeOperation = "source-over";
          continue;
        }
        // aparece con un "pop" y se desvanece al final
        const pop = t < 0.12 ? 0.3 + (t / 0.12) * 0.95 : t < 0.2 ? 1.25 - ((t - 0.12) / 0.08) * 0.25 : 1;
        ctx.globalAlpha = t > 0.7 ? Math.max(0, (1 - t) / 0.3) : 1;
        ctx.setTransform(1, 0, 0, 1, p.x, p.y);
        ctx.rotate(p.rot);
        if (p.type === "confetti") {
          ctx.scale(1, Math.cos(p.flip));
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2 * pop, -p.h / 2 * pop, p.w * pop, p.h * pop);
        } else {
          let s = p.size * pop;
          if (p.type === "heart") s *= 1 + 0.1 * Math.sin(p.age * 11); // late
          if (p.type === "star") ctx.globalAlpha *= 0.75 + 0.25 * Math.sin(p.age * 18);
          ctx.drawImage(p.img, -s / 2, -s / 2, s, s);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      ctx.restore();
    }

    function frame(now) {
      const dt = last ? (now - last) / 1000 : 0.016;
      last = now;
      resize();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      update(dt);
      draw();
      if (parts.length || queue.length) raf = requestAnimationFrame(frame);
      else { raf = 0; last = 0; ctx.clearRect(0, 0, canvas.width, canvas.height); }
    }
    function kick() {
      if (!manual && !raf) { last = 0; raf = requestAnimationFrame(frame); }
    }

    return {
      fire,
      celebrate,
      update,
      draw,
      busy: () => parts.length > 0 || queue.length > 0,
      setKind(k) { types = KINDS[k] || KINDS.mezcla; },
      setDensity(d) { density = d; },
      clear() {
        parts = []; queue = [];
        if (raf) cancelAnimationFrame(raf);
        raf = 0; last = 0;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      },
    };
  }

  /** Rectángulo de la foto dentro de un canvas que muestra la foto con marco (mismas proporciones que el servidor) */
  Burst.marcoPhotoRect = (W, H) => {
    // W = pw + 2p, H = ph + p + band; p = 0.045·corto, band = 0.19·corto
    const landscape = W >= 1.09 * (H / 1.235);
    const short = landscape ? H / 1.235 : W / 1.09;
    const p = short * 0.045;
    return { x: p, y: p, w: W - 2 * p, h: H - p - short * 0.19 };
  };

  window.Burst = Burst;
})();
