import assert from "node:assert/strict";
import { parseWithReport, IRIS_TEMPLATE_TEXT } from "../js/question-parser.js";
import { localizeQuestion, hasEnglish, topicName } from "../js/qlang.js";

const txt = `---
Topik: Anemia
Soal: Anemia megaloblastik disebabkan oleh...
A: Defisiensi besi
B: Defisiensi B12
Kunci: B
Pembahasan: B12 diperlukan untuk sintesis DNA.
Penjelasan A: SALAH. Itu mikrositik.
Penjelasan B: BENAR. Sintesis DNA terganggu.
Topik EN: Anemia
Soal EN: Megaloblastic anemia is caused by...
A EN: Iron deficiency
B EN: Vitamin B12 deficiency
Pembahasan EN: B12 is needed for DNA synthesis.
lanjutan baris kedua
Penjelasan A EN: WRONG. That one is microcytic.
Penjelasan B EN: CORRECT. DNA synthesis is impaired.
Mnemonic EN: Mega = DNA
---
Topik: Lain
Soal: Tanpa terjemahan
A: x
B: y
Kunci: A
`;
const r = parseWithReport(txt, "cbt", "Umum");
assert.equal(r.items.length, 2, JSON.stringify(r.issues));
const [a, b] = r.items;
assert.equal(a.correctAnswers[0], "B");
assert.equal(a.question, "Anemia megaloblastik disebabkan oleh...");
assert.equal(a.en.question, "Megaloblastic anemia is caused by...");
assert.equal(a.en.options.B, "Vitamin B12 deficiency");
assert.match(a.en.explanation, /DNA synthesis\.\nlanjutan baris kedua/);
assert.match(a.en.explanation, /Explanation of each option:\nA\. WRONG/);
assert.equal(a.en.mnemonic, "Mega = DNA");
assert.equal(b.en, undefined, "tanpa EN → tidak ada objek en");
assert.match(a.explanation, /Penjelasan tiap opsi/, "bagian Indonesia tidak berubah");

// localize
assert.ok(hasEnglish(a)); assert.ok(!hasEnglish(b));
const id = localizeQuestion(a, "id"); assert.equal(id, a);
const en = localizeQuestion(a, "en");
assert.equal(en.question, "Megaloblastic anemia is caused by...");
assert.equal(en.options.A, "Iron deficiency");
assert.deepEqual(en.correctAnswers, a.correctAnswers, "kunci tidak berubah");
assert.equal(en.topic, a.topic, "topic tetap kunci filter");
assert.equal(topicName(en), "Anemia");
assert.equal(localizeQuestion(b, "en"), b, "tanpa terjemahan → tetap Indonesia");
// fallback sebagian
const part = localizeQuestion({ ...a, en: { question: "Only Q" } }, "en");
assert.equal(part.question, "Only Q"); assert.equal(part.options.A, "Defisiensi besi"); assert.equal(part.explanation, a.explanation);

// template tetap valid
const t = parseWithReport(IRIS_TEMPLATE_TEXT, "cbt", "Umum");
assert.ok(t.items.length >= 3 && t.items[0].en.question);
console.log("lang.test.mjs OK");
