/* =========================================================
   CBT IRIS — SERVICE WORKER (mode offline)
   Tujuan: halaman tetap terbuka walau domain diblokir/WiFi bermasalah, selama
   perangkat ini pernah membuka CBT Iris sekali lewat jaringan yang normal.

   - Berkas situs sendiri  : stale-while-revalidate (tampil dari cache, diperbarui diam-diam)
   - Pustaka CDN & font    : cache-first (Firebase SDK, Tailwind, Font Awesome, Google Fonts)
   - Gambar Cloudinary     : cache-first
   - Firestore / Auth / API: TIDAK disentuh (selalu langsung ke jaringan)
   Naikkan SW_VERSION bila daftar SHELL berubah.
   ========================================================= */
const SW_VERSION = "2026-12-16.1";
const SHELL_CACHE = `iris-shell-${SW_VERSION}`;
const EXT_CACHE = "iris-ext-v1"; // pustaka & font dari CDN (versi URL sudah menempel di alamatnya)
const IMG_CACHE = "iris-img-v1"; // gambar soal
const KEEP = [SHELL_CACHE, EXT_CACHE, IMG_CACHE];

// Berkas yang dimuat halaman utama (index.html → app.js → semua impor). Diuji di tests/offline.test.mjs.
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css",
  "js/theme.js",
  "js/app.js",
  "js/offline.js",
  "js/firebase-config.js",
  "js/site-config.js",
  "js/engine-cbt.js",
  "js/engine-praktikum.js",
  "js/cache.js",
  "js/bundle.js",
  "js/qlang.js",
  "js/cms.js",
  "assets/logo.png",
  "assets/favicon-32.png",
  "assets/favicon-64.png",
  "assets/apple-touch-icon.png",
  "assets/icon-192.png",
  "assets/icon-512.png"
];

// CDN yang boleh disimpan (hanya GET). Firestore/Auth (firestore.googleapis.com, identitytoolkit, dll.) sengaja tidak ada.
const EXT_HOSTS = new Set([
  "www.gstatic.com",
  "fonts.gstatic.com",
  "fonts.googleapis.com",
  "cdnjs.cloudflare.com",
  "cdn.tailwindcss.com"
]);
const IMG_HOSTS = new Set(["res.cloudinary.com"]);

// Pustaka yang dimuat index.html; dicoba disimpan saat instalasi bila jaringan sedang normal.
const EXT_PRELOAD = [
  "https://cdn.tailwindcss.com/",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Poppins:wght@600;700;800&display=swap",
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js"
];

const NET_TIMEOUT_MS = 8000;

self.addEventListener("install", event => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      // Satu per satu: satu berkas gagal tidak boleh menggagalkan seluruh instalasi.
      await Promise.all(SHELL.map(u => shell.add(new Request(u, { cache: "reload" })).catch(() => {})));
      self.skipWaiting();
      // Pustaka CDN dilanjutkan di latar (tidak menahan instalasi).
      event.waitUntil(cacheExternal(EXT_PRELOAD));
    })()
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith("iris-") && !KEEP.includes(k)) await caches.delete(k);
      await self.clients.claim();
    })()
  );
});

/* ---------- util ---------- */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// Respons yang layak disimpan: sukses & bukan "opaque" (opaque dihitung ±7 MB per berkas oleh Chrome).
const storable = res => res && res.ok && res.type !== "opaque";
// Tailwind Play CDN dimuat lewat <script> biasa; bila servernya tidak mengirim header CORS, responsnya opaque.
// Hanya satu berkas ini yang boleh disimpan opaque (tanpanya halaman tampil tanpa gaya).
const storableOrTailwind = (res, url) => storable(res) || (res && res.type === "opaque" && new URL(url).host === "cdn.tailwindcss.com");

async function fetchAndPut(cacheName, request) {
  const res = await fetch(request);
  if (storableOrTailwind(res, request.url)) (await caches.open(cacheName)).put(request, res.clone()).catch(() => {});
  return res;
}

async function cacheExternal(urls, cacheName = EXT_CACHE) {
  const cache = await caches.open(cacheName);
  let ok = 0;
  const seen = new Set();
  const queue = [...urls];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    try {
      if (await cache.match(url)) { ok++; continue; }
      let res;
      try {
        res = await withTimeout(fetch(url, { mode: "cors", credentials: "omit" }), 15000);
      } catch (e) {
        if (new URL(url).host !== "cdn.tailwindcss.com") throw e;
        res = await withTimeout(fetch(url, { mode: "no-cors", credentials: "omit" }), 15000);
      }
      if (!storableOrTailwind(res, url)) continue;
      await cache.put(url, res.clone());
      ok++;
      // CSS (Google Fonts / Font Awesome): simpan juga berkas font yang dirujuk url(...)
      if (/\.css|fonts\.googleapis\.com/.test(url)) {
        const css = await res.clone().text();
        for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
          const abs = new URL(m[1], url).href;
          if (!abs.startsWith("data:") && EXT_HOSTS.has(new URL(abs).host)) queue.push(abs);
        }
      }
    } catch { /* satu gagal tidak apa-apa */ }
  }
  return ok;
}

async function cacheImages(urls) {
  const cache = await caches.open(IMG_CACHE);
  let ok = 0, fail = 0;
  const list = [...new Set(urls)].filter(u => { try { return IMG_HOSTS.has(new URL(u).host); } catch { return false; } });
  const worker = async () => {
    while (list.length) {
      const url = list.shift();
      try {
        if (await cache.match(url, { ignoreVary: true })) { ok++; continue; }
        const res = await withTimeout(fetch(url, { mode: "cors", credentials: "omit" }), 20000);
        if (!storable(res)) { fail++; continue; }
        await cache.put(url, res);
        ok++;
      } catch { fail++; }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]); // 4 unduhan paralel
  return { ok, fail };
}

/* ---------- strategi ---------- */
async function staleWhileRevalidate(event, request, cacheName, matchOpts = {}) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, matchOpts);
  const refresh = withTimeout(fetch(request), NET_TIMEOUT_MS)
    .then(res => { if (storable(res)) cache.put(request, res.clone()).catch(() => {}); return res; })
    .catch(() => null);
  if (hit) { event.waitUntil(refresh); return hit; }
  const res = await refresh;
  return res || new Response("Offline dan belum tersimpan di perangkat ini.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

async function cacheFirst(request, cacheName, matchOpts = {}) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, matchOpts);
  if (hit) return hit;
  try {
    return await fetchAndPut(cacheName, request);
  } catch (e) {
    return Response.error();
  }
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith("/sw.js") || url.pathname === "/__ping") return; // selalu ke jaringan
    if (req.mode === "navigate") {
      // Halaman utama: lewati pemeriksaan DNS sama sekali bila sudah ada di cache.
      const isRoot = url.pathname === "/" || url.pathname.endsWith("/index.html") || !/\.[a-z0-9]+$/i.test(url.pathname);
      if (isRoot) {
        event.respondWith(
          (async () => {
            const shell = await caches.open(SHELL_CACHE);
            const hit = await shell.match("index.html");
            const refresh = withTimeout(fetch(new Request("index.html", { cache: "no-cache" })), NET_TIMEOUT_MS)
              .then(res => { if (storable(res)) shell.put("index.html", res.clone()).catch(() => {}); return res; })
              .catch(() => null);
            if (hit) { event.waitUntil(refresh); return hit; }
            return (await refresh) || fetch(req);
          })()
        );
        return;
      }
    }
    event.respondWith(staleWhileRevalidate(event, req, SHELL_CACHE, { ignoreSearch: true }));
    return;
  }

  if (EXT_HOSTS.has(url.host)) { event.respondWith(cacheFirst(req, EXT_CACHE)); return; }
  if (IMG_HOSTS.has(url.host)) { event.respondWith(cacheFirst(req, IMG_CACHE, { ignoreVary: true })); return; }
  // selain itu (Firestore, Auth, dll.): biarkan browser
});

/* ---------- pesan dari halaman ---------- */
self.addEventListener("message", event => {
  const d = event.data || {};
  const reply = msg => event.source && event.source.postMessage({ source: "iris-sw", ...msg });
  if (d.type === "warm-external" && Array.isArray(d.urls)) {
    const urls = d.urls.filter(u => { try { return EXT_HOSTS.has(new URL(u).host); } catch { return false; } });
    event.waitUntil(cacheExternal(urls).then(n => reply({ type: "warm-done", count: n })));
  } else if (d.type === "cache-images" && Array.isArray(d.urls)) {
    event.waitUntil(cacheImages(d.urls).then(r => reply({ type: "images-done", id: d.id, ...r })));
  } else if (d.type === "version") {
    reply({ type: "version", version: SW_VERSION });
  }
});
