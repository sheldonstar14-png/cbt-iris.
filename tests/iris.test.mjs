import assert from "node:assert/strict";
import { parseWithReport, validateDraft, IRIS_TEMPLATE_TEXT, dedupeKey, isIrisFormat } from "../js/question-parser.js";

// Template resmi harus terparse tanpa error: 2 CBT + 1 praktikum
const t = parseWithReport(IRIS_TEMPLATE_TEXT);
assert.equal(t.format, "iris");
assert.equal(t.items.length, 3, "template = 3 soal");
t.items.forEach(q => assert.equal(validateDraft(q).errors.length, 0, JSON.stringify(q)));
assert.deepEqual(t.items[0].correctAnswers, ["A"]);
assert.deepEqual(t.items[1].correctAnswers, ["A", "C"]);
assert.equal(t.items[1].isMultiple, true);
assert.equal(t.items[0].source, "Kuliah Farmakologi, Blok 3");
assert.match(t.items[0].note, /lingkaran hijau/);
assert.match(t.items[0].explanation, /Penjelasan tiap opsi/);
assert.equal(t.items[2].engineType, "praktikum");
assert.equal(t.items[2].praktikumSlots.length, 3);
assert.equal(t.items[2].praktikumSlots[2].matchMode, "keyword");
assert.deepEqual(t.items[2].praktikumSlots[0].acceptedAnswers, ["Plasmodium falciparum", "P. falciparum"]);
assert.ok(t.items.every(q => q._line > 0));

// Tanpa pemisah ---, "Soal:" kedua memulai soal baru; baris lanjutan menempel ke label sebelumnya
const noSep = `Soal: Satu
dua baris
A: x
B: y
Kunci: B
Soal: Kedua
A: p
B: q
Kunci: A`;
const r2 = parseWithReport(noSep);
assert.equal(r2.items.length, 2);
assert.match(r2.items[0].question, /Satu\ndua baris/);

// Kesalahan: kunci tidak ada di opsi → error dengan nomor baris
const bad = parseWithReport(`---\nSoal: Tes\nA: x\nB: y\nKunci: D\n---\nTopik: tanpa soal\nKunci: A\nbaris liar tanpa label`);
assert.ok(bad.items.some(q => validateDraft(q).errors.length));
assert.ok(bad.issues.length >= 1 && bad.issues.every(i => typeof i.line === "number"));

// Alias lama: Buzzword/Pitfall masuk ke Catatan
const legacy = parseWithReport(`Soal: S\nA: a\nB: b\nKunci: A\nBuzzword: kata1, kata2\nPitfall: jebakan`);
assert.match(legacy.items[0].note, /Kata kunci: kata1, kata2/);
assert.match(legacy.items[0].note, /Pitfall: jebakan/);

// JSON tetap jalan & dedupe
const j = parseWithReport(JSON.stringify([{ question: "Apa itu X?", options: { A: "a", B: "b" }, correctAnswers: ["A"], source: "buku" }]));
assert.equal(j.format, "json"); assert.equal(j.items[0].source, "buku");
assert.equal(dedupeKey({ question: "Apa itu X?" }), dedupeKey({ question: " apa  itu x ?? " }));
assert.ok(isIrisFormat(IRIS_TEMPLATE_TEXT));
console.log("iris tests OK");
