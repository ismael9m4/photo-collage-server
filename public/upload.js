const $ = (s) => document.querySelector(s);
const MAX_SIDE = 3200; // tamaño máximo al achicar en el celular
const PARALLEL = 2;

let pin = localStorage.getItem("pin") || "";
let photos = [];
const pending = [];
let active = 0;

// ==============================
// PIN
// ==============================
async function checkPin(value) {
  const res = await fetch("/api/check-pin", { method: "POST", headers: { "x-pin": value } });
  return res.ok;
}

async function init() {
  const { pinRequired } = await App.config();
  if (pinRequired && !(await checkPin(pin))) {
    $("#pin-box").classList.remove("hidden");
    $("#pin-input").focus();
    return;
  }
  start();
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
    $("#pin-input").select();
  }
}
$("#pin-ok").onclick = submitPin;
$("#pin-input").onkeydown = (e) => e.key === "Enter" && submitPin();

function start() {
  $("#uploader").classList.remove("hidden");
  loadRecent();
  App.live({
    added: (p) => {
      if (!photos.some((x) => x.id === p.id)) photos.unshift(p);
      renderRecent();
    },
    removed: ({ id }) => {
      photos = photos.filter((p) => p.id !== id);
      renderRecent();
    },
    onResync: loadRecent,
  });
}

// ==============================
// Selección de archivos
// ==============================
function addFiles(fileList) {
  for (const file of fileList) {
    if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) continue;
    pending.push(createItem(file));
  }
  pump();
}

$("#camera").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };
$("#picker").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };

const drop = $("#drop");
["dragenter", "dragover"].forEach((t) =>
  document.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); })
);
["dragleave", "drop"].forEach((t) =>
  document.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); })
);
document.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

// Avisar si se cierra la página con fotos subiéndose
window.addEventListener("beforeunload", (e) => {
  if (active || pending.length) e.preventDefault();
});

// ==============================
// Cola de subida
// ==============================
function createItem(file) {
  const el = document.createElement("div");
  el.className = "q-item";
  const url = URL.createObjectURL(file);
  el.innerHTML = `<img alt=""><div><div class="q-name"></div><div class="q-bar"><i></i></div></div><span class="q-status">En espera</span>`;
  el.querySelector("img").src = url;
  el.querySelector(".q-name").textContent = file.name;
  $("#queue").prepend(el);
  return { file, el, url };
}

function setStatus(item, text, cls, pct, icon) {
  item.el.querySelector(".q-status").innerHTML = (icon ? App.icon(icon) : "") + "<span></span>";
  item.el.querySelector(".q-status span").textContent = text;
  if (cls) item.el.className = `q-item ${cls}`;
  if (pct != null) item.el.querySelector(".q-bar i").style.width = pct + "%";
}

function pump() {
  while (active < PARALLEL && pending.length) {
    const item = pending.shift();
    active++;
    uploadItem(item).finally(() => {
      active--;
      pump();
    });
  }
}

async function shrink(file) {
  if (!$("#shrink").checked) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 3 * 1024 * 1024) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file; // si el navegador no puede, se sube el original
  }
}

async function uploadItem(item, attempt = 1) {
  setStatus(item, "Preparando…", "", 2);
  const file = await shrink(item.file);
  const form = new FormData();
  form.append("photos", file, file.name);

  const result = await new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.setRequestHeader("x-pin", pin);
    xhr.timeout = 120000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setStatus(item, Math.round((e.loaded / e.total) * 100) + "%", "", (e.loaded / e.total) * 95);
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = xhr.ontimeout = () => resolve({ status: 0, body: {} });
    xhr.send(form);
  });

  if (result.status === 200 && result.body.added?.length) {
    setStatus(item, "Subida", "done", 100, "check");
    URL.revokeObjectURL(item.url);
    setTimeout(() => item.el.remove(), 4000);
    return;
  }
  if (result.status === 401) {
    localStorage.removeItem("pin");
    setStatus(item, "PIN inválido", "error", null, "alert");
    return;
  }
  if (result.status === 0 && attempt < 3) {
    setStatus(item, `Reintentando (${attempt})…`, "", 0);
    await new Promise((r) => setTimeout(r, 1500 * attempt));
    return uploadItem(item, attempt + 1);
  }

  const msg = result.body.errors?.[0]?.error || result.body.error || "Error de conexión";
  setStatus(item, msg + " · Tocá para reintentar", "error", null, "refresh");
  item.el.onclick = () => {
    item.el.onclick = null;
    pending.push(item);
    pump();
  };
}

// ==============================
// Fotos recientes (con borrar)
// ==============================
async function loadRecent() {
  photos = await App.photos();
  renderRecent();
}

function renderRecent() {
  $("#count").textContent = `${photos.length} foto${photos.length === 1 ? "" : "s"}`;
  $("#recent").innerHTML = "";
  for (const p of photos.slice(0, 60)) {
    const fig = document.createElement("figure");
    fig.innerHTML = `<img loading="lazy" alt=""><button class="del" title="Borrar">${App.icon("trash")}</button>`;
    fig.querySelector("img").src = App.thumb(p.id);
    fig.querySelector(".del").onclick = () => removePhoto(p.id);
    $("#recent").append(fig);
  }
}

async function removePhoto(id) {
  if (!confirm("¿Borrar esta foto? Deja de verse en el proyector y en el kiosco.")) return;
  const res = await fetch(`/api/photos/${id}`, { method: "DELETE", headers: { "x-pin": pin } });
  App.toast(res.ok ? "Foto borrada" : "No se pudo borrar", 2600, res.ok ? "check" : "alert");
}

init();
