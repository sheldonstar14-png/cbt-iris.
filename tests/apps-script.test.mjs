import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const ctx = vm.createContext({ Logger: { log() {} } });
vm.runInContext(fs.readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);

const doc = { name: "projects/p/databases/(default)/documents/reports/abc", fields: {
  questionId: { stringValue: "q1" }, notified: { booleanValue: false },
  createdAtMs: { integerValue: "123" }, tags: { arrayValue: { values: [{ stringValue: "x" }] } } } };
const r = ctx.parseFsDoc(doc);
assert.equal(r.id, "abc"); assert.equal(r.questionId, "q1"); assert.equal(r.notified, false);
assert.equal(r.createdAtMs, 123); assert.deepEqual(JSON.parse(JSON.stringify(r.tags)), ["x"]);

const groups = ctx.groupReportsByQuestion([
  { id: "1", questionId: "qA", questionPreview: "A?", description: "<b>salah</b>" },
  { id: "2", questionId: "qB", questionPreview: "B?" },
  { id: "3", questionId: "qA", questionPreview: "A?" }
]);
assert.equal(groups.length, 2); assert.equal(groups[0].questionId, "qA"); assert.equal(groups[0].items.length, 2);
const mail = ctx.buildEmail(groups, "https://x.web.app");
assert.match(mail.subject, /3 laporan.*2 soal/);
assert.ok(!mail.html.includes("<b>salah</b>")); // di-escape
assert.ok(mail.html.includes("&lt;b&gt;salah"));
assert.ok(mail.html.includes("https://x.web.app/admin.html"));
console.log("apps-script tests OK");
