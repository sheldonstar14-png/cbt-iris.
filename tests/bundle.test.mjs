import assert from "node:assert/strict";
import { chunkQuestions, joinParts, catalogEntry, planPublish, sameCatalog, slimQuestion, byModuleOrder, byteLen, partId } from "../js/bundle.js";

// --- slim: buang field internal ---
const q = { id: "a", question: "Q?", _line: 3, updated_at: { seconds: 1 }, module_id: "m", createdBy: "x@y", options: { A: "1" } };
assert.deepEqual(slimQuestion(q), { id: "a", question: "Q?", options: { A: "1" } });

// --- chunk: soal kecil = 1 bagian; soal besar dipecah dan bisa digabung lagi tanpa kehilangan urutan ---
const small = Array.from({ length: 5 }, (_, i) => ({ id: "q" + i, question: "soal " + i }));
assert.equal(chunkQuestions(small).length, 1);
const big = Array.from({ length: 40 }, (_, i) => ({ id: "q" + i, question: "x".repeat(900) + i, order: i }));
const parts = chunkQuestions(big, 10_000);
assert.ok(parts.length > 3, "harus terpecah");
parts.forEach(p => assert.ok(byteLen(p) <= 10_000 + 100, "tiap bagian ≤ batas"));
const docs = parts.map((json, i) => ({ i, n: parts.length, version: 7, json }));
const joined = joinParts(docs, parts.length);
assert.equal(joined.version, 7);
assert.deepEqual(joined.questions.map(x => x.id), big.map(x => x.id), "urutan tetap");
// karakter multibyte dihitung per byte
assert.ok(byteLen("é—é") > "é—é".length);
assert.equal(chunkQuestions([]).length, 1, "modul kosong tetap menghasilkan 1 bagian");
assert.deepEqual(joinParts([{ i: 0, version: 1, json: "[]" }], 1).questions, []);

// --- join: bagian hilang / versi tidak seragam / JSON rusak → null ---
assert.equal(joinParts(docs.slice(1), parts.length), null);
assert.equal(joinParts(docs.map((d, i) => (i === 1 ? { ...d, version: 8 } : d)), parts.length), null);
assert.equal(joinParts([{ i: 0, version: 1, json: "{rusak" }], 1), null);
assert.equal(joinParts([null], 1), null);
assert.equal(partId("mod_x", 2), "mod_x__2");

// --- katalog ---
const m = { id: "m1", title: "Farmako", type: "cbt", status: "active", questionCount: 12, version: 4, order: 2, courseId: "mk1", topicOrder: ["A", "B"], createdAtMs: 5, secret: "x" };
const e = catalogEntry(m, 2);
assert.equal(e.bundleParts, 2);
assert.equal(e.courseId, "mk1");
assert.deepEqual(e.topicOrder, ["A", "B"]);
assert.equal("secret" in e, false);
assert.equal(catalogEntry({ id: "z" }, 0).title, "Modul");
assert.equal(catalogEntry({ id: "z", order: "abc" }, 0).order, null);

// --- urutan modul: order dulu, lalu tanggal; tanpa order di belakang ---
const mods = [{ id: "c", createdAtMs: 1 }, { id: "b", order: 2, createdAtMs: 9 }, { id: "a", order: 1, createdAtMs: 8 }, { id: "d", createdAtMs: 0 }];
assert.deepEqual(mods.sort(byModuleOrder).map(x => x.id), ["a", "b", "d", "c"]);

// --- rencana penerbitan: hanya modul yang versinya berubah dibundel ulang ---
const live = [
  { id: "m1", status: "active", version: 3 },
  { id: "m2", status: "upcoming", version: 1 },
  { id: "m3", status: "draft", version: 1 },
  { id: "m4", status: "archived", version: 1 },
  { id: "m5", version: 2 } // tanpa status = aktif
];
const old = [
  { id: "m1", version: 3, bundleParts: 1 }, // sama → pakai ulang
  { id: "m2", version: 0, bundleParts: 1 }, // versi beda → bundel ulang
  { id: "m4", version: 1, bundleParts: 1 }, // sekarang diarsipkan → hapus
  { id: "gone", version: 1, bundleParts: 2 }, // modul dihapus
  { id: "m5", version: 2, bundleParts: 0 } // belum punya bundel → bundel ulang
];
const plan = planPublish(live, old);
assert.deepEqual(plan.rebuild.sort(), ["m2", "m5"]);
assert.deepEqual(plan.keep, ["m1"]);
assert.deepEqual(plan.drop.sort(), ["gone", "m4"]);
assert.equal(planPublish(live, old, { force: true }).rebuild.length, 3, "force membundel ulang semua modul aktif");
assert.deepEqual(planPublish([], []).rebuild, []);
assert.equal(planPublish([{ id: "n", status: "active", version: null }], [{ id: "n", version: null, bundleParts: 1 }]).rebuild.length, 0, "versi null = null → sama");

assert.ok(sameCatalog([e], [catalogEntry(m, 2)]));
assert.ok(!sameCatalog([e], [catalogEntry({ ...m, title: "Lain" }, 2)]));
assert.ok(sameCatalog(undefined, []));
console.log("bundle.test.mjs OK");
