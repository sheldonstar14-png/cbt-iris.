// ============================================================================
// CBT IRIS — MODE OFFLINE
//  1. Mendaftarkan service worker (sw.js) → halaman terbuka tanpa internet / saat domain diblokir.
//  2. isReachable(): cek singkat apakah server Firebase terjangkau. `navigator.onLine` TIDAK dipakai
//     sebagai penentu karena WiFi yang "tersambung tapi diblokir" tetap melapor online.
//  3. fetchWithFallback(): ambil dari server; bila gagal pakai salinan terakhir di perangkat.
//  4. Antrean tulis (statistik) + penanda sesi belum terkirim → dikirim otomatis saat terjangkau lagi.
//  5. Tombol "Unduh untuk offline": simpan semua soal + gambar di perangkat.
// Fungsi murni diberi parameter agar bisa diuji di Node (tests/offline.test.mjs).
// ============================================================================
import { cacheGet, cacheSet } from "./cache.js";

const PROBE_URL = "https://firestore.googleapis.com/";
const KEY_INFO = "offline:info";
const KEY_QUEUE = "offline:queue";
const LS_UNSYNCED = "cbt_iris_unsynced";
const QUEUE_MAX = 300;

export const withTimeout = (promise, ms, msg = "timeout") =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });

const clone = v => JSON.parse(JSON.stringify(v)); // buang Timestamp/undefined agar aman masuk IndexedDB

/* ---------- 1. keterjangkauan server ---------- */
const probe = { at: 0, ok: null, pending: null };
const listeners = new Set();
export const onReachChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };

export async function isReachable({ maxAge = 15000, timeout = 4000 } = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return setReach(false);
  if (probe.ok !== null && Date.now() - probe.at < maxAge) return probe.ok;
  if (!probe.pending) {
    probe.pending = (async () => {
      const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = setTimeout(() => ctl?.abort(), timeout);
      try {
        await fetch(PROBE_URL, { mode: "no-cors", cache: "no-store", signal: ctl?.signal }); // opaque = terjangkau
        return true;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    })().then(ok => { probe.pending = null; return setReach(ok); });
  }
  return probe.pending;
}
function setReach(ok) {
  const changed = probe.ok !== ok;
  probe.ok = ok;
  probe.at = Date.now();
  if (changed) listeners.forEach(fn => { try { fn(ok); } catch { /* abaikan */ } });
  return ok;
}
export const lastKnownReach = () => probe.ok;

/* ---------- 3. ambil dari server, jatuh ke salinan perangkat ---------- */
export async function fetchWithFallback(fetchFn, key, { timeout = 9000, store = { get: cacheGet, set: cacheSet }, reachable = isReachable, accept = () => true } = {}) {
  let lastErr = null;
  let rejected; // jawaban server yang "kosong mencurigakan" (mis. getPublicSettings mengembalikan {} saat gagal baca)
  if (await reachable()) {
    try {
      const data = await withTimeout(fetchFn(), timeout);
      if (accept(data)) {
        store.set(key, { savedAt: Date.now(), data: clone(data) });
        return { data, fromCache: false };
      }
      rejected = data; // jangan menimpa salinan yang baik dengan data kosong
    } catch (e) {
      lastErr = e;
    }
  }
  const c = await store.get(key);
  if (c && c.data !== undefined) return { data: c.data, fromCache: true, savedAt: c.savedAt };
  if (rejected !== undefined) return { data: rejected, fromCache: false };
  throw lastErr || new Error("Sedang offline dan belum ada data tersimpan. Buka sekali lewat internet lalu tekan “Unduh untuk offline”.");
}

/* ---------- 4. antrean tulis ---------- */
let queueLock = Promise.resolve();
const locked = fn => (queueLock = queueLock.then(fn, fn));

export function enqueue(item, store = { get: cacheGet, set: cacheSet }) {
  return locked(async () => {
    const q = (await store.get(KEY_QUEUE)) || [];
    q.push({ ...clone(item), at: Date.now() });
    await store.set(KEY_QUEUE, q.slice(-QUEUE_MAX));
    return q.length;
  });
}
export const queueSize = async (store = { get: cacheGet }) => ((await store.get(KEY_QUEUE)) || []).length;

// handlers: { stats: async item => void }. Yang gagal dikembalikan ke antrean; jenis tak dikenal dibuang.
export function flushQueue(handlers, store = { get: cacheGet, set: cacheSet }) {
  return locked(async () => {
    const q = (await store.get(KEY_QUEUE)) || [];
    if (!q.length) return { sent: 0, left: 0 };
    const keep = [];
    let sent = 0;
    for (const item of q) {
      const h = handlers[item.type];
      if (!h) continue;
      try { await h(item); sent++; } catch { keep.push(item); }
    }
    await store.set(KEY_QUEUE, keep);
    return { sent, left: keep.length };
  });
}

/* ---------- sesi belum terkirim (daftar id; isi sesi tetap di localStorage) ---------- */
export function getUnsynced(ls = globalThis.localStorage) {
  try { return new Set(JSON.parse(ls.getItem(LS_UNSYNCED) || "[]")); } catch { return new Set(); }
}
function putUnsynced(set, ls) { try { ls.setItem(LS_UNSYNCED, JSON.stringify([...set].slice(-200))); } catch { /* penuh/diblokir */ } }
export function markUnsynced(id, ls = globalThis.localStorage) { const s = getUnsynced(ls); if (s.has(id)) return; s.add(id); putUnsynced(s, ls); }
export function clearUnsynced(id, ls = globalThis.localStorage) { const s = getUnsynced(ls); if (s.delete(id)) putUnsynced(s, ls); }

/* ---------- gambar ---------- */
const IMG_RE = /https:\/\/res\.cloudinary\.com\/[^\s"'()<>\]\\]+/g;
// Kumpulkan semua URL gambar (kolom imageUrl, explanationImages, ![](..) di teks, dst.). variants(url) → daftar URL turunan yang juga dipakai tampilan.
export function collectImageUrls(questions, variants = u => [u]) {
  const out = new Set();
  const visit = v => {
    if (typeof v === "string") { const m = v.match(IMG_RE); if (m) m.forEach(u => variants(u).forEach(x => out.add(x))); }
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  visit(questions);
  return [...out];
}

/* ---------- 2 & 5. service worker + unduh ---------- */
const swState = { reg: null, waiters: new Map(), seq: 0 };

export async function registerSW({ onUpdate } = {}) {
  if (!("serviceWorker" in navigator)) return null;
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return null;
  if (new URLSearchParams(location.search).has("preview")) return null; // pratinjau admin tidak perlu
  try {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("message", e => {
      const d = e.data || {};
      if (d.source !== "iris-sw") return;
      const w = swState.waiters.get(d.id);
      if (w && d.type === "images-done") { swState.waiters.delete(d.id); w(d); }
    });
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) onUpdate?.(); });
    swState.reg = await navigator.serviceWorker.register("sw.js");
    navigator.serviceWorker.ready.then(() => setTimeout(warmExternal, 3000)).catch(() => {});
    return swState.reg;
  } catch (e) {
    console.warn("Service worker tidak aktif:", e.message);
    return null;
  }
}

// Simpan semua pustaka/font yang SUDAH dimuat halaman ini (termasuk rantai impor Firebase) ke cache SW.
async function warmExternal() {
  try {
    if (!navigator.serviceWorker?.controller || !(await isReachable())) return;
    const urls = performance.getEntriesByType("resource").map(r => r.name).filter(u => /^https:\/\/(www\.gstatic\.com|fonts\.gstatic\.com|fonts\.googleapis\.com|cdnjs\.cloudflare\.com|cdn\.tailwindcss\.com)\//.test(u));
    if (urls.length) navigator.serviceWorker.controller.postMessage({ type: "warm-external", urls: [...new Set(urls)] });
  } catch { /* abaikan */ }
}

function cacheImagesViaSW(urls) {
  const ctl = navigator.serviceWorker?.controller;
  if (!ctl || !urls.length) return Promise.resolve({ ok: 0, fail: urls.length });
  const id = ++swState.seq;
  return withTimeout(new Promise(res => { swState.waiters.set(id, res); ctl.postMessage({ type: "cache-images", id, urls }); }), 180000, "gambar terlalu lama").catch(() => ({ ok: 0, fail: urls.length }));
}

export async function getOfflineInfo() { return (await cacheGet(KEY_INFO)) || null; }

// Unduh semua modul aktif + gambarnya. loadQuestions(mod) → array soal (memakai cache IndexedDB yang sama dengan aplikasi).
export async function downloadAll({ modules, loadQuestions, variants, onProgress = () => {} }) {
  const mods = (modules || []).filter(m => (m.status || "active") === "active");
  if (!mods.length) throw new Error("Belum ada modul yang bisa diunduh.");
  if (!(await isReachable({ maxAge: 0 }))) throw new Error("Server belum terjangkau. Hubungkan ke hotspot / jaringan lain dulu, lalu coba lagi.");
  try { await navigator.storage?.persist?.(); } catch { /* abaikan */ }

  let questions = 0;
  const images = new Set(); // semua varian URL yang dipakai tampilan
  const baseImages = new Set(); // gambar unik (untuk laporan ke pengguna)
  for (let i = 0; i < mods.length; i++) {
    onProgress({ phase: "soal", done: i, total: mods.length, title: mods[i].title });
    const qs = await loadQuestions(mods[i]);
    questions += qs.length;
    collectImageUrls(qs, variants).forEach(u => images.add(u));
    collectImageUrls(qs).forEach(u => baseImages.add(u));
  }
  const list = [...images];
  let ok = 0, fail = 0;
  const CHUNK = 60;
  for (let i = 0; i < list.length; i += CHUNK) {
    onProgress({ phase: "gambar", done: i, total: list.length });
    const r = await cacheImagesViaSW(list.slice(i, i + CHUNK));
    ok += r.ok; fail += r.fail;
  }
  await warmExternal();
  const info = { savedAt: Date.now(), modules: mods.length, questions, images: baseImages.size, imagesFailed: fail ? Math.max(1, Math.round(fail / Math.max(1, list.length / Math.max(1, baseImages.size)))) : 0 };
  await cacheSet(KEY_INFO, info);
  onProgress({ phase: "selesai", done: 1, total: 1 });
  return info;
}

/* ---------- sinkron otomatis ---------- */
export function startAutoSync(run, { every = 45000 } = {}) {
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden) return;
    busy = true;
    try { await run(); } catch { /* coba lagi nanti */ } finally { busy = false; }
  };
  window.addEventListener("online", tick);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  setInterval(tick, every);
  setTimeout(tick, 2500);
  return tick;
}

/* ---------- tampilan ---------- */
const fmtDate = ms => { try { return new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function initOfflineUI({ el, getModules, loadQuestions, variants, toast = () => {}, pendingCount = async () => 0 }) {
  if (!el) return { refresh() {} };
  const st = { downloading: false, progress: "" };
  async function refresh() {
    const info = await getOfflineInfo();
    const reach = lastKnownReach();
    const pending = await pendingCount();
    const dot = reach === false ? "bg-amber-500" : reach ? "bg-emerald-500" : "bg-slate-400";
    const label = reach === false ? "Offline — memakai data tersimpan" : reach ? "Tersambung ke server" : "Memeriksa koneksi…";
    const saved = info ? `Tersimpan offline: ${info.modules} modul · ${info.questions} soal · ${info.images} gambar (${esc(fmtDate(info.savedAt))})` : "Belum ada yang diunduh untuk offline.";
    el.innerHTML = `
      <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs">
        <div class="flex-1 min-w-0">
          <p class="font-bold flex items-center gap-2"><span class="inline-block w-2 h-2 rounded-full ${dot}"></span>${label}${pending ? ` <span class="font-semibold text-amber-600 dark:text-amber-400">· ${pending} data menunggu dikirim</span>` : ""}</p>
          <p class="mt-0.5 text-slate-500 dark:text-slate-400">${st.downloading ? esc(st.progress) : saved}</p>
        </div>
        <button id="offlineDlBtn" type="button" ${st.downloading ? "disabled" : ""} class="shrink-0 px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-bold">
          <i class="fa-solid ${st.downloading ? "fa-spinner fa-spin" : "fa-download"} mr-1.5"></i>${st.downloading ? "Mengunduh…" : info ? "Perbarui unduhan offline" : "Unduh untuk offline"}
        </button>
      </div>`;
    el.querySelector("#offlineDlBtn")?.addEventListener("click", download);
  }
  async function download() {
    if (st.downloading) return;
    st.downloading = true;
    st.progress = "Memulai…";
    refresh();
    try {
      const info = await downloadAll({
        modules: getModules(),
        loadQuestions,
        variants,
        onProgress: p => {
          st.progress = p.phase === "soal" ? `Mengunduh soal ${p.done + 1}/${p.total}: ${p.title || ""}` : p.phase === "gambar" ? `Mengunduh gambar ${p.done}/${p.total}…` : "Menyelesaikan…";
          refresh();
        }
      });
      toast(`Siap offline: ${info.questions} soal${info.imagesFailed ? `, ${info.imagesFailed} gambar gagal (coba lagi nanti)` : ""}.`, info.imagesFailed ? "warn" : "success");
    } catch (e) {
      toast(e.message || "Gagal mengunduh.", "error");
    } finally {
      st.downloading = false;
      refresh();
    }
  }
  onReachChange(refresh);
  refresh();
  return { refresh };
}
