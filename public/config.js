const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let pin = localStorage.getItem("pin") || "";
let cfg = {};
let photoCount = 0;
let latestPhoto = null;
let saveTimer;

// ==============================
// PIN
// ==============================
async function checkPin(value) {
  const res = await fetch("/api/check-pin", { method: "POST", headers: { "x-pin": value } });
  return res.ok;
}

async function submitPin() {
  const value = $("#pin-input").value.trim();
  if (await checkPin(value)) {
    pin = value;
    localStorage.setItem("pin", pin);
    $("#pin-box").classList.add("hidden");
    start();
  } else {
    App.toast("PIN incorrecto", 2600, "alert");
  }
}
$("#pin-ok").onclick = submitPin;
$("#pin-input").onkeydown = (e) => e.key === "Enter" && submitPin();

// ==============================
// Mostrar valores
// ==============================
function render() {
  $$("[data-key]").forEach((el) => {
    const v = cfg[el.dataset.key];
    if (el.matches(".c-seg, .c-styles")) {
      el.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.value === v));
    } else if (el.type === "checkbox") {
      el.checked = Boolean(v);
    } else if (document.activeElement !== el) {
      el.value = v ?? "";
    }
  });
  $$("[data-out]").forEach((o) => {
    o.textContent = cfg[o.dataset.out] + (o.dataset.unit ?? "");
  });
  $$("[data-hide-when]").forEach((el) => {
    const [, key, op, val] = el.dataset.hideWhen.match(/(\w+)(!?=)(\w+)/);
    const value = String(cfg[key]);
    el.classList.toggle("c-hidden", op === "=" ? value === val : value !== val);
  });
  $("#title-preview").innerHTML = App.brandTitle(cfg.eventName);
  $("#base-url").textContent = cfg.baseUrl || "";
  $("#photo-count").textContent = `${photoCount} foto${photoCount === 1 ? "" : "s"}`;
  $("#export").href = `/api/export.zip${pin ? `?pin=${encodeURIComponent(pin)}` : ""}`;
  $("#export").classList.toggle("disabled", !photoCount);
  renderDownloadPreview();
}

let lastPreview = "";
function renderDownloadPreview() {
  const img = $("#dl-preview");
  $("#dl-empty").classList.toggle("hidden", Boolean(latestPhoto));
  if (!latestPhoto) return img.removeAttribute("src");
  const src = cfg.downloadStyle === "original" ? App.view(latestPhoto.id) : App.framed(latestPhoto.id, cfg.downloadStyle, cfg.brandTag);
  if (src === lastPreview) return;
  lastPreview = src;
  img.classList.remove("in");
  img.onload = () => img.classList.add("in");
  img.src = src;
}

// ==============================
// Guardar
// ==============================
function setStatus(text, icon, flash = false) {
  const el = $("#status");
  el.innerHTML = `${App.icon(icon)}<span></span>`;
  el.querySelector("span").textContent = text;
  if (flash) {
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }
}

function set(key, value) {
  cfg[key] = value;
  render();
  clearTimeout(saveTimer);
  setStatus("Guardando…", "refresh");
  saveTimer = setTimeout(() => save(), 250);
}

async function request(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", "x-pin": pin },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    localStorage.removeItem("pin");
    location.reload();
  }
  return res;
}

async function save(body = cfg, url = "/api/config", method = "PUT") {
  const res = await request(url, method, body);
  if (res.ok) {
    Object.assign(cfg, await res.json());
    render();
    setStatus("Guardado", "check", true);
  } else {
    setStatus("No se pudo guardar", "alert");
  }
}

$$(".c-seg, .c-styles").forEach((group) =>
  group.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) set(group.dataset.key, b.dataset.value);
  })
);
$$("input[type=range][data-key]").forEach((el) =>
  el.addEventListener("input", () => set(el.dataset.key, Number(el.value)))
);
$$("input[type=checkbox][data-key]").forEach((el) =>
  el.addEventListener("change", () => set(el.dataset.key, el.checked))
);
$$("input[type=text][data-key]").forEach((el) =>
  el.addEventListener("input", () => set(el.dataset.key, el.value))
);

$("#reset").onclick = () => {
  if (confirm("¿Volver a la configuración original? El nombre del evento y el mensaje también se reinician.")) {
    save({}, "/api/config/reset", "POST");
  }
};

// Control remoto
$$(".c-remote [data-action]").forEach((b) =>
  b.addEventListener("click", async () => {
    const res = await request("/api/control", "POST", { action: b.dataset.action });
    b.animate([{ background: "rgba(217,174,85,.35)" }, { background: "transparent" }], { duration: 500 });
    if (!res.ok) App.toast("No se pudo enviar", 2000, "alert");
  })
);

// Vista previa: proyector a 960×540 (menos píxeles que dibujar) escalado al ancho de la tarjeta
function fitPreview() {
  const box = $("#preview");
  box.style.setProperty("--scale", box.clientWidth / 960);
}
addEventListener("resize", fitPreview);
// si la vista previa no se ve (se bajó en la página), deja de dibujarse
new IntersectionObserver(([e]) => {
  $("#preview iframe").style.visibility = e.isIntersecting ? "" : "hidden";
}).observe($("#preview"));

// ==============================
// Inicio
// ==============================
async function start() {
  $("#panel").classList.remove("hidden");
  fitPreview();
  cfg = await App.config();
  const list = await App.photos();
  photoCount = list.length;
  latestPhoto = list[0] || null;
  render();
  App.live({
    added: (p) => { latestPhoto = p; photoCount++; render(); },
    removed: () => { photoCount = Math.max(0, photoCount - 1); render(); },
    config: (c) => { Object.assign(cfg, c); render(); },
  });
}

(async () => {
  const { pinRequired } = await App.config();
  if (pinRequired && !(await checkPin(pin))) {
    $("#pin-box").classList.remove("hidden");
    $("#pin-input").focus();
  } else {
    start();
  }
})();
