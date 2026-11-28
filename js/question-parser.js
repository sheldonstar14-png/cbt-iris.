// ============================================================================
// CBT IRIS — PARSER & VALIDATOR SOAL (murni, tanpa DOM; dipakai admin-importer.js)
// Format keluaran (disimpan ke Firestore):
//   CBT       : { engineType:"cbt", topic, question, imageUrl, options:{A..E}, correctAnswers:[],
//                 correctAnswer, isMultiple, explanation, mnemonic, buzzword, hint }
//   Praktikum : { engineType:"praktikum", topic, question, imageUrl,
//                 praktikumSlots:[{label, acceptedAnswers:[], matchMode}], explanation, ... }
// ============================================================================

const LETTERS = ["A", "B", "C", "D", "E"];
const PRAK_3COL_LABELS = ["Spesies / Preparat", "Stadium / Fase", "Karakteristik Khas"];

const str = v => String(v ?? "").trim();

function splitAlternatives(v) {
  const arr = Array.isArray(v) ? v : String(v ?? "").split("|");
  return arr.map(x => String(x).trim()).filter(Boolean);
}

function normalizeSlot(sl, idx) {
  if (!sl || typeof sl !== "object") return null;
  const acc = sl.acceptedAnswers ?? sl.accepted_answers ?? sl.answer ?? [];
  const mm = str(sl.matchMode || sl.match_mode).toLowerCase() === "keyword" ? "keyword" : "strict";
  return { label: str(sl.label) || `Isian ${idx + 1}`, matchMode: mm, acceptedAnswers: splitAlternatives(acc) };
}

// "spesies|sinonim; stadium; kata1|kata2"  → slot praktikum
function slotsFromAnswerString(answer, preset) {
  const parts = String(answer).split(";").map(x => x.trim()).filter(Boolean);
  if (preset === "3col" && parts.length >= 3) {
    return parts.slice(0, 3).map((p, i) => ({
      label: PRAK_3COL_LABELS[i],
      matchMode: i === 2 ? "keyword" : "strict",
      acceptedAnswers: splitAlternatives(p)
    }));
  }
  return [
    {
      label: "Identifikasi Preparat",
      matchMode: "strict",
      acceptedAnswers: String(answer).split(/[|;]/).map(x => x.trim()).filter(Boolean)
    }
  ];
}

function parseKeys(v) {
  const arr = Array.isArray(v) ? v : String(v ?? "").toUpperCase().match(/\b[A-E]\b/g) || [];
  return [...new Set(arr.map(k => String(k).trim().toUpperCase()).filter(k => LETTERS.includes(k)))];
}

function extractOptions(raw) {
  const options = {};
  if (Array.isArray(raw.options)) {
    raw.options.forEach((opt, i) => {
      if (LETTERS[i]) options[LETTERS[i]] = typeof opt === "object" && opt ? str(opt.text || opt.label) : str(opt);
    });
  } else if (raw.options && typeof raw.options === "object") {
    Object.keys(raw.options).forEach(k => {
      const L = k.toUpperCase();
      if (LETTERS.includes(L)) options[L] = str(raw.options[k]);
    });
  } else {
    LETTERS.forEach(k => {
      const val = raw[k] ?? raw[`opt${k}`] ?? raw[`option${k}`];
      if (val !== undefined) options[k] = str(val);
    });
  }
  Object.keys(options).forEach(k => {
    if (!options[k]) delete options[k];
  });
  return options;
}

export function normalizeQuestionObject(raw, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  if (!raw || typeof raw !== "object") return null;

  const questionText = str(raw.question || raw.vignette || raw.pertanyaan || raw.soal);
  const topic = str(raw.topic || raw.topik || raw.subtopik || defaultTopic || "Umum") || "Umum";
  const imageUrl = str(raw.imageUrl || raw.image_url || raw.image || raw.gambar);
  const explanation = str(raw.explanation || raw.pembahasan || raw.penjelasan);
  const mnemonic = str(raw.mnemonic);
  const buzzword = Array.isArray(raw.buzzwords) ? raw.buzzwords.map(str).filter(Boolean).join(", ") : str(raw.buzzword || raw.buzzwords);
  const hint = str(raw.hint || raw.petunjuk);

  const hasSlots = Array.isArray(raw.praktikumSlots) || Array.isArray(raw.slots);
  const isPrak =
    raw.engineType === "praktikum" ||
    hasSlots ||
    (fallbackType === "praktikum" && Object.keys(extractOptions(raw)).length === 0);

  if (isPrak) {
    let slots = (raw.praktikumSlots || raw.slots || []).map(normalizeSlot).filter(Boolean).filter(s => s.acceptedAnswers.length > 0);
    if (slots.length === 0 && (raw.answer || raw.jawaban || raw.kunci)) {
      slots = slotsFromAnswerString(raw.answer || raw.jawaban || raw.kunci, prakPreset);
    }
    if (!questionText && !imageUrl) return null;
    return { engineType: "praktikum", topic, question: questionText, imageUrl, praktikumSlots: slots, explanation, mnemonic, buzzword, hint };
  }

  const options = extractOptions(raw);
  const correctAnswers = parseKeys(raw.correctAnswers ?? raw.correctAnswer ?? raw.answer_key ?? raw.answer ?? raw.kunci ?? raw.jawaban);
  if (!questionText && !imageUrl) return null;

  return {
    engineType: "cbt",
    topic,
    question: questionText,
    imageUrl,
    options,
    correctAnswers,
    correctAnswer: correctAnswers[0] || "",
    isMultiple: correctAnswers.length > 1,
    explanation,
    mnemonic,
    buzzword,
    hint
  };
}

// ---------------------------------------------------------------------------
// PARSER TEKS BERNOMOR
// ---------------------------------------------------------------------------
function parseTextBlocks(text, fallbackType, defaultTopic, prakPreset) {
  const isPrak = fallbackType === "praktikum";
  const blocks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*(?=(?:\d{1,3}\s*[.)]\s+|SOAL\s*\d+|#))/i)
    .map(b => b.trim())
    .filter(Boolean);

  const results = [];

  blocks.forEach(block => {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return;

    const raw = { topic: defaultTopic, options: {} };
    let rawKey = "";
    let last = null; // baris lanjutan ditempelkan ke field terakhir
    const qLines = [];

    lines.forEach(line => {
      const topicM = line.match(/^(?:Topik|Topic)\s*:\s*(.+)$/i);
      const imgM = line.match(/^(?:Gambar|Image|URL)\s*:\s*(https?:\/\/\S+)$/i);
      const keyM = line.match(/^(?:Kunci|Jawaban(?: yang Benar)?|Answer)\s*:\s*(.+)$/i);
      const expM = line.match(/^(?:Pembahasan|Explanation|Penjelasan)\s*:\s*(.*)$/i);
      const mneM = line.match(/^Mnemonic\s*:\s*(.*)$/i);
      const buzM = line.match(/^Buzzword\s*:\s*(.*)$/i);
      const hintM = line.match(/^(?:Hint|Petunjuk)\s*:\s*(.*)$/i);
      const optM = !isPrak ? line.match(/^([A-E])[.)]\s*(.+)$/i) : null;

      if (topicM) { raw.topic = topicM[1].trim(); last = null; }
      else if (imgM) { raw.imageUrl = imgM[1].trim(); last = null; }
      else if (optM) { const k = optM[1].toUpperCase(); raw.options[k] = optM[2].trim(); last = { t: "opt", k }; }
      else if (keyM) { rawKey = keyM[1].trim(); last = null; }
      else if (expM) { raw.explanation = expM[1].trim(); last = { t: "explanation" }; }
      else if (mneM) { raw.mnemonic = mneM[1].trim(); last = { t: "mnemonic" }; }
      else if (buzM) { raw.buzzword = buzM[1].trim(); last = { t: "buzzword" }; }
      else if (hintM) { raw.hint = hintM[1].trim(); last = { t: "hint" }; }
      else if (last?.t === "opt") raw.options[last.k] += " " + line;
      else if (last && ["explanation", "mnemonic", "buzzword", "hint"].includes(last.t)) raw[last.t] += "\n" + line;
      else {
        const cleaned = qLines.length === 0 ? line.replace(/^(?:#+\s*)?(?:(?:SOAL\s*)?\d{1,3}\s*[.):]|SOAL\s*\d{1,3})\s*/i, "") : line;
        if (cleaned) qLines.push(cleaned);
      }
    });

    raw.question = qLines.join(" ").trim();
    if (isPrak) {
      if (!(raw.question || raw.imageUrl) || !rawKey) return;
      raw.answer = rawKey;
    } else {
      if (!raw.question || Object.keys(raw.options).length < 2) return;
      raw.correctAnswers = parseKeys(rawKey);
    }
    const q = normalizeQuestionObject(raw, fallbackType, defaultTopic, prakPreset);
    if (q) results.push(q);
  });

  return results;
}


// ---------------------------------------------------------------------------
// PARSER FORMAT "TABULASI / CATATAN BELAJAR" (mis. Tabul UTB Farmako)
//   1. Judul soal                         | Soal 1 & 2: Judul soal
//   Jawaban yang Benar: c. ...            | Jawaban yang Benar:
//   Penjelasan Mendetail Setiap Opsi:
//     ● a. Teks opsi (BENAR) penjelasan...
//     ● b. Teks opsi (SALAH): penjelasan...
//   💡 Ringkasan Belajar
//     ● Mnemonic: ...  ● Buzzwords: ...  ● Pitfall: ...
// Kunci jawaban dibaca dari tanda (BENAR). Opsi tanpa huruf diberi huruf A, B, C... sesuai urutan.
// ---------------------------------------------------------------------------
const BULLET_RE = /^[●○•◦▪▫■]\s*/;
const TAG_RE = /\((BENAR|SALAH|KURANG TEPAT)([^)]*)\)/i;

export function isStudyNotesFormat(text) {
  return /Penjelasan Mendetail Setiap Opsi/i.test(String(text || ""));
}

function parseStudyNotes(text, defaultTopic) {
  const lines = String(text)
    .replace(/[​-‍﻿]/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean);

  const HEADER = /^(?:Soal\s*)?\d{1,3}(?:\s*(?:&|,|dan|-)\s*\d{1,3})*\s*[.:]\s*(.*)$/i;
  const blocks = [];
  let cur = null;

  for (const line of lines) {
    if (cur && cur.mode !== "key" && !BULLET_RE.test(line) && !/^(?:Jawaban|Penjelasan)/i.test(line)) {
      const hm = line.match(HEADER);
      if (hm) {
        cur = { title: hm[1].trim(), mode: "title", opts: [], summary: null };
        blocks.push(cur);
        continue;
      }
    }
    if (!cur) {
      const hm = !BULLET_RE.test(line) && line.match(HEADER);
      if (hm) {
        cur = { title: hm[1].trim(), mode: "title", opts: [], summary: null };
        blocks.push(cur);
      }
      continue;
    }

    if (/^Jawaban yang Benar\s*:/i.test(line)) { cur.mode = "key"; continue; }
    if (/^Penjelasan Mendetail/i.test(line)) { cur.mode = "opts"; continue; }
    if (/Ringkasan Belajar/i.test(line)) {
      cur.mode = "summary";
      cur.summary = { mnemonic: "", buzz: "", pitfall: "", field: null };
      continue;
    }

    if (cur.mode === "title") {
      cur.title += " " + line;
    } else if (cur.mode === "opts") {
      const stripped = line.replace(BULLET_RE, "");
      const startsOption = BULLET_RE.test(line) && (/^[a-e]\.\s/i.test(stripped) || TAG_RE.test(stripped));
      if (startsOption || cur.opts.length === 0) cur.opts.push({ raw: stripped });
      else cur.opts[cur.opts.length - 1].raw += " " + stripped;
    } else if (cur.mode === "summary") {
      const sm = cur.summary;
      const top = line.replace(BULLET_RE, "").match(/^(Mnemonic|Buzzwords?|Pitfall)\s*:\s*(.*)$/i);
      if (top) {
        const f = top[1].toLowerCase().startsWith("buzz") ? "buzz" : top[1].toLowerCase();
        sm.field = f;
        sm[f] = top[2].trim();
      } else if (sm.field) {
        const t = line.replace(BULLET_RE, "");
        if (BULLET_RE.test(line)) sm[sm.field] += (sm[sm.field] ? (sm.field === "buzz" ? "; " : "\n") : "") + t;
        else sm[sm.field] += " " + t;
      }
    }
  }

  // Ringkasan yang hanya muncul sekali di akhir dokumen = ringkasan umum, bukan milik satu soal
  const withSummary = blocks.filter(b => b.summary).length;
  const perQuestionSummary = withSummary * 2 >= blocks.length;

  const results = [];
  for (const b of blocks) {
    const entries = [];
    b.opts.forEach((o, gi) => {
      const m = o.raw.match(/^(.*?)\s*\((BENAR|SALAH|KURANG TEPAT)([^)]*)\)\s*:?\s*([\s\S]*)$/i);
      if (!m) return;
      const correct = m[1] !== undefined && m[2].toUpperCase() === "BENAR";
      const tagLabel = (m[2] + m[3]).toUpperCase();
      const expl = m[4].trim();
      m[1].split(/\s*(?:,|&)\s*(?=[a-e]\.\s)/i).forEach(piece => {
        const pm = piece.trim().match(/^([a-e])\.\s*(.+)$/i);
        entries.push({ letter: pm ? pm[1].toUpperCase() : null, text: (pm ? pm[2] : piece).trim(), correct, tagLabel, expl, gi });
      });
    });
    if (entries.length < 2) continue;

    // beri huruf pada opsi yang belum bertuliskan huruf
    const used = new Set(entries.map(e => e.letter).filter(Boolean));
    const free = LETTERS.filter(l => !used.has(l));
    entries.forEach(e => {
      if (!e.letter) e.letter = free.shift() || null;
    });
    const valid = entries.filter(e => e.letter).sort((a, b) => a.letter.localeCompare(b.letter));

    const options = {};
    valid.forEach(e => (options[e.letter] = e.text));
    const correctAnswers = valid.filter(e => e.correct).map(e => e.letter);

    // penjelasan per opsi (opsi yang berbagi satu penjelasan digabung: "C & D.")
    const groups = new Map();
    valid.forEach(e => {
      if (!groups.has(e.gi)) groups.set(e.gi, { letters: [], tag: e.tagLabel, expl: e.expl });
      groups.get(e.gi).letters.push(e.letter);
    });
    let explanation =
      "Penjelasan tiap opsi:\n" +
      [...groups.values()]
        .sort((a, c) => a.letters[0].localeCompare(c.letters[0]))
        .map(g => `${g.letters.join(" & ")}. (${g.tag}) ${g.expl}`.trim())
        .join("\n");

    const sm = perQuestionSummary ? b.summary : null;
    if (sm?.pitfall) explanation += `\n\nPitfall: ${sm.pitfall.trim()}`;

    results.push({
      question: b.title.replace(/\s+/g, " ").trim(),
      topic: defaultTopic,
      options,
      correctAnswers,
      explanation,
      mnemonic: sm?.mnemonic?.trim() || "",
      buzzword: sm?.buzz?.trim() || ""
    });
  }
  return results;
}

export function parseRawTextToQuestions(rawText, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  const mapAll = arr => arr.map(it => normalizeQuestionObject(it, fallbackType, defaultTopic, prakPreset)).filter(Boolean);

  // 1) JSON murni
  try {
    const parsed = JSON.parse(trimmed);
    return mapAll(Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [parsed]);
  } catch {
    /* lanjut */
  }

  // 1b) Format tabulasi / catatan belajar (PDF "Penjelasan Mendetail Setiap Opsi")
  if (isStudyNotesFormat(trimmed)) {
    const notes = parseStudyNotes(trimmed, defaultTopic).map(it => normalizeQuestionObject(it, "cbt", defaultTopic, prakPreset)).filter(Boolean);
    if (notes.length > 0) return notes;
  }

  // 2) Array JavaScript (mis. "const soal = [ {...} ]"). Hanya dijalankan di halaman admin.
  const first = trimmed.indexOf("[");
  const last = trimmed.lastIndexOf("]");
  if (first !== -1 && last > first && /[{]/.test(trimmed.slice(first, first + 40))) {
    try {
      const evaluated = new Function(`"use strict"; return (${trimmed.slice(first, last + 1)});`)();
      if (Array.isArray(evaluated)) return mapAll(evaluated);
    } catch {
      /* lanjut */
    }
  }

  // 3) Teks bernomor
  return parseTextBlocks(trimmed, fallbackType, defaultTopic, prakPreset);
}

// ---------------------------------------------------------------------------
// VALIDASI DRAF → { errors:[], warnings:[] }
// ---------------------------------------------------------------------------
export function validateDraft(q) {
  const errors = [];
  const warnings = [];
  if (!q.question && !q.imageUrl) errors.push("Soal kosong (tidak ada teks maupun gambar).");

  if (q.engineType === "praktikum") {
    const slots = q.praktikumSlots || [];
    if (slots.length === 0) errors.push("Belum ada kunci jawaban praktikum (kolom isian kosong).");
    if (!q.imageUrl) warnings.push("Soal praktikum belum punya gambar preparat.");
  } else {
    const optKeys = Object.keys(q.options || {});
    const keys = q.correctAnswers || [];
    if (optKeys.length < 2) errors.push("Pilihan jawaban kurang dari 2.");
    if (keys.length === 0) errors.push("Kunci jawaban belum terbaca.");
    else if (keys.some(k => !optKeys.includes(k))) errors.push("Kunci jawaban tidak ada di antara pilihan.");
  }
  if (!q.explanation) warnings.push("Belum ada pembahasan.");
  return { errors, warnings };
}
