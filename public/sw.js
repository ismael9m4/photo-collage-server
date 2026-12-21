// Caché de fotos y recursos fijos: lo que ya se descargó no se vuelve a pedir al servidor.
// Las URLs de las fotos no cambian nunca (cada foto tiene su id), así que es seguro.
const CACHE = "fotos-v1";
const MAX_ENTRIES = 600;
const CACHEABLE = /^\/(media\/(view|thumb|display)\/|fonts\/|img\/|vendor\/|icons\.svg$)/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !CACHEABLE.test(url.pathname)) return;
  e.respondWith(cacheFirst(e.request));
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    cache.put(request, res.clone()).then(() => trim(cache)).catch(() => {});
  }
  return res;
}

let trimming = false;
async function trim(cache) {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]);
  } finally {
    trimming = false;
  }
}
