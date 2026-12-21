"use strict";

const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const QRCode = require("qrcode");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const Decor = require("./public/decor.js"); // adornos del marco: el mismo código que la vista previa

// ==============================
// Variables de entorno (opcionales)
// ==============================
const PORT = Number(process.env.PORT) || 4000;
const ADMIN_PIN = (process.env.ADMIN_PIN || "").trim(); // protege subir, borrar y configurar
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, ""); // forzar URL de los QR

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const UPLOADS_DIR = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(ROOT, "uploads");
const CONFIG_FILE = path.join(UPLOADS_DIR, "config.json");
const VARIANTS_FILE = path.join(UPLOADS_DIR, ".variants");
const VARIANTS_VERSION = "6"; // subir este número regenera miniaturas y versiones de pantalla

const DIRS = {
  tmp: path.join(UPLOADS_DIR, "tmp"),
  original: path.join(UPLOADS_DIR, "original"),
  display: path.join(UPLOADS_DIR, "display"),
  view: path.join(UPLOADS_DIR, "view"),
  thumb: path.join(UPLOADS_DIR, "thumb"),
  framed: path.join(UPLOADS_DIR, "framed"),
};
for (const dir of Object.values(DIRS)) fs.mkdirSync(dir, { recursive: true });

const IMG = (f) => path.join(PUBLIC_DIR, "img", f);
const FONT = (f) => path.join(ROOT, "assets", "fonts", f);
const BRAND_REV = "4"; // cambiar si cambia el diseño de la firma o del marco de las descargas
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|avif|gif|tiff?)$/i;
const ID_RE = /^[a-z0-9]+-[a-z0-9]+$/;

// Pensado para un servidor chico (1 GB de RAM, 2 núcleos): una imagen a la vez usando los
// dos núcleos, poca caché en memoria y sin dejar archivos abiertos (en Windows quedan bloqueados)
sharp.concurrency(2);
sharp.cache({ memory: 48, files: 0, items: 40 });

// ==============================
// Configuración editable desde /config
// ==============================
const SCHEMA = {
  eventName: { type: "string", def: process.env.EVENT_NAME || "Reunión de Fin de Año", max: 60 },
  // Proyector: modo y estilo
  projMode: { type: "enum", def: "foto", values: ["foto", "collage", "alternar"] },
  projStyle: { type: "enum", def: "elegante", values: ["elegante", "marco", "simple"] },
  projPhotoSize: { type: "number", def: 90, min: 60, max: 100 },
  projPhotoBorder: { type: "enum", def: "dorado", values: ["dorado", "fino", "polaroid", "ninguno"] },
  projBackground: { type: "enum", def: "desenfocado", values: ["desenfocado", "oscuro", "dorado"] },
  projSeconds: { type: "number", def: 7, min: 3, max: 30 },
  projOrder: { type: "enum", def: "aleatorio", values: ["aleatorio", "recientes"] },
  // Animaciones
  projTransition: {
    type: "enum", def: "aleatoria",
    values: ["aleatoria", "fundido", "zoom", "deslizar", "desenfoque", "giro", "cortina", "iris", "voltear", "elevar"],
  },
  projSpeed: { type: "enum", def: "normal", values: ["lenta", "normal", "rapida"] },
  projMotion: { type: "enum", def: "suave", values: ["ninguno", "suave", "marcado"] },
  projEffect: { type: "enum", def: "destellos", values: ["ninguno", "destellos", "bokeh", "estrellas", "nieve"] },
  projNewPhoto: { type: "enum", def: "confeti", values: ["confeti", "brillo", "ninguno"] },
  // Collage
  projCollageSwap: { type: "number", def: 4, min: 2, max: 20 },
  projCollageAnim: { type: "enum", def: "aleatoria", values: ["aleatoria", "fundido", "voltear", "deslizar", "zoom", "cortina"] },
  projCollageLayout: { type: "number", def: 60, min: 15, max: 300 },
  projCollageGap: { type: "number", def: 8, min: 0, max: 24 },
  // Superposiciones
  projDecor: { type: "bool", def: true },
  projBrand: { type: "bool", def: true },
  projShowQr: { type: "bool", def: false },
  projMessageOn: { type: "bool", def: false },
  projMessage: { type: "string", def: "", max: 140, allowEmpty: true },
  // Kiosco y descargas
  kioskIdle: { type: "number", def: 60, min: 15, max: 600 },
  kioskScreensaver: { type: "bool", def: true },
  downloadStyle: { type: "enum", def: "elegante", values: ["elegante", "marco", "original"] },
};

function sanitize(input, base) {
  const out = { ...base };
  for (const [key, rule] of Object.entries(SCHEMA)) {
    if (!(key in input)) continue;
    const v = input[key];
    if (rule.type === "string" && typeof v === "string") {
      out[key] = v.trim().slice(0, rule.max) || (rule.allowEmpty ? "" : rule.def);
    }
    if (rule.type === "enum" && rule.values.includes(v)) out[key] = v;
    if (rule.type === "bool" && typeof v === "boolean") out[key] = v;
    if (rule.type === "number" && Number.isFinite(Number(v))) {
      out[key] = Math.min(rule.max, Math.max(rule.min, Math.round(Number(v))));
    }
  }
  return out;
}

const DEFAULTS = Object.fromEntries(Object.entries(SCHEMA).map(([k, r]) => [k, r.def]));
let config = { ...DEFAULTS };
try {
  config = sanitize(JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")), DEFAULTS);
} catch {}

function saveConfig() {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

// "Reunión | de Fin de Año" → ["Reunión", "de Fin de Año"]; sin "|", la primera palabra va grande
function splitEventName(name) {
  const s = String(name || "").trim();
  if (s.includes("|")) {
    const [main, ...rest] = s.split("|");
    return [main.trim(), rest.join(" ").trim()];
  }
  const i = s.indexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1).trim()];
}

// Identifica la versión de la firma: cambia si cambia el nombre del evento
const brandTag = () =>
  crypto.createHash("sha1").update(`${BRAND_REV}|${config.eventName}`).digest("hex").slice(0, 8);

const publicConfig = () => ({ ...config, brandTag: brandTag() });

// ==============================
// Red: URL que usan los celulares para los QR
// ==============================
function lanAddresses() {
  const skip = /vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|loopback|bluetooth|tailscale|zerotier/i;
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      list.push({ name, address: a.address, virtual: skip.test(name) });
    }
  }
  const score = (x) =>
    (x.virtual ? 100 : 0) + (x.address.startsWith("192.168.") ? 0 : x.address.startsWith("10.") ? 1 : 2);
  return list.sort((a, b) => score(a) - score(b));
}

/** Dirección para los QR: PUBLIC_URL, o el dominio con el que se entró (p. ej. detrás de Cloudflare), o la IP local */
function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = req?.hostname;
  if (host && /[a-z]/i.test(host) && host !== "localhost" && !host.includes(":")) return `${req.protocol}://${req.get("host")}`;
  const best = lanAddresses()[0];
  return `http://${best ? best.address : "localhost"}:${PORT}`;
}

// ==============================
// Fotos
// ==============================
/** @type {Map<string, {id:string, ts:number, w:number, h:number}>} */
const photos = new Map();

const newId = (ts = Date.now()) => `${ts.toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const tsFromId = (id) => parseInt(id.split("-")[0], 36) || 0;
const sortedPhotos = () => [...photos.values()].sort((a, b) => b.ts - a.ts);

// Archivo original de cada foto (se guarda para no leer la carpeta en cada pedido)
const originalFiles = new Map();
function originalPath(id) {
  return originalFiles.get(id) || null;
}

// Colas de trabajo: las subidas nunca esperan detrás de los marcos de las descargas
function makeQueue(limit) {
  let active = 0;
  const waiting = [];
  const pump = () => {
    while (active < limit && waiting.length) {
      const { task, resolve, reject } = waiting.shift();
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; pump(); });
    }
  };
  const run = (task) => new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); pump(); });
  run.size = () => active + waiting.length;
  return run;
}
const enqueue = makeQueue(1);     // subidas y regeneración
const framedQueue = makeQueue(1); // marcos y firmas para descargar

/**
 * Versiones de cada foto, decodificando el original una sola vez:
 *  display 1920px JPEG (proyector 1080p) · view 1600px WebP (kiosco y celulares) · thumb 640px WebP (grilla)
 * Sin mozjpeg: comprime un poco más pero tarda ~7 veces más, y el servidor es chico.
 */
async function makeVariants(id, orig) {
  const { data, info } = await sharp(orig)
    .rotate()
    .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = { raw: { width: info.width, height: info.height, channels: info.channels } };

  await sharp(data, raw).jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toFile(path.join(DIRS.display, `${id}.jpg`));
  await sharp(data, raw).resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80, effort: 3 })
    .toFile(path.join(DIRS.view, `${id}.webp`));
  await sharp(data, raw).resize(640, 640, { fit: "cover", position: sharp.strategy.attention })
    .sharpen({ sigma: 0.6 }).webp({ quality: 78, effort: 3 })
    .toFile(path.join(DIRS.thumb, `${id}.webp`));

  return { w: info.width, h: info.height };
}

async function processImage(srcPath, ts = Date.now()) {
  const id = newId(ts);
  const meta = await sharp(srcPath).metadata(); // falla si no es una imagen válida

  const webFormat = ["jpeg", "png", "webp"].includes(meta.format);
  const ext = webFormat ? (meta.format === "jpeg" ? "jpg" : meta.format) : "jpg";
  const orig = path.join(DIRS.original, `${id}.${ext}`);
  if (webFormat) await fsp.copyFile(srcPath, orig);
  else await sharp(srcPath).rotate().jpeg({ quality: 94 }).toFile(orig);
  originalFiles.set(id, orig);

  const size = await makeVariants(id, orig);
  const photo = { id, ts, ...size };
  photos.set(id, photo);
  return photo;
}

async function loadExisting() {
  let version = "";
  try { version = fs.readFileSync(VARIANTS_FILE, "utf8").trim(); } catch {}
  const regenerate = version !== VARIANTS_VERSION;
  if (regenerate) {
    for (const f of await fsp.readdir(DIRS.framed)) await fsp.rm(path.join(DIRS.framed, f), { force: true });
    for (const f of await fsp.readdir(DIRS.thumb)) if (f.endsWith(".jpg")) await fsp.rm(path.join(DIRS.thumb, f), { force: true });
  }

  const originals = (await fsp.readdir(DIRS.original)).filter((f) => ID_RE.test(f.split(".")[0]));
  if (regenerate && originals.length) console.log(`⚙️  Mejorando calidad de ${originals.length} fotos…`);

  let stale = false;
  for (const file of originals) {
    const id = file.split(".")[0];
    const orig = path.join(DIRS.original, file);
    const display = path.join(DIRS.display, `${id}.jpg`);
    originalFiles.set(id, orig);
    try {
      let size;
      if (regenerate || !fs.existsSync(display) || !fs.existsSync(path.join(DIRS.view, `${id}.webp`))) {
        try {
          size = await makeVariants(id, orig);
        } catch (e) {
          if (!fs.existsSync(display)) throw e;
          stale = true; // archivo en uso: se usa la versión anterior y se reintenta al reiniciar
        }
      }
      if (!size) {
        const m = await sharp(display).metadata();
        size = { w: m.width, h: m.height };
      }
      photos.set(id, { id, ts: tsFromId(id), ...size });
    } catch (e) {
      console.warn("No se pudo leer", file, e.message);
    }
  }
  if (stale) console.warn("⚠️  Algunas fotos estaban en uso (¿hay otro servidor abierto?). Se mejoran al reiniciar.");
  else fs.writeFileSync(VARIANTS_FILE, VARIANTS_VERSION);

  // Migrar fotos de la primera versión (sueltas en /uploads)
  const legacy = (await fsp.readdir(UPLOADS_DIR, { withFileTypes: true }))
    .filter((d) => d.isFile() && IMAGE_EXT.test(d.name));
  for (const d of legacy) {
    const src = path.join(UPLOADS_DIR, d.name);
    try {
      const { mtimeMs } = await fsp.stat(src);
      await processImage(src, Math.round(mtimeMs));
      await fsp.unlink(src);
      console.log("↪ Migrada:", d.name);
    } catch (e) {
      console.warn("No se pudo migrar", d.name, e.message);
    }
  }
  console.log(`🖼️  ${photos.size} fotos cargadas`);
}

// ==============================
// Foto para descargar (con marco o con firma elegante)
// ==============================
const framedJobs = new Map();

// Marco a medida: toma la forma de la foto (no al revés), así la foto ocupa casi todo.
// Fondo azul con brillos dorados como el marco original, filete dorado y una franja
// inferior con el nombre del evento y el logo.
async function composeMarco(orig, id, effect = "") {
  const fg = await sharp(orig).rotate()
    .resize(2400, 2400, { fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const pw = fg.info.width;
  const ph = fg.info.height;
  const short = Math.min(pw, ph);
  const p = Math.round(short * 0.045);  // borde a los costados y arriba
  const band = Math.round(short * 0.19); // franja de abajo
  const W = pw + p * 2;
  const H = ph + p + band;
  const line = Math.max(2, Math.round(short * 0.0022));
  const u = short / 1000;

  // brillos dorados agrupados en las esquinas (siempre iguales para la misma foto)
  let seed = [...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const corners = [[0, 0], [W, 0], [0, H], [W, H]];
  let dots = "";
  for (let i = 0; i < 420; i++) {
    const [cx, cy] = corners[i % 4];
    const r = rnd() ** 1.6 * short * 0.5;
    const a = rnd() * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (x < 0 || y < 0 || x > W || y > H) continue;
    const size = (0.6 + rnd() ** 3 * 3.4) * u;
    const fill = ["#f6e2ab", "#e3bd68", "#c9972d"][Math.floor(rnd() * 3)];
    dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${size.toFixed(2)}" fill="${fill}" opacity="${(0.35 + rnd() * 0.6).toFixed(2)}"/>`;
  }

  const o = Math.round(p * 0.3); // separación del filete interior respecto de la foto
  const edge = Math.round(p * 0.32); // filete exterior
  const base = Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f5e9c"/><stop offset="1" stop-color="#173361"/></linearGradient>
      <radialGradient id="glow" cx="0.5" cy="0.42" r="0.7"><stop offset="0" stop-color="#4b7cc0" stop-opacity="0.45"/><stop offset="1" stop-color="#0b1a36" stop-opacity="0.5"/></radialGradient>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e2ab"/><stop offset="0.45" stop-color="#d9ae55"/><stop offset="1" stop-color="#9c6f24"/></linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#bg)"/><rect width="100%" height="100%" fill="url(#glow)"/>
    ${dots}
    <rect x="${edge}" y="${edge}" width="${W - edge * 2}" height="${H - edge * 2}" fill="none" stroke="url(#gold)" stroke-width="${line}" opacity="0.8"/>
    <rect x="${p - o}" y="${p - o}" width="${pw + o * 2}" height="${ph + o * 2}" fill="none" stroke="url(#gold)" stroke-width="${line * 1.6}"/>
    <rect x="${p - line}" y="${p - line}" width="${pw + line * 2}" height="${ph + line * 2}" fill="#0b1a36"/>
    </svg>`
  );

  // franja inferior: nombre del evento a la izquierda, logo a la derecha
  const bandTop = p + ph + o;
  const bandH = H - edge - bandTop;
  const title = await renderBrandTitle(Math.round(W * 0.52), Math.round(bandH * 0.8));
  const logoW = Math.min(Math.round(W * 0.22), Math.round(bandH * 0.5 * (248 / 88)), 380);
  const logo = await sharp(IMG("deco/logo.png")).resize({ width: logoW, kernel: "lanczos3" }).toBuffer({ resolveWithObject: true });
  const inset = edge + Math.round(p * 0.6);

  return sharp(base).composite([
    { input: fg.data, left: p, top: p },
    // efecto elegido por el invitado (corazones, estrellas...), debajo del título y el logo
    ...(effect ? [{ input: Buffer.from(Decor.svg(effect, Decor.geometry("marco", pw, ph), id, { W, H })), left: 0, top: 0 }] : []),
    { input: title.data, left: inset - Math.round(title.info.height * 0.08), top: bandTop + Math.round((bandH - title.info.height) / 2) },
    { input: logo.data, left: W - inset - logo.info.width, top: bandTop + Math.round((bandH - logo.info.height) / 2) },
  ]);
}

// ==============================
// Firma de texto (nombre del evento) para las descargas
// ==============================
const escapeMarkup = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const TITLE_FONTS = {
  main: { font: "Cormorant Garamond Medium Italic 100", fontfile: FONT("cormorant-garamond-latin-500-italic.ttf") },
  sub: { font: "Jost 25", fontfile: FONT("jost-latin-400-normal.ttf") },
};

function renderText(markup, { font, fontfile }, dpi) {
  return sharp({ text: { text: markup, font, fontfile, dpi, rgba: true } }).png().toBuffer({ resolveWithObject: true });
}

// Pinta el texto con el mismo degradé dorado que se ve en pantalla
async function gildText({ data, info }) {
  const { width: w, height: h } = info;
  const gradient = Buffer.from(
    `<svg width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.15" stop-color="#f6e2ab"/><stop offset="0.6" stop-color="#d9ae55"/><stop offset="0.9" stop-color="#a9792a"/>
    </linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
  );
  return sharp(gradient).composite([{ input: data, blend: "dest-in" }]).png().toBuffer();
}

async function renderBrandTitle(maxW, maxH) {
  const [main, sub] = splitEventName(config.eventName);
  const mainMarkup = `<span foreground="#ffffff">${escapeMarkup(main)}</span>`;
  // letter_spacing en 1/1024 pt: 0.32em de una letra de 25 pt
  const subMarkup = sub && `<span foreground="#e3bd68" letter_spacing="${Math.round(25 * 0.32 * 1024)}">${escapeMarkup(sub.toUpperCase())}</span>`;

  // 1) medir a 72 dpi  2) volver a dibujar al tamaño justo (nítido, sin reescalar)
  const layout = async (dpi) => {
    const m = await renderText(mainMarkup, TITLE_FONTS.main, dpi);
    const s = subMarkup ? await renderText(subMarkup, TITLE_FONTS.sub, dpi) : null;
    const overlap = Math.round(m.info.height * 0.02); // el subtítulo se acerca a la línea de base
    const width = Math.max(m.info.width, s?.info.width || 0);
    const height = m.info.height + (s ? s.info.height - overlap : 0);
    return { m, s, overlap, width, height };
  };
  const probe = await layout(72);
  const dpi = Math.max(12, Math.floor(72 * Math.min(maxW / probe.width, maxH / probe.height)));
  const { m, s, overlap, width, height } = await layout(dpi);

  const pad = Math.round(m.info.height * 0.12);
  const layers = [{ input: await gildText(m), left: pad + Math.round((width - m.info.width) / 2), top: pad }];
  if (s) layers.push({ input: s.data, left: pad + Math.round((width - s.info.width) / 2), top: pad + m.info.height - overlap });
  const block = await sharp({
    create: { width: width + pad * 2, height: height + pad * 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite(layers).png().toBuffer();

  // sombra suave para que se lea sobre fotos claras
  const shadow = await sharp(block).modulate({ brightness: 0 }).blur(Math.max(1, pad * 0.35)).png().toBuffer();
  return sharp(shadow).composite([{ input: block }]).png().toBuffer({ resolveWithObject: true });
}

async function composeElegante(orig, id, effect = "") {
  const base = await sharp(orig).rotate()
    .resize(2560, 2560, { fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const W = base.info.width;
  const H = base.info.height;
  const landscape = W >= H;
  const margin = Math.round(Math.min(W, H) * 0.035);

  const bandH = Math.round(H * (landscape ? 0.26 : 0.2));
  const band = Buffer.from(
    `<svg width="${W}" height="${bandH}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.7"/>
    </linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
  );
  const title = await renderBrandTitle(Math.round(W * (landscape ? 0.2 : 0.34)), Math.round(bandH * 0.72));
  const logo = await sharp(IMG("deco/logo.png"))
    .resize({ width: Math.round(W * (landscape ? 0.13 : 0.22)), kernel: "lanczos3" })
    .toBuffer({ resolveWithObject: true });

  return sharp(base.data).composite([
    { input: band, left: 0, top: H - bandH },
    // efecto elegido por el invitado, debajo de la firma
    ...(effect ? [{ input: Buffer.from(Decor.svg(effect, Decor.geometry("elegante", W, H), id, { W, H })), left: 0, top: 0 }] : []),
    { input: title.data, left: margin, top: H - margin - title.info.height },
    { input: logo.data, left: W - margin - logo.info.width, top: H - margin - logo.info.height },
  ]);
}

// Borra versiones viejas (de otro nombre de evento o de un diseño anterior)
async function pruneFramed() {
  const keep = `-${brandTag()}.jpg`;
  try {
    for (const f of await fsp.readdir(DIRS.framed)) {
      if (!f.endsWith(keep)) await fsp.rm(path.join(DIRS.framed, f), { force: true }).catch(() => {});
    }
  } catch {}
}

/**
 * Prepara de fondo las descargas con firma y con marco de todas las fotos (las más nuevas primero,
 * el estilo marcado por defecto antes), solo cuando no hay subidas ni descargas esperando.
 * Así, cuando muchos invitados descargan a la vez, el archivo ya está hecho y sale al instante.
 * Cada foto con estilo ocupa ~0,6 MB en disco.
 */
let prewarmRunning = false;
let prewarmAgain = false;
async function prewarm() {
  if (prewarmRunning) { prewarmAgain = true; return; }
  prewarmRunning = true;
  try {
    do {
      prewarmAgain = false;
      const tag = brandTag();
      // solo el estilo que aparece marcado de entrada; los demás se arman cuando alguien los elige
      const styles = ["elegante", "marco"].includes(config.downloadStyle) ? [config.downloadStyle] : [];
      const list = [...photos.values()].sort((a, b) => b.ts - a.ts);
      outer: for (const style of styles) {
        for (const { id } of list) {
          // llegó una foto nueva o cambió el nombre del evento: se empieza de nuevo por lo más reciente
          if (prewarmAgain || brandTag() !== tag) { prewarmAgain = true; break outer; }
          if (!photos.has(id) || fs.existsSync(path.join(DIRS.framed, `${id}-${style}-${tag}.jpg`))) continue;
          while (enqueue.size() || framedQueue.size()) await new Promise((r) => setTimeout(r, 400));
          const file = await framedPath(id, style).catch(() => null);
          if (file && !photos.has(id)) await fsp.rm(file, { force: true }).catch(() => {}); // la borraron mientras tanto
        }
      }
    } while (prewarmAgain);
  } finally {
    prewarmRunning = false;
  }
}

const effectOf = (q) => (Decor.EFFECTS.includes(q) ? q : "");

// Original con efecto: la foto entera (hasta 2560px) con los adornos encima
async function composeOriginal(orig, id, effect) {
  const base = await sharp(orig).rotate()
    .resize(2560, 2560, { fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = base.info;
  return sharp(base.data).composite([
    { input: Buffer.from(Decor.svg(effect, Decor.geometry("original", W, H), id, { W, H })), left: 0, top: 0 },
  ]);
}

async function framedPath(id, style, effect = "") {
  if (style === "original" && !effect) throw new Error("El original sin efecto no se arma");
  const name = `${id}-${style}${effect ? `-${effect}` : ""}-${brandTag()}`; // todas llevan el nombre del evento
  const dest = path.join(DIRS.framed, `${name}.jpg`);
  if (fs.existsSync(dest)) return dest;
  const key = name;
  if (framedJobs.has(key)) return framedJobs.get(key);

  const job = framedQueue(async () => {
    const orig = originalPath(id);
    const img = style === "marco" ? await composeMarco(orig, id, effect)
      : style === "elegante" ? await composeElegante(orig, id, effect)
      : await composeOriginal(orig, id, effect);
    await img.jpeg({ quality: 90, progressive: true }).toFile(dest);
    return dest;
  }).finally(() => framedJobs.delete(key));

  framedJobs.set(key, job);
  return job;
}

// ==============================
// ZIP sin compresión (las fotos JPG no se achican al comprimir)
// ==============================
async function writeZip(out, entries) {
  const write = (buf) => (out.write(buf) ? null : new Promise((r) => out.once("drain", r)));
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const data = await fsp.readFile(e.file);
    const name = Buffer.from(e.name, "utf8");
    const crc = zlib.crc32(data);
    const d = e.date;
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nombres en UTF-8
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);

    await write(local);
    await write(name);
    await write(data);
    offset += local.length + name.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  await write(cdBuf);
  await write(end);
}

// ==============================
// Eventos en vivo (Server-Sent Events)
// ==============================
const sseClients = new Set();
function broadcast(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(msg);
}
setInterval(() => {
  for (const res of sseClients) res.write(": ping\n\n");
}, 25000);

// ==============================
// App
// ==============================
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true); // detrás de Cloudflare/Caddy: respeta https y el dominio original
app.use(express.json({ limit: "20kb" }));

const upload = multer({ dest: DIRS.tmp, limits: { fileSize: 50 * 1024 * 1024, files: 30 } });

function requirePin(req, res, next) {
  if (!ADMIN_PIN || (req.get("x-pin") || req.query.pin) === ADMIN_PIN) return next();
  res.status(401).json({ error: "PIN incorrecto" });
}

function validId(req, res, next) {
  const { id } = req.params;
  if (ID_RE.test(id) && photos.has(id)) return next();
  res.status(404).send("Foto no encontrada");
}

// --- Páginas ---
const page = (file) => (req, res, next) => sendStatic(req, res, path.join(PUBLIC_DIR, file), "no-cache").catch(next);
app.get("/", page("index.html"));
app.get("/subir", page("upload.html"));
app.get("/proyector", page("projector.html"));
app.get("/kiosco", page("gallery.html"));
app.get("/fotos", page("gallery.html"));
app.get("/config", page("config.html"));
app.get("/foto/:id", validId, page("photo.html"));
app.get("/gallery.html", (req, res) => res.redirect("/proyector")); // compatibilidad
app.get("/upload.html", (req, res) => res.redirect("/subir"));

// --- Archivos ---
// los navegadores piden /favicon.ico por su cuenta: se responde con el PNG
app.get("/favicon.ico", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "favicon.png"), { maxAge: "7d" }));
// ==============================
// Texto comprimido (HTML, JS, CSS, SVG): ~70% menos de red; se comprime una vez y queda en memoria
// ==============================
const TEXT_TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8",
};
const gzCache = new Map();
const acceptsGzip = (req) => /\bgzip\b/.test(req.headers["accept-encoding"] || "");

function sendCompressed(req, res, raw, type) {
  res.type(type);
  if (raw.length < 1024 || !acceptsGzip(req)) return res.send(raw);
  res.set({ "Content-Encoding": "gzip", Vary: "Accept-Encoding" }).send(zlib.gzipSync(raw, { level: 6 }));
}

// Las páginas piden sus JS/CSS con ?v=<versión>: así el navegador los guarda para siempre y no vuelve
// a preguntar si cambiaron (cuando cambian, cambia la versión y se bajan de nuevo)
const versionOf = (rel) => {
  try { return Math.floor(fs.statSync(path.join(PUBLIC_DIR, rel)).mtimeMs).toString(36); } catch { return ""; }
};
function versionAssets(html) {
  return html.replace(/(src|href)="(\/[\w\-./]+\.(?:js|css|svg))(#[\w-]*)?"/g, (m, attr, url, frag = "") => {
    const v = versionOf(url);
    return v ? `${attr}="${url}?v=${v}${frag}"` : m;
  });
}

async function sendStatic(req, res, file, cacheControl) {
  const st = await fsp.stat(file);
  let hit = gzCache.get(file);
  if (!hit || hit.mtime !== st.mtimeMs) {
    const raw = await fsp.readFile(file);
    hit = { mtime: st.mtimeMs, raw, gz: raw.length > 1024 ? zlib.gzipSync(raw, { level: 9 }) : null, etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"` };
    gzCache.set(file, hit);
  }
  if (file.endsWith(".html")) {
    const html = versionAssets(hit.raw.toString("utf8"));
    if (hit.html !== html) {
      hit.html = html;
      hit.htmlGz = zlib.gzipSync(html, { level: 9 });
      hit.htmlTag = `"h${crypto.createHash("sha1").update(html).digest("base64url").slice(0, 16)}"`;
    }
    res.set({ "Content-Type": TEXT_TYPES[".html"], ETag: hit.htmlTag, "Cache-Control": cacheControl, Vary: "Accept-Encoding" });
    if (req.headers["if-none-match"] === hit.htmlTag) return res.status(304).end();
    if (acceptsGzip(req)) return res.set("Content-Encoding", "gzip").send(hit.htmlGz);
    return res.send(html);
  }
  res.set({ "Content-Type": TEXT_TYPES[path.extname(file)], ETag: hit.etag, "Cache-Control": cacheControl, Vary: "Accept-Encoding" });
  if (req.headers["if-none-match"] === hit.etag) return res.status(304).end();
  if (hit.gz && acceptsGzip(req)) return res.set("Content-Encoding", "gzip").send(hit.gz);
  res.send(hit.raw);
}

app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  if (!TEXT_TYPES[path.extname(req.path)] || req.path.startsWith("/media/")) return next();
  let rel;
  try { rel = decodeURIComponent(req.path); } catch { return next(); }
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return next();
  // las versiones de librerías y los adornos casi no cambian; lo demás se revalida (304 si no cambió)
  const cache = req.query.v ? "public, max-age=31536000, immutable" // con versión: no cambia nunca
    : req.path.startsWith("/vendor/") ? "public, max-age=2592000"
    : req.path.startsWith("/img/") ? "public, max-age=604800"
    : req.path === "/icons.svg" ? "public, max-age=3600" // íconos que agregan los scripts
    : "no-cache";
  sendStatic(req, res, file, cache).catch(() => next());
});

app.use("/fonts", express.static(path.join(PUBLIC_DIR, "fonts"), { maxAge: "30d" }));
app.use("/vendor", express.static(path.join(PUBLIC_DIR, "vendor"), { maxAge: "30d" }));
app.use("/img", express.static(path.join(PUBLIC_DIR, "img"), { maxAge: "7d" }));
app.use(express.static(PUBLIC_DIR, { index: false }));
app.use("/media/display", express.static(DIRS.display, { maxAge: "365d", immutable: true }));
app.use("/media/view", express.static(DIRS.view, { maxAge: "365d", immutable: true }));
app.use("/media/thumb", express.static(DIRS.thumb, { maxAge: "365d", immutable: true }));

app.get("/media/framed/:style/:id.jpg", validId, async (req, res, next) => {
  const { style, id } = req.params;
  const effect = effectOf(req.query.efecto);
  if (!["elegante", "marco", "original"].includes(style) || (style === "original" && !effect)) return res.status(404).end();
  try {
    // con ?v=<brandTag> la URL cambia junto con la firma, así que se puede cachear para siempre
    const current = req.query.v === brandTag();
    res.sendFile(await framedPath(id, style, effect), current ? { maxAge: "365d", immutable: true } : { maxAge: 0 });
  } catch (e) {
    next(e);
  }
});

app.get("/descargar/:id", validId, async (req, res, next) => {
  try {
    const { id } = req.params;
    const style = ["elegante", "marco", "original"].includes(req.query.estilo) ? req.query.estilo : config.downloadStyle;
    const effect = effectOf(req.query.efecto);
    const file = style === "original" && !effect ? originalPath(id) : await framedPath(id, style, effect);
    if (!file) return res.status(404).send("Archivo no encontrado");
    const suffix = style === "original" && !effect ? "" : `-${style}${effect ? `-${effect}` : ""}`;
    res.download(file, `fin-de-anio-${id}${suffix}${path.extname(file)}`);
  } catch (e) {
    next(e);
  }
});

// --- API ---
app.get("/api/config", (req, res) => {
  res.set("Cache-Control", "no-store").json({ ...publicConfig(), pinRequired: Boolean(ADMIN_PIN), baseUrl: baseUrl(req) });
});

function updateConfig(next) {
  const renamed = next.eventName !== config.eventName;
  config = next;
  saveConfig();
  if (renamed) pruneFramed().then(prewarm);
  broadcast("config", publicConfig());
}

app.put("/api/config", requirePin, (req, res) => {
  updateConfig(sanitize(req.body || {}, config));
  res.json(publicConfig());
});

app.post("/api/config/reset", requirePin, (req, res) => {
  updateConfig({ ...DEFAULTS });
  res.json(publicConfig());
});

// Control remoto del proyector (desde /config, por ejemplo en un celular)
const CONTROL_ACTIONS = ["next", "prev", "pause", "play", "collage", "foto"];
app.post("/api/control", requirePin, (req, res) => {
  const action = req.body?.action;
  if (!CONTROL_ACTIONS.includes(action)) return res.status(400).json({ error: "Acción inválida" });
  broadcast("control", { action });
  res.json({ ok: true });
});

// Descargar todas las fotos originales en un ZIP (para guardar después del evento)
app.get("/api/export.zip", requirePin, async (req, res, next) => {
  try {
    const list = sortedPhotos().reverse();
    const pad = (n) => String(n).padStart(2, "0");
    const entries = list
      .map((p) => ({ p, file: originalPath(p.id) }))
      .filter((e) => e.file)
      .map(({ p, file }, i) => {
        const d = new Date(p.ts);
        const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
        return { file, date: d, name: `${String(i + 1).padStart(4, "0")}_${stamp}${path.extname(file)}` };
      });
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="fotos-evento-${new Date().toISOString().slice(0, 10)}.zip"`,
    });
    await writeZip(res, entries);
    res.end();
  } catch (e) {
    next(e);
  }
});

app.get("/api/photos", (req, res) => {
  res.set("Cache-Control", "no-store");
  sendCompressed(req, res, Buffer.from(JSON.stringify(sortedPhotos())), "application/json; charset=utf-8");
});

app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 3000\n\n");
  sseClients.add(res);
  // la vista previa de /config además escucha lo que hace el proyector real, para copiarlo
  const mirror = "espejo" in req.query;
  if (mirror) {
    syncClients.add(res);
    announceMirrors();
  } else {
    res.write(`event: espejo\ndata: {"n":${syncClients.size}}\n\n`);
  }
  req.on("close", () => {
    sseClients.delete(res);
    if (syncClients.delete(res)) announceMirrors();
  });
});

// Avisa al proyector si hay alguna vista previa abierta: solo entonces le cuenta lo que hace
function announceMirrors() {
  const msg = `event: espejo\ndata: {"n":${syncClients.size}}\n\n`;
  for (const client of sseClients) client.write(msg);
}

// ==============================
// Espejo del proyector: el proyector real cuenta cada decisión (foto, transición, collage)
// y la vista previa de /config la repite igual, en vez de elegir por su cuenta.
// ==============================
const syncClients = new Set();
const projState = { at: 0, mode: null, foto: null, collage: null };
const SYNC_NAME = /^[a-z]{1,20}$/;

function cleanSync(m) {
  const id = (v) => (typeof v === "string" && ID_RE.test(v) ? v : null);
  const num = (v, min, max) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0);
  switch (m?.t) {
    case "latido":
      return { t: "latido", paused: Boolean(m.paused) };
    case "foto":
      if (!id(m.id)) return null;
      return {
        t: "foto", id: m.id, isNew: Boolean(m.isNew),
        trans: SYNC_NAME.test(m.trans) ? m.trans : "fundido",
        kb: { zoomIn: Boolean(m.kb?.zoomIn), dx: num(m.kb?.dx, -10, 10), dy: num(m.kb?.dy, -10, 10) },
      };
    case "armar":
      if (!Array.isArray(m.ids) || m.ids.length > 12) return null;
      return {
        t: "armar", orient: m.orient === "portrait" ? "portrait" : "landscape",
        layout: Math.trunc(num(m.layout, 0, 20)), ids: m.ids.map(id),
      };
    case "cambiar":
      if (!id(m.id)) return null;
      return {
        t: "cambiar", cell: Math.trunc(num(m.cell, 0, 11)), id: m.id, isNew: Boolean(m.isNew),
        anim: SYNC_NAME.test(m.anim) ? m.anim : "fundido", v: Math.trunc(num(m.v, 0, 3)),
      };
    default:
      return null;
  }
}

app.post("/api/proyector/sync", (req, res) => {
  const m = cleanSync(req.body);
  if (!m) return res.status(400).end();
  projState.at = Date.now();
  if (m.t === "foto") { projState.mode = "foto"; projState.foto = m; }
  if (m.t === "armar") { projState.mode = "collage"; projState.collage = { ...m, ids: [...m.ids] }; }
  if (m.t === "cambiar" && projState.collage) projState.collage.ids[m.cell] = m.id;
  const msg = `event: sync\ndata: ${JSON.stringify(m)}\n\n`;
  for (const client of syncClients) client.write(msg);
  res.status(204).end();
});

app.get("/api/proyector/estado", (req, res) => {
  res.set("Cache-Control", "no-store").json({ ...projState, ago: projState.at ? Date.now() - projState.at : null });
});

app.post("/api/check-pin", requirePin, (req, res) => res.json({ ok: true }));

app.post("/api/upload", requirePin, upload.array("photos", 30), async (req, res) => {
  const added = [];
  const errors = [];
  for (const file of req.files || []) {
    try {
      const photo = await enqueue(() => processImage(file.path));
      added.push(photo);
      broadcast("added", photo);
      prewarm();
      console.log("📸 Subida:", file.originalname, "→", photo.id);
    } catch (e) {
      console.warn("✖ No es una imagen válida:", file.originalname, e.message);
      errors.push({ name: file.originalname, error: "No es una imagen válida" });
    } finally {
      fsp.unlink(file.path).catch(() => {});
    }
  }
  res.status(added.length || !errors.length ? 200 : 400).json({ added, errors });
});

app.delete("/api/photos/:id", requirePin, validId, async (req, res) => {
  const { id } = req.params;
  photos.delete(id);
  const files = [
    originalPath(id),
    path.join(DIRS.display, `${id}.jpg`),
    path.join(DIRS.view, `${id}.webp`),
    path.join(DIRS.thumb, `${id}.webp`),
    ...(await fsp.readdir(DIRS.framed)).filter((f) => f.startsWith(id)).map((f) => path.join(DIRS.framed, f)),
  ];
  originalFiles.delete(id);
  await Promise.all(files.filter(Boolean).map((f) => fsp.rm(f, { force: true })));
  broadcast("removed", { id });
  console.log("🗑️  Borrada:", id);
  res.json({ ok: true });
});

// El kiosco avisa qué estilo eligió el invitado: el archivo se prepara de fondo y cuando
// escanea el QR ya está listo. Si hay mucho trabajo pendiente, se ignora (se hará al pedirlo).
app.post("/api/preparar/:id", validId, (req, res) => {
  const style = req.query.estilo;
  const effect = effectOf(req.query.efecto);
  if (!["elegante", "marco", "original"].includes(style) || (style === "original" && !effect)) return res.status(400).end();
  if (framedQueue.size() < 3) framedPath(req.params.id, style, effect).catch(() => {});
  res.status(202).end();
});

const qrCache = new Map();
app.get("/api/qr", async (req, res, next) => {
  try {
    const target = String(req.query.path || "/");
    if (!target.startsWith("/") || target.startsWith("//") || target.length > 200) return res.status(400).end();
    const url = baseUrl(req) + target;
    let svg = qrCache.get(url);
    if (!svg) {
      svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      if (qrCache.size >= 400) qrCache.delete(qrCache.keys().next().value);
      qrCache.set(url, svg);
    }
    res.type("image/svg+xml").set("Cache-Control", "max-age=600").send(svg);
  } catch (e) {
    next(e);
  }
});

// --- Errores ---
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(413).json({ error: `Archivo inválido: ${err.message}` });
  console.error(err);
  res.status(500).json({ error: "Error interno" });
});

// ==============================
// Inicio
// ==============================
loadExisting().then(() => {
  pruneFramed().then(prewarm);
  // sin host fijo escucha en IPv4 e IPv6: "localhost" en Windows prueba ::1 primero y con solo 0.0.0.0 tarda ~0,2 s por conexión
  app.listen(PORT, () => {
    const base = baseUrl();
    console.log(`
✅ Servidor listo

  Menú ............ ${base}/
  Subir fotos ..... ${base}/subir
  Proyector ....... ${base}/proyector
  Kiosco táctil ... ${base}/kiosco
  Galería celular . ${base}/fotos
  Configuración ... ${base}/config
`);
    const ips = lanAddresses();
    if (ips.length > 1) {
      console.log("  Otras IPs detectadas:", ips.slice(1).map((x) => `${x.address} (${x.name})`).join(", "));
      console.log("  Si los QR usan la IP equivocada, iniciá con PUBLIC_URL=http://IP:" + PORT);
    }
    if (ADMIN_PIN) console.log("  🔒 Subir, borrar y configurar protegido con PIN");
  });
});
