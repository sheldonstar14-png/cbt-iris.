import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withTimeout, fetchWithFallback, enqueue, flushQueue, queueSize, getUnsynced, markUnsynced, clearUnsynced, collectImageUrls } from "../js/offline.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

// --- daftar SHELL di sw.js harus mencakup semua berkas lokal yang dimuat halaman utama ---
const swSrc = read("sw.js");
const shell = new Set([...swSrc.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]));
const need = new Set(["index.html"]);
const html = read("index.html");
for (const m of html.matchAll(/\s(?:src|href)="((?!https?:|#|mailto:)[^"]+)"/g)) if (!m[1].endsWith("admin.html") && !m[1].startsWith("setup")) need.add(m[1]);
const seen = new Set();
const walk = f => {
  if (seen.has(f)) return; seen.add(f); need.add(f);
  for (const m of read(f).matchAll(/from\s+"(\.\/[^"]+)"|import\s+"(\.\/[^"]+)"/g)) walk(path.posix.join(path.posix.dirname(f), m[1] || m[2]));
};
walk("js/app.js");
for (const f of need) if (f !== "index.html") assert.ok(shell.has(f), `SHELL sw.js belum memuat: ${f}`);
for (const f of shell) if (f !== "./") assert.ok(fs.existsSync(path.join(root, f)), `berkas di SHELL tidak ada: ${f}`);
assert.ok(shell.has("index.html") && shell.has("./"));
// Firestore & Auth tidak boleh ikut dicache
assert.ok(!/firestore\.googleapis|identitytoolkit|securetoken/.test(swSrc.match(/const EXT_HOSTS[\s\S]*?\]\);/)[0]));

// --- withTimeout ---
assert.equal(await withTimeout(Promise.resolve(5), 50), 5);
await assert.rejects(withTimeout(new Promise(() => {}), 20), /timeout/);

// --- fetchWithFallback ---
const mem = () => { const m = new Map(); return { get: async k => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), m }; };
{
  const store = mem();
  const online = async () => true, offline = async () => false;
  const r1 = await fetchWithFallback(async () => ({ pub: { a: 1 }, mods: [{ id: "x" }] }), "k", { store, reachable: online });
  assert.equal(r1.fromCache, false);
  assert.deepEqual(store.m.get("k").data.mods, [{ id: "x" }], "salinan tersimpan");
  let called = 0;
  const r2 = await fetchWithFallback(async () => { called++; return 1; }, "k", { store, reachable: offline });
  assert.equal(called, 0, "offline: server tidak dipanggil");
  assert.equal(r2.fromCache, true);
  assert.deepEqual(r2.data.mods, [{ id: "x" }]);
  const r3 = await fetchWithFallback(async () => { throw new Error("boom"); }, "k", { store, reachable: online });
  assert.equal(r3.fromCache, true, "server gagal → salinan lama");
  await assert.rejects(fetchWithFallback(async () => { throw new Error("boom"); }, "kosong", { store, reachable: online }), /boom/);
  await assert.rejects(fetchWithFallback(async () => 1, "kosong", { store, reachable: offline }), /offline/i);
  // jawaban kosong dari server tidak boleh menimpa salinan yang baik
  const empty = d => d.mods.length > 0;
  const r5 = await fetchWithFallback(async () => ({ pub: {}, mods: [] }), "k", { store, reachable: online, accept: empty });
  assert.equal(r5.fromCache, true);
  assert.deepEqual(store.m.get("k").data.mods, [{ id: "x" }]);
  const r6 = await fetchWithFallback(async () => ({ pub: {}, mods: [] }), "baru", { store, reachable: online, accept: empty });
  assert.equal(r6.fromCache, false, "tanpa salinan, jawaban kosong tetap dipakai (situs baru)");
  const r4 = await fetchWithFallback(() => new Promise(() => {}), "k", { store, reachable: online, timeout: 20 });
  assert.equal(r4.fromCache, true, "server menggantung → salinan lama");
}

// --- antrean ---
{
  const store = mem();
  await Promise.all([1, 2, 3].map(i => enqueue({ type: "stats", moduleId: "m" + i, entries: [] }, store)));
  assert.equal(await queueSize(store), 3, "tulis bersamaan tidak saling menimpa");
  const sent = [];
  const res = await flushQueue({ stats: async it => { if (it.moduleId === "m2") throw new Error("x"); sent.push(it.moduleId); } }, store);
  assert.deepEqual(sent, ["m1", "m3"]);
  assert.deepEqual(res, { sent: 2, left: 1 });
  assert.equal(await queueSize(store), 1, "yang gagal tetap di antrean");
  await flushQueue({ stats: async () => {} }, store);
  assert.equal(await queueSize(store), 0);
  await flushQueue({}, store); // jenis tak dikenal tidak membuat error
  for (let i = 0; i < 350; i++) await enqueue({ type: "stats", moduleId: "z" + i }, store);
  assert.equal(await queueSize(store), 300, "antrean dibatasi");
}

// --- sesi belum terkirim ---
{
  const ls = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } };
  markUnsynced("a", ls); markUnsynced("b", ls); markUnsynced("a", ls);
  assert.deepEqual([...getUnsynced(ls)], ["a", "b"]);
  clearUnsynced("a", ls);
  assert.deepEqual([...getUnsynced(ls)], ["b"]);
  assert.deepEqual([...getUnsynced({ getItem() { throw new Error("blok"); } })], []);
}

// --- pengumpul URL gambar ---
{
  const u1 = "https://res.cloudinary.com/demo/image/upload/v1/a.jpg";
  const u2 = "https://res.cloudinary.com/demo/image/upload/v1/b.png";
  const u3 = "https://res.cloudinary.com/demo/image/upload/v1/c.webp";
  const qs = [
    { id: 1, imageUrl: u1, explanationImages: [{ url: u2, caption: "x" }], explanation: `lihat ![gb](${u3}) ya` },
    { id: 2, imageUrl: u1, options: { A: "tanpa gambar", B: "https://contoh.com/bukan-cloudinary.jpg" } }
  ];
  assert.deepEqual(collectImageUrls(qs).sort(), [u1, u2, u3].sort(), "markdown, array, duplikat, dan non-Cloudinary ditangani");
  assert.equal(collectImageUrls(qs, u => [u, u + "?v"]).length, 6);
  assert.deepEqual(collectImageUrls([]), []);
}
console.log("offline.test.mjs OK");
