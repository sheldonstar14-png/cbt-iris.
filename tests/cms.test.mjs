import assert from "node:assert/strict";
import { DEFAULT_CMS, mergeCms, normalizeCms, mdLite, safeUrl, getPath, tierFor } from "../js/cms.js";

// --- bawaan: situs lama (tanpa cms tersimpan) tampil persis seperti sebelumnya ---
const d = mergeCms(null);
assert.equal(d.brand.siteName, "CBT Iris");
assert.equal(d.texts.startBtn, "Mulai Latihan Baru");
assert.equal(d.session.defaultMode, "instant");
assert.equal(d.session.gamification.defaultOn, false, "bawaan gamifikasi = Bebas");
assert.equal(d.session.gamification.maxEnergy, 100);
assert.equal(d.session.secondsPerQuestion, 60);
assert.deepEqual(d.results.tiers.map(t => t.min), [80, 65, 0]);
assert.equal(d.report.categories.length, 6);
assert.notEqual(mergeCms(null), DEFAULT_CMS, "hasil adalah salinan");
assert.equal(mergeCms(undefined).theme.primary, "#2563eb");

// --- merge: nilai tersimpan menimpa; kunci baru di versi mendatang tetap terisi bawaan ---
const m = mergeCms({ brand: { siteName: "Iris FK" }, texts: { startBtn: "Gas!" }, theme: { primary: "#7c3aed" } });
assert.equal(m.brand.siteName, "Iris FK");
assert.equal(m.brand.tagline, DEFAULT_CMS.brand.tagline, "kunci yang tidak disimpan → bawaan");
assert.equal(m.texts.startBtn, "Gas!");
assert.equal(m.texts.homeBtn, DEFAULT_CMS.texts.homeBtn);
assert.equal(m.theme.accent, "#0d9488");
// tipe salah diabaikan (angka tidak boleh menimpa teks)
assert.equal(mergeCms({ brand: { siteName: 123 } }).brand.siteName, "CBT Iris");
assert.equal(mergeCms({ texts: null }).texts.startBtn, "Mulai Latihan Baru");
// array diganti utuh
assert.deepEqual(mergeCms({ guide: { items: ["satu"] } }).guide.items, ["satu"]);

// --- normalisasi: nilai merusak diperbaiki ---
const bad = mergeCms({
  session: { modes: [{ id: "instant", enabled: false }, { id: "exam", enabled: false }], defaultMode: "exam", gamification: { maxEnergy: -5, streakSize: 0, wrongPenalty: "abc", hintCost: 99999 }, secondsPerQuestion: 0 },
  features: { syncMinutes: 0 }
});
assert.ok(bad.session.modes.some(x => x.enabled), "minimal satu mode aktif");
assert.ok(bad.session.modes.find(x => x.id === bad.session.defaultMode).enabled, "mode bawaan harus aktif");
assert.equal(bad.session.gamification.maxEnergy, 10);
assert.equal(bad.session.gamification.streakSize, 1);
assert.equal(bad.session.gamification.wrongPenalty, 10, "bukan angka → bawaan");
assert.equal(bad.session.gamification.hintCost, 1000);
assert.equal(bad.session.secondsPerQuestion, 5);
assert.equal(bad.features.syncMinutes, 1);
// mode tak dikenal dibuang, mode yang hilang dilengkapi
assert.deepEqual(mergeCms({ session: { modes: [{ id: "ngawur", label: "x", enabled: true }, { id: "exam", label: "Tes", enabled: true }] } }).session.modes.map(x => x.id).sort(), ["exam", "instant"]);
assert.equal(mergeCms({ session: { modes: [{ id: "exam", label: "Tes", enabled: true }] } }).session.modes.find(x => x.id === "exam").label, "Tes");

// --- tingkat hasil: urut menurun, selalu ada tingkat 0 ---
const t = mergeCms({ results: { tiers: [{ min: 50, label: "Cukup", tone: "amber" }, { min: 90, label: "Hebat", tone: "wow" }] } });
assert.deepEqual(t.results.tiers.map(x => x.min), [90, 50, 0]);
assert.equal(t.results.tiers[0].tone, "slate", "tone tak dikenal → slate");
assert.equal(tierFor(t, 95).label, "Hebat");
assert.equal(tierFor(t, 50).label, "Cukup");
assert.equal(tierFor(t, 10).label, DEFAULT_CMS.results.tiers[2].label);
assert.equal(tierFor(d, 80).label, "Sangat Memuaskan (Grade A)");
assert.equal(tierFor(d, 79).label, "Lulus — Tingkatkan Lagi");
assert.equal(tierFor(d, 64).label, "Perlu Pengulangan Materi");
assert.equal(tierFor(d, 0).label, "Perlu Pengulangan Materi");

// --- mata kuliah & tautan disaring ---
const c = mergeCms({
  courses: [{ id: "a", name: "Farmako", color: "merah" }, { id: "", name: "x" }, null, { id: "b", name: "PA", icon: "fa-skull", color: "#112233" }],
  links: [{ label: "IG", url: "javascript:alert(1)" }, { label: "Web", url: "https://x.id" }, { label: "Surel", url: "mailto:a@b.c" }]
});
assert.deepEqual(c.courses.map(x => x.id), ["a", "b"]);
assert.equal(c.courses[0].color, "#2563eb", "warna tidak valid → bawaan");
assert.equal(c.courses[0].icon, "fa-book-medical");
assert.deepEqual(c.links.map(x => x.label), ["Web", "Surel"], "javascript: ditolak");
assert.equal(mergeCms({ report: { categories: [] } }).report.categories.length, 6, "kategori tidak boleh kosong");
assert.deepEqual(mergeCms({ report: { categories: [" A ", "", "B"] } }).report.categories, ["A", "B"]);

// --- keamanan teks ---
assert.equal(safeUrl("javascript:alert(1)"), "");
assert.equal(safeUrl("data:text/html,x"), "");
assert.equal(safeUrl(" https://a.b/c "), "https://a.b/c");
assert.equal(safeUrl(""), "");
assert.equal(mdLite("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
assert.equal(mdLite("**tebal** dan *miring* dan `kode`"), "<b>tebal</b> dan <i>miring</i> dan <code>kode</code>");
assert.match(mdLite("[IG](https://ig.com/x)"), /<a href="https:\/\/ig\.com\/x" target="_blank" rel="noopener noreferrer"/);
assert.equal(mdLite("[x](javascript:alert(1))"), "[x](javascript:alert(1))", "tautan javascript: tidak diubah menjadi <a>");
assert.ok(!mdLite('[x](https://a.b" onclick="alert(1))').includes('onclick="'), "tanda kutip di-escape");
assert.equal(getPath({ a: { b: 1 } }, "a.b"), 1);
assert.equal(getPath({ a: null }, "a.b.c"), undefined);

// --- setiap kunci teks bawaan dipakai di index.html atau app.js (tidak ada kunci yatim) ---
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const orphans = Object.keys(DEFAULT_CMS.texts).filter(k => !html.includes(`texts.${k}"`) && !html.includes(`texts.${k};`) && !new RegExp(`\\bt\\(\\s*["']${k}["']`).test(app));
assert.deepEqual(orphans, [], "kunci teks yang tidak dipakai di mana pun: " + orphans.join(", "));
// sebaliknya: setiap data-cms di HTML menunjuk kunci yang ada
const used = [...html.matchAll(/data-cms(?:-html|-show|-src)?="([\w.]+)"/g)].map(x => x[1]);
used.forEach(p => assert.notEqual(getPath(DEFAULT_CMS, p), undefined, "data-cms menunjuk kunci yang tidak ada: " + p));
[...html.matchAll(/data-cms-attr="([^"]+)"/g)].forEach(x => x[1].split(";").forEach(pair => assert.notEqual(getPath(DEFAULT_CMS, pair.split(":")[1]), undefined, "data-cms-attr: " + pair)));
console.log("cms.test.mjs OK");
