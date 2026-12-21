/* ==========================================================
   Adornos de la foto que se descarga (cualquier estilo): corazones, estrellas, burbujas o papelitos
   "congelados" en plena explosión, agrupados en las esquinas para no tapar las caras.
   El mismo código dibuja la vista previa (navegador) y el archivo final (servidor), así salen iguales.
   ========================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Decor = factory();
})(typeof self !== "undefined" ? self : this, () => {
  const EFFECTS = ["corazones", "estrellas", "burbujas", "confeti", "mezcla"];
  const TYPES = {
    corazones: ["heart"],
    estrellas: ["star"],
    burbujas: ["bubble"],
    confeti: ["confetti"],
    mezcla: ["heart", "heart", "star", "star", "bubble", "confetti", "confetti"],
  };
  const HEARTS = ["#ff3b5c", "#ff6f91", "#ff9eb5", "#e8294b", "#f1d89a"];
  const STARS = ["#fff4d0", "#f1d89a", "#e3bd68"];
  const BUBBLES = [190, 230, 290, 330];
  const CONFETTI = ["#f1d89a", "#d9ae55", "#ffffff", "#7fb2ff", "#ff6f91", "#4b7cc0", "#ffd36e"];
  const MARCO = { side: 0.045, bottom: 0.19 }; // igual que el marco del servidor y la vista previa

  const mix = (hex, f) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.round(Math.min(255, Math.max(0, f > 0 ? v + (255 - v) * f : v * (1 + f))));
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  };

  // Formas a tamaño 100, centradas en 0,0
  function defs() {
    let d = "";
    HEARTS.forEach((c, i) => {
      d += `<radialGradient id="dg-h${i}" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="${mix(c, 0.45)}"/><stop offset="0.6" stop-color="${c}"/><stop offset="1" stop-color="${mix(c, -0.35)}"/></radialGradient>`;
      d += `<g id="d-h${i}"><path d="M0 36C-8 28-50 0-50-20C-50-42-22-50 0-26C22-50 50-42 50-20C50 0 8 28 0 36Z" fill="url(#dg-h${i})"/><ellipse cx="-24" cy="-22" rx="11" ry="6.5" transform="rotate(-40 -24 -22)" fill="#fff" fill-opacity="0.55"/></g>`;
    });
    const star = Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 ? 20 : 46;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
    }).join(" ");
    d += `<radialGradient id="dg-glow"><stop offset="0" stop-color="#ffe9b0" stop-opacity="0.55"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>`;
    STARS.forEach((c, i) => {
      d += `<linearGradient id="dg-s${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="0.45" stop-color="${c}"/><stop offset="1" stop-color="${mix(c, -0.3)}"/></linearGradient>`;
      d += `<g id="d-s${i}"><circle r="72" fill="url(#dg-glow)"/><polygon points="${star}" fill="url(#dg-s${i})"/></g>`;
    });
    BUBBLES.forEach((h, i) => {
      d += `<radialGradient id="dg-b${i}"><stop offset="0.55" stop-color="hsl(${h},90%,85%)" stop-opacity="0.05"/><stop offset="0.85" stop-color="hsl(${h},90%,80%)" stop-opacity="0.25"/><stop offset="1" stop-color="hsl(${h + 40},95%,88%)" stop-opacity="0.65"/></radialGradient>`;
      d += `<g id="d-b${i}"><circle r="44" fill="url(#dg-b${i})" stroke="#fff" stroke-opacity="0.8" stroke-width="2"/><ellipse cx="-18" cy="-19" rx="9" ry="5" transform="rotate(-45 -18 -19)" fill="#fff" fill-opacity="0.85"/><path d="M34 11A36 36 0 0 1 16 31" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="2.5" stroke-linecap="round"/></g>`;
    });
    return d;
  }

  function rng(seed) {
    let s = [...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 11);
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  }

  /** Tamaño de la imagen con marco para una foto de pw × ph */
  function marcoSize(pw, ph) {
    const short = Math.min(pw, ph);
    const p = short * MARCO.side;
    return { W: pw + p * 2, H: ph + p + short * MARCO.bottom, p, short };
  }

  /**
   * Dónde va la foto según el estilo (en las mismas unidades que la foto):
   *  marco: dentro del marco · elegante: toda la imagen, sin tapar la franja de la firma · original: toda la imagen
   */
  function geometry(style, pw, ph) {
    if (style === "marco") {
      const { W, H, p } = marcoSize(pw, ph);
      return { W, H, photo: { x: p, y: p, w: pw, h: ph }, bleed: false, floor: H };
    }
    const band = style === "elegante" ? ph * (pw >= ph ? 0.26 : 0.2) : 0;
    return { W: pw, H: ph, photo: { x: 0, y: 0, w: pw, h: ph }, bleed: true, floor: ph - band * 0.85 };
  }

  /**
   * SVG de los adornos. geo = geometry(estilo, ancho, alto). Devuelve "" si no hay efecto.
   * pixels: { W, H } exactos de la imagen (servidor); si no se pasa, ocupa 100% de su caja (vista previa).
   */
  function svg(effect, geo, seed, pixels = null) {
    const types = TYPES[effect];
    if (!types) return "";
    const { W, H, photo, bleed, floor } = geo;
    const short = Math.min(photo.w, photo.h);
    const r = rng(`${seed}|${effect}`);
    const u = short / 1000;
    const bottom = Math.min(photo.y + photo.h, floor);
    // esquinas y hacia dónde se abre cada racimo (en las fotos sin marco, solo hacia adentro)
    const corners = [
      [photo.x, photo.y, 0], [photo.x + photo.w, photo.y, 0.5],
      [photo.x, bottom, 1.5], [photo.x + photo.w, bottom, 1],
    ];
    const reach = short * (bleed ? 0.46 : 0.4);
    const edgePad = bleed ? short * 0.05 : photo.x;
    let items = "";
    const place = (x, y, near) => {
      if (x < -20 * u || y < -20 * u || x > W + 20 * u || y > H + 20 * u || y > floor) return;
      // no tapar el centro de la foto (las caras)
      const dx = (x - (photo.x + photo.w / 2)) / (photo.w * 0.36);
      const dy = (y - (photo.y + photo.h / 2)) / (photo.h * 0.36);
      if (dx * dx + dy * dy < 1) return;
      const type = types[Math.floor(r() * types.length)];
      const rot = (r() * 70 - 35).toFixed(1);
      const base = { heart: 100, star: 84, bubble: 108, confetti: 38 }[type];
      const s = ((base * (0.55 + r() * 0.75) * (0.6 + near * 0.7)) * u) / 100;
      const t = `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot}) scale(${s.toFixed(4)})`;
      if (type === "heart") items += `<use href="#d-h${Math.floor(r() * HEARTS.length)}" transform="${t}"/>`;
      else if (type === "star") items += `<use href="#d-s${Math.floor(r() * STARS.length)}" transform="${t}"/>`;
      else if (type === "bubble") items += `<use href="#d-b${Math.floor(r() * BUBBLES.length)}" transform="${t}"/>`;
      else {
        const flip = (0.35 + r() * 0.65).toFixed(2); // papelito girando
        items += `<rect x="-50" y="-28" width="100" height="56" rx="6" fill="${CONFETTI[Math.floor(r() * CONFETTI.length)]}" transform="${t} scale(1 ${flip})"/>`;
      }
    };
    const angle = (q) => (bleed ? (q + r() * 0.5) * Math.PI : r() * Math.PI * 2);
    // racimos en las cuatro esquinas, más densos cerca de la esquina
    for (const [cx, cy, q] of corners) {
      for (let i = 0; i < (bleed ? 20 : 26); i++) {
        const d = r() ** 1.4 * reach;
        const a = angle(q);
        place(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1 - d / reach);
      }
    }
    // algunos sueltos sobre los bordes de la foto
    for (let i = 0; i < 22; i++) {
      const side = Math.floor(r() * 4);
      const t = r();
      const off = bleed ? r() * edgePad : (r() - 0.5) * edgePad * 2;
      const x = side < 2 ? photo.x + t * photo.w : side === 2 ? photo.x + off : photo.x + photo.w - (bleed ? off : -off);
      const y = side < 2 ? (side === 0 ? photo.y + off : bottom - (bleed ? off : -off)) : photo.y + t * (bottom - photo.y);
      place(x, y, 0.2);
    }
    // destellos dorados
    for (let i = 0; i < 60; i++) {
      const [cx, cy, q] = corners[i % 4];
      const d = r() ** 1.2 * reach * 1.1;
      const a = angle(q);
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d;
      if (x < 0 || y < 0 || x > W || y > Math.min(H, floor)) continue;
      items += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${((1.5 + r() * 4.5) * u).toFixed(2)}" fill="#fff4d0" fill-opacity="${(0.5 + r() * 0.5).toFixed(2)}"/>`;
    }
    const size = pixels ? `width="${pixels.W}" height="${pixels.H}" preserveAspectRatio="none"` : `width="100%" height="100%" preserveAspectRatio="none"`;
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" ${size}><defs>${defs()}</defs>${items}</svg>`;
  }

  // Botones para elegir el efecto (kiosco y celular): valor, nombre, ícono
  const CHOICES = [
    ["", "Sin efecto", '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.5 17.5l11-11" stroke="currentColor" stroke-width="1.6"/>'],
    ["corazones", "Corazones", '<path d="M12 20.5C11 19.6 3 14.3 3 8.9 3 6.2 5.1 4 7.7 4c1.8 0 3.3 1 4.3 2.4C13 5 14.5 4 16.3 4 18.9 4 21 6.2 21 8.9c0 5.4-8 10.7-9 11.6z" fill="#ff5a78"/>'],
    ["estrellas", "Estrellas", '<path d="M12 2.8l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.6l-5.6 3.2 1.3-6.2L3 9.3l6.3-.7z" fill="#f1d89a"/>'],
    ["burbujas", "Burbujas", '<circle cx="9" cy="13" r="6" fill="none" stroke="#9fd0ff" stroke-width="1.6"/><circle cx="17" cy="7" r="3.6" fill="none" stroke="#e7b3ff" stroke-width="1.6"/><circle cx="7" cy="11" r="1.3" fill="#fff"/>'],
    ["confeti", "Papelitos", '<rect x="3" y="5" width="6" height="3.4" rx=".6" transform="rotate(-25 6 7)" fill="#f1d89a"/><rect x="13" y="3.5" width="6" height="3.4" rx=".6" transform="rotate(30 16 5)" fill="#ff6f91"/><rect x="7" y="14" width="6" height="3.4" rx=".6" transform="rotate(15 10 16)" fill="#7fb2ff"/><rect x="15" y="15" width="5" height="3" rx=".6" transform="rotate(-40 17 16)" fill="#fff"/>'],
    ["mezcla", "Mezcla", '<path d="M8.5 19C7.8 18.4 2.5 14.9 2.5 11.3c0-1.8 1.4-3.3 3.1-3.3 1.2 0 2.2.7 2.9 1.6.7-.9 1.7-1.6 2.9-1.6 1.7 0 3.1 1.5 3.1 3.3 0 3.6-5.3 7.1-6 7.7z" fill="#ff5a78"/><path d="M17 2.5l1.5 3.3 3.5.4-2.6 2.4.7 3.5-3.1-1.8-3.1 1.8.7-3.5L12 6.2l3.5-.4z" fill="#f1d89a"/>'],
  ];
  const buttons = () =>
    CHOICES.map(([k, label, icon]) =>
      `<button type="button" role="radio" data-effect="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${label}</span></button>`
    ).join("");

  return { EFFECTS, CHOICES, svg, geometry, marcoSize, buttons };
});
