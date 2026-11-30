import assert from "node:assert/strict";
import { evaluateCBT, getAnswerKeys, getOptions, getNote } from "../js/engine-cbt.js";
import { evaluatePraktikum, getPraktikumSlots } from "../js/engine-praktikum.js";
import { parseRawTextToQuestions, validateDraft } from "../js/question-parser.js";

const single = { options:{A:"x",B:"y"}, correctAnswers:["B"] };
assert.equal(evaluateCBT(single,["B"]).status,"correct");
assert.equal(evaluateCBT(single,["A"]).status,"wrong");
const multi = { correctAnswers:["A","C"] };
assert.equal(evaluateCBT(multi,["A","C"]).status,"correct");
let r = evaluateCBT(multi,["A"]); assert.equal(r.status,"partial"); assert.equal(r.score,0.5);
r = evaluateCBT(multi,["A","B"]); assert.equal(r.score,0); assert.equal(r.status,"wrong");
assert.deepEqual(getAnswerKeys({answer_key:"b, d"}),["B","D"]);
assert.deepEqual(getAnswerKeys({correctAnswers:[], correctAnswer:"C"}),["C"]);
assert.deepEqual(getOptions({options:["a","b"]}),{A:"a",B:"b"});
assert.equal(getNote({buzzword:"x, y"}),"x, y"); assert.equal(getNote({note:"n"}),"n");

const prak = { praktikumSlots:[
  {label:"Spesies",acceptedAnswers:["Plasmodium falciparum","P. falciparum"]},
  {label:"Stadium",acceptedAnswers:["Trofozoit cincin","ring"]},
  {label:"Ciri",matchMode:"keyword",acceptedAnswers:["banana","gametosit"]} ]};
r = evaluatePraktikum(prak,["plasmodium falciparum","trofozoit cincin","bentuk seperti banana"]);
assert.equal(r.status,"correct");
r = evaluatePraktikum(prak,["Plasmodim falciparum","ring","tidak tahu"]);
assert.equal(r.slotResults[0].isCorrect,true); assert.equal(r.status,"partial"); assert.ok(Math.abs(r.score-2/3)<1e-9);
assert.equal(evaluatePraktikum(prak,["","",""]).status,"wrong");
assert.equal(evaluatePraktikum({acceptedAnswers:["Taenia"]},["taenia"]).status,"correct");
assert.equal(getPraktikumSlots({fields:[{label:"A",accepted_answers:["x"]}]})[0].acceptedAnswers[0],"x");

let qs = parseRawTextToQuestions(JSON.stringify([
  {question:"Q1",options:{A:"a",B:"b",C:"c",D:"d",E:"e"},answer:"C",imageUrl:"https://x/y.png",explanation:"ok"},
  {question:"Q2",options:["a","b"],correctAnswers:["A","B"]},
]),"cbt","Topik");
assert.equal(qs.length,2); assert.equal(qs[0].correctAnswers[0],"C"); assert.equal(qs[0].imageUrl,"https://x/y.png");
assert.equal(qs[1].isMultiple,true); assert.equal(validateDraft(qs[0]).errors.length,0);

qs = parseRawTextToQuestions(`const soal = [ {question:'JS', options:{A:'1',B:'2'}, answer:'B'} ];`,"cbt","T");
assert.equal(qs.length,1); assert.equal(qs[0].correctAnswers[0],"B");

const txt = `1. Seorang pria 45 tahun datang dengan nyeri dada.
Gambar: https://res.cloudinary.com/x/ekg.png
A. Infark miokard
akut
B. Angina stabil
C. Perikarditis
Kunci: A
Pembahasan: ST elevasi.
Lead V1-V4.
Mnemonic: STEMI

2. Obat pilihan hipertensi pada kehamilan?
A. Metildopa
B. Captopril
Jawaban: A, B
`;
qs = parseRawTextToQuestions(txt,"cbt","Kardio");
assert.equal(qs.length,2);
assert.equal(qs[0].options.A,"Infark miokard akut");
assert.equal(qs[0].question,"Seorang pria 45 tahun datang dengan nyeri dada.");
assert.equal(qs[0].imageUrl,"https://res.cloudinary.com/x/ekg.png");
assert.match(qs[0].explanation,/Lead V1-V4/);
assert.deepEqual(qs[1].correctAnswers,["A","B"]);
assert.equal(validateDraft(qs[0]).errors.length,0);

let bad = parseRawTextToQuestions(JSON.stringify([{question:"Q",options:{A:"a",B:"b"},answer:"E"}]),"cbt");
assert.ok(validateDraft(bad[0]).errors.length>0);
bad = parseRawTextToQuestions(JSON.stringify([{question:"Q",options:{A:"a",B:"b"}}]),"cbt");
assert.ok(validateDraft(bad[0]).errors.length>0);

qs = parseRawTextToQuestions(`1. Identifikasi preparat berikut
Gambar: https://x/p.jpg
Jawaban: Plasmodium falciparum|P. falciparum; Trofozoit; banana|gametosit`,"praktikum","Parasit","3col");
assert.equal(qs.length,1); assert.equal(qs[0].praktikumSlots.length,3); assert.equal(qs[0].praktikumSlots[2].matchMode,"keyword");
assert.equal(validateDraft(qs[0]).errors.length,0);
qs = parseRawTextToQuestions(JSON.stringify([{question:"?",praktikumSlots:[{label:"Struktur",acceptedAnswers:["Glomerulus"]}]}]),"cbt");
assert.equal(qs[0].engineType,"praktikum");
qs = parseRawTextToQuestions(JSON.stringify([{question:"?",answer:"Glomerulus"}]),"praktikum","T","1col");
assert.equal(qs[0].praktikumSlots[0].acceptedAnswers[0],"Glomerulus");

console.log("SEMUA TES LULUS");
