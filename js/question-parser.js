// ============================================================================
// CBT IRIS — PARSER & VALIDATOR SOAL (murni, tanpa DOM; dipakai halaman admin)
//
// Format yang dikenali (otomatis):
//   1. JSON / array JSON
//   2. "Format Iris" (disarankan)  → lihat IRIS_TEMPLATE_TEXT di bawah
//   3. Catatan belajar PDF ("Penjelasan Mendetail Setiap Opsi", kunci dari tanda (BENAR))
//   4. Array JavaScript (hanya admin)
//   5. Teks bernomor lama ("1. soal / A. opsi / Kunci: A")
//
// Format keluaran (disimpan ke Firestore):
//   CBT       : { engineType:"cbt", topic, question, imageUrl, options:{A..E}, correctAnswers:[],
//                 correctAnswer, isMultiple, explanation, mnemonic, note, source, hint }
//   Praktikum : { engineType:"praktikum", topic, question, imageUrl,
//                 praktikumSlots:[{label, acceptedAnswers:[], matchMode}], explanation, ... }
// Properti berawalan "_" (mis. _line) hanya bantuan tampilan dan dibuang sebelum disimpan.
// ============================================================================

const LETTERS = ["A", "B", "C", "D", "E"];
const PRAK_3COL_LABELS = ["Spesies / Preparat", "Stadium / Fase", "Karakteristik Khas"];

const str = v => String(v ?? "").trim();

// ---------------------------------------------------------------------------
// TEMPLATE & PROMPT AI (untuk tombol "Unduh Template" / "Salin Prompt AI")
// ---------------------------------------------------------------------------
// Baris berawalan "#" adalah catatan: diabaikan parser (lihat parseIris).
const IRIS_TEMPLATE_HEADER = `# =====================================================================
# TEMPLATE FORMAT IRIS — CBT Iris
# Baris yang diawali tanda # hanya catatan dan TIDAK ikut dibaca. Boleh dihapus.
# =====================================================================
#
# ATURAN DASAR
# - Pisahkan setiap soal dengan satu baris berisi tiga tanda hubung: ---
# - Satu label per baris dengan pola "Label: isi".
# - Teks panjang (Soal, Pembahasan, Mnemonic, Catatan) boleh lanjut di baris
#   berikutnya TANPA label.
# - Wajib untuk soal CBT: Soal, minimal 2 pilihan (A–E), dan Kunci.
#   Label lain boleh dikosongkan atau dihapus.
# - Kunci cukup huruf. Bila jawabannya lebih dari satu: Kunci: A, C
#
# SUMBER (dipakai untuk filter "Sumber Soal" dan penanda soal berulang di PDF)
# - Tulis nama sumber yang SAMA untuk semua soal dari sumber yang sama.
#   Huruf besar/kecil dan akhiran .pdf diabaikan, tetapi kata-katanya harus sama.
#     Benar : "UAB 1 FARMAKOLOGI 2016-2021" dan "uab 1 farmakologi 2016-2021.pdf"
#             → dianggap 1 sumber
#     Salah : "UAB 1 Farmako 2016-2021" dan "UAB 1 FARMAKOLOGI 2016-2021"
#             → dianggap 2 sumber berbeda
# - Soal yang sama dari sumber berbeda (mis. keluar lagi di tahun lain) TETAP
#   diimpor, supaya PDF bisa menandai "Juga muncul di: …".
#
# BAHASA INGGRIS (opsional) — tombol ID/EN muncul otomatis di halaman soal
# - Tambahkan label yang sama diakhiri EN:
#     Topik EN, Soal EN, A EN … E EN, Pembahasan EN,
#     Penjelasan A EN … Penjelasan E EN, Mnemonic EN, Catatan EN, Hint EN
# - Bagian EN yang tidak diisi otomatis memakai teks Indonesia.
# - Kunci, Sumber, dan Gambar tidak perlu versi EN.
#
# SOAL PRAKTIKUM
# - Tambahkan "Tipe: praktikum", lalu satu baris per kolom isian:
#     Kolom 1 (Label): jawaban | sinonim | singkatan
# - Tambahkan [kata kunci] setelah label bila kolom itu dinilai per kata kunci
#   (cukup salah satu kata yang cocok), bukan harus persis.
# - Versi EN untuk praktikum: Topik EN, Soal EN, Pembahasan EN, Mnemonic EN,
#   Catatan EN, Hint EN.
#
# GAMBAR PEMBAHASAN (opsional) — tampil di AKHIR pembahasan
# - Satu baris per gambar, boleh lebih dari satu:
#     Gambar Pembahasan: https://alamat-gambar.jpg | keterangan singkat
# - Keterangan (setelah tanda |) boleh dikosongkan. Gambar yang sama dipakai
#   untuk versi Indonesia dan Inggris.
# - Cara mendapat alamat gambar: Panel → Modul & Soal → kotak "Unggah gambar",
#   atau unggah langsung di jendela Edit Soal.
#
# DAFTAR SEMUA LABEL
#   Tipe · Topik · Soal · Gambar · Sumber · A–E · Kunci · Pembahasan
#   Penjelasan A–E · Gambar Pembahasan · Mnemonic · Catatan · Hint · Kolom N (praktikum)
#   + versi EN seperti di atas
# =====================================================================
`;

const IRIS_TEMPLATE_BODY = `---
Topik: Farmakologi - Obat OTC
Sumber: UAB 1 FARMAKOLOGI 2016-2021
Soal: Pernyataan yang BENAR tentang obat OTC adalah...
Gambar: https://contoh.com/gambar.png
A: Dapat dibeli tanpa resep
B: Tidak dijual bebas di apotek
C: Bahan aktifnya berbahaya
D: Mengandung obat daftar O
E: Boleh dibeli dalam jumlah besar
Kunci: A
Pembahasan: OTC (over the counter) adalah obat bebas dan bebas terbatas
yang dapat dibeli tanpa resep dokter.
Penjelasan A: BENAR. Sesuai definisi OTC.
Penjelasan B: SALAH. OTC justru dijual bebas.
Penjelasan C: SALAH. Bahan aktif OTC relatif aman bila dipakai sesuai aturan.
Penjelasan D: SALAH. Daftar O adalah golongan narkotika, bukan OTC.
Penjelasan E: SALAH. Tetap ada batas jumlah dan aturan pakai.
Gambar Pembahasan: https://contoh.com/logo-obat-bebas.png | Logo obat bebas (hijau) dan bebas terbatas (biru)
Mnemonic: O.T.C. = Over The Counter (dibeli langsung di meja apotek)
Catatan: Obat bebas bertanda lingkaran hijau, bebas terbatas lingkaran biru.
Hint: Ingat logo lingkaran pada kemasan
Topik EN: Pharmacology - OTC Drugs
Soal EN: The CORRECT statement about OTC drugs is...
A EN: Can be bought without a prescription
B EN: Not sold freely in pharmacies
C EN: Its active ingredients are dangerous
D EN: Contains List O drugs
E EN: May be bought in large amounts
Pembahasan EN: OTC (over the counter) drugs are free and limited-free drugs
that can be bought without a doctor's prescription.
Penjelasan A EN: CORRECT. Matches the definition of OTC.
Penjelasan B EN: WRONG. OTC drugs are sold freely.
Penjelasan C EN: WRONG. OTC active ingredients are relatively safe when used as directed.
Penjelasan D EN: WRONG. List O is the narcotics group, not OTC.
Penjelasan E EN: WRONG. There are still limits on quantity and use.
Mnemonic EN: O.T.C. = Over The Counter (bought straight at the pharmacy counter)
Catatan EN: Free drugs carry a green circle; limited-free drugs a blue circle.
Hint EN: Remember the circle logo on the packaging
---
Topik: Farmakologi - Antihipertensi
Sumber: Compile Neuron 2024
Soal: Pilih DUA obat yang aman untuk hipertensi pada kehamilan
A: Metildopa
B: Captopril
C: Nifedipin
D: Losartan
E: Lisinopril
Kunci: A, C
Pembahasan: ACE inhibitor (captopril, lisinopril) dan ARB (losartan)
dikontraindikasikan pada kehamilan karena fetotoksik.
Topik EN: Pharmacology - Antihypertensives
Soal EN: Choose TWO drugs that are safe for hypertension in pregnancy
Pembahasan EN: ACE inhibitors (captopril, lisinopril) and ARBs (losartan)
are contraindicated in pregnancy because they are fetotoxic.
---
Tipe: praktikum
Topik: Parasitologi
Sumber: Praktikum Parasitologi 2024
Soal: Identifikasi preparat berikut
Gambar: https://contoh.com/preparat1.jpg
Kolom 1 (Spesies): Plasmodium falciparum | P. falciparum
Kolom 2 (Stadium): Gametosit | gametocyte
Kolom 3 (Ciri) [kata kunci]: pisang | banana | sabit
Pembahasan: Gametosit berbentuk pisang (banana-shaped) khas P. falciparum.
Soal EN: Identify the following specimen
Pembahasan EN: The banana-shaped gametocyte is typical of P. falciparum.
`;

export const IRIS_TEMPLATE_TEXT = IRIS_TEMPLATE_HEADER + "\n" + IRIS_TEMPLATE_BODY;

export const IRIS_AI_PROMPT = `Ubah materi berikut menjadi soal latihan dengan FORMAT PERSIS di bawah ini.
Aturan:
- Pisahkan setiap soal dengan satu baris berisi tiga tanda hubung: ---
- Satu label per baris dengan pola "Label: isi". Jangan beri penomoran, bullet, atau teks di luar format.
- Label CBT: Topik, Sumber, Soal, Gambar (opsional), A, B, C, D, E, Kunci, Pembahasan, Penjelasan A..E (opsional), Gambar Pembahasan (opsional, boleh beberapa baris: "URL | keterangan"), Mnemonic (opsional), Catatan (opsional), Hint (opsional).
- Kunci hanya huruf. Jika lebih dari satu jawaban benar tulis: Kunci: A, C
- Sumber: tulis nama sumber yang sama persis untuk semua soal dari sumber yang sama (mis. selalu "UAB 1 FARMAKOLOGI 2016-2021").
- Terjemahan Inggris (opsional): tambahkan baris berakhiran EN, mis. "Topik EN:", "Soal EN:", "A EN:" … "E EN:", "Pembahasan EN:", "Penjelasan A EN:", "Mnemonic EN:", "Catatan EN:", "Hint EN:". Kunci dan Sumber tidak perlu versi EN.
- Soal praktikum: tambahkan "Tipe: praktikum" dan baris "Kolom 1 (Label): jawaban1 | sinonim", dst. Tambahkan [kata kunci] setelah label kolom untuk kolom deskripsi.
- Pembahasan boleh beberapa baris; lanjutkan di baris berikutnya tanpa label.

Contoh:
${IRIS_TEMPLATE_BODY.split("---")[1].trim()}
`;

// ---------------------------------------------------------------------------
// NORMALISASI
// ---------------------------------------------------------------------------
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

// Catatan = gabungan Catatan + Buzzword (lama) + Pitfall (lama)
function buildNote(raw) {
  const parts = [];
  const direct = str(raw.note || raw.catatan);
  if (direct) parts.push(direct);
  const bz = Array.isArray(raw.buzzwords) ? raw.buzzwords.map(str).filter(Boolean).join(", ") : str(raw.buzzword || raw.buzzwords);
  if (bz) parts.push(`Kata kunci: ${bz}`);
  if (str(raw.pitfall)) parts.push(`Pitfall: ${str(raw.pitfall)}`);
  return parts.join("\n");
}

// Gambar pembahasan: [{ url, caption }] — tampil di akhir pembahasan.
// Menerima array string URL, array objek {url|src|imageUrl, caption|keterangan}, atau satu string.
function normalizeExplImages(raw) {
  const v = raw.explanationImages ?? raw.gambarPembahasan ?? raw.explanationImage;
  const arr = Array.isArray(v) ? v : v ? [v] : [];
  return arr
    .map(x => (typeof x === "string" ? { url: str(x), caption: "" } : x && typeof x === "object" ? { url: str(x.url || x.src || x.imageUrl), caption: str(x.caption || x.keterangan) } : null))
    .filter(x => x && x.url)
    .slice(0, 10);
}

function normalizeEn(raw) {
  const e = raw && typeof raw === "object" ? raw : null;
  if (!e) return null;
  const options = extractOptions({ options: e.options });
  const out = {
    topic: str(e.topic), question: str(e.question), options,
    explanation: str(e.explanation), mnemonic: str(e.mnemonic), note: str(e.note), hint: str(e.hint)
  };
  if (!out.topic && !out.question && !out.explanation && Object.keys(options).length === 0) return null;
  Object.keys(out).forEach(k => { if (!out[k] || (k === "options" && Object.keys(out[k]).length === 0)) delete out[k]; });
  return out;
}

export function normalizeQuestionObject(raw, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  if (!raw || typeof raw !== "object") return null;

  const questionText = str(raw.question || raw.vignette || raw.pertanyaan || raw.soal);
  const topic = str(raw.topic || raw.topik || raw.subtopik || defaultTopic || "Umum") || "Umum";
  const imageUrl = str(raw.imageUrl || raw.image_url || raw.image || raw.gambar);
  const explanation = str(raw.explanation || raw.pembahasan || raw.penjelasan);
  const mnemonic = str(raw.mnemonic);
  const note = buildNote(raw);
  const source = str(raw.source || raw.sumber);
  const hint = str(raw.hint || raw.petunjuk);
  const en = normalizeEn(raw.en);
  const explanationImages = normalizeExplImages(raw);
  const extra = { ...(en ? { en } : {}), ...(explanationImages.length ? { explanationImages } : {}) };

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
    return { engineType: "praktikum", topic, question: questionText, imageUrl, praktikumSlots: slots, explanation, mnemonic, note, source, hint, ...extra };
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
    note,
    source,
    hint,
    ...extra
  };
}

// ---------------------------------------------------------------------------
// FORMAT IRIS
// ---------------------------------------------------------------------------
const IRIS_CANON = {
  tipe: "type", topik: "topic", topic: "topic",
  soal: "question", pertanyaan: "question", question: "question",
  gambar: "imageUrl", image: "imageUrl",
  sumber: "source", source: "source",
  kunci: "key", jawaban: "key", answer: "key",
  pembahasan: "explanation", explanation: "explanation", penjelasan: "explanation",
  mnemonic: "mnemonic", catatan: "note", buzzword: "buzzword", pitfall: "pitfall",
  hint: "hint", petunjuk: "hint"
};
const IRIS_EXPL_OPT = /^Penjelasan\s*([A-E])\s*[:.)]\s*(.*)$/i;
const IRIS_KOLOM = /^Kolom\s*(\d+)\s*(?:\(([^)]*)\))?\s*(\[[^\]]*\])?\s*:\s*(.*)$/i;
const IRIS_LABEL = /^(Tipe|Topik|Topic|Soal|Pertanyaan|Question|Gambar|Image|Sumber|Source|Kunci|Jawaban|Answer|Pembahasan|Explanation|Penjelasan|Mnemonic|Catatan|Buzzword|Pitfall|Hint|Petunjuk)\s*:\s*(.*)$/i;
// Terjemahan Inggris: "Soal EN:", "A EN:", "Penjelasan A EN:", "Pembahasan EN:", "Topik EN:", "Mnemonic EN:", "Catatan EN:", "Hint EN:"
const IRIS_EN_LABEL = /^(Topik|Soal|Pembahasan|Mnemonic|Catatan|Hint)\s*\(?EN\)?\s*:\s*(.*)$/i;
const IRIS_EN_OPT = /^([A-E])\s*\(?EN\)?\s*:\s*(.*)$/i;
const IRIS_EN_EXPL_OPT = /^Penjelasan\s*([A-E])\s*\(?EN\)?\s*:\s*(.*)$/i;
const EN_CANON = { topik: "topic", soal: "question", pembahasan: "explanation", mnemonic: "mnemonic", catatan: "note", hint: "hint" };
const IRIS_EXPL_IMG = /^Gambar\s*Pembahasan\s*\d*\s*:\s*(.*)$/i;
const IRIS_OPT = /^([A-E])\s*(?::|\.\s|\)\s)\s*(.*)$/i;

export function isIrisFormat(text) {
  const t = String(text || "");
  return /^\s*(?:Soal|Pertanyaan|Question)\s*:/im.test(t) && /^\s*(?:Kunci|Jawaban|Answer)\s*:|^\s*Kolom\s*\d/im.test(t);
}

function parseIris(text, fallbackType, defaultTopic, prakPreset) {
  const items = [];
  const issues = [];
  const newBlock = line => ({ line, f: {}, opts: {}, optExpl: {}, en: { f: {}, opts: {}, optExpl: {} }, kolom: [], explImgs: [], last: null, touched: false });
  let cur = newBlock(1);

  const finalize = () => {
    if (!cur.touched) return;
    const f = cur.f;
    const isPrak = String(f.type || fallbackType).toLowerCase().startsWith("prak") || cur.kolom.length > 0;

    const expl = [f.explanation || ""];
    const optParts = Object.keys(cur.optExpl).sort().map(k => `${k}. ${cur.optExpl[k]}`);
    if (optParts.length) expl.push("Penjelasan tiap opsi:\n" + optParts.join("\n"));

    const en = cur.en;
    const enExpl = [en.f.explanation || ""];
    const enParts = Object.keys(en.optExpl).sort().map(k => `${k}. ${en.optExpl[k]}`);
    if (enParts.length) enExpl.push("Explanation of each option:\n" + enParts.join("\n"));
    const enObj = {
      topic: en.f.topic, question: en.f.question, options: en.opts,
      explanation: enExpl.filter(Boolean).join("\n\n"), mnemonic: en.f.mnemonic, note: en.f.note, hint: en.f.hint
    };

    const raw = {
      en: enObj,
      topic: f.topic || defaultTopic,
      question: f.question,
      imageUrl: f.imageUrl,
      source: f.source,
      hint: f.hint,
      mnemonic: f.mnemonic,
      note: f.note,
      buzzword: f.buzzword,
      pitfall: f.pitfall,
      explanation: expl.filter(Boolean).join("\n\n"),
      explanationImages: cur.explImgs
    };
    if (isPrak) {
      raw.engineType = "praktikum";
      raw.praktikumSlots = cur.kolom.map(k => ({ label: k.label, matchMode: k.matchMode, acceptedAnswers: splitAlternatives(k.text) }));
    } else {
      raw.engineType = "cbt";
      raw.options = cur.opts;
      raw.correctAnswers = parseKeys(f.key);
    }

    const q = normalizeQuestionObject(raw, isPrak ? "praktikum" : "cbt", defaultTopic, prakPreset);
    if (!q) {
      issues.push({ line: cur.line, level: "error", message: 'Blok ini tidak punya "Soal:" maupun "Gambar:".' });
    } else {
      q._line = cur.line;
      items.push(q);
    }
  };

  const startNew = n => {
    finalize();
    cur = newBlock(n);
  };

  const lines = String(text).replace(/[​-‍﻿]/g, "").replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((rawLine, i) => {
    const n = i + 1;
    const line = rawLine.trim();
    if (!line) return;
    if (line.startsWith("#")) return; // baris catatan (mis. petunjuk di template)

    if (/^(-{3,}|={3,})$/.test(line)) return startNew(n + 1);

    let m;
    // "Gambar Pembahasan: URL | keterangan" (boleh ditulis beberapa kali)
    if ((m = line.match(IRIS_EXPL_IMG))) {
      cur.touched = true;
      const [url, ...cap] = m[1].split("|");
      if (str(url)) cur.explImgs.push({ url: str(url), caption: str(cap.join("|")) });
      cur.last = { kind: "explimg", idx: cur.explImgs.length - 1 };
      return;
    }
    if ((m = line.match(IRIS_EN_EXPL_OPT))) {
      cur.touched = true;
      cur.en.optExpl[m[1].toUpperCase()] = m[2].trim();
      cur.last = { kind: "enexpl", key: m[1].toUpperCase() };
      return;
    }
    if ((m = line.match(IRIS_EN_LABEL))) {
      cur.touched = true;
      const key = EN_CANON[m[1].toLowerCase()];
      cur.en.f[key] = m[2].trim();
      cur.last = { kind: "enf", key };
      return;
    }
    if ((m = line.match(IRIS_EN_OPT)) && cur.touched) {
      cur.en.opts[m[1].toUpperCase()] = m[2].trim();
      cur.last = { kind: "enopt", key: m[1].toUpperCase() };
      return;
    }
    if ((m = line.match(IRIS_EXPL_OPT))) {
      cur.touched = true;
      cur.optExpl[m[1].toUpperCase()] = m[2].trim();
      cur.last = { kind: "expl", key: m[1].toUpperCase() };
      return;
    }
    if ((m = line.match(IRIS_KOLOM))) {
      cur.touched = true;
      const bracket = m[3] || "";
      cur.kolom.push({
        label: str(m[2]) || `Kolom ${m[1]}`,
        matchMode: /kata\s*kunci|keyword/i.test(bracket) ? "keyword" : "strict",
        text: m[4].trim()
      });
      cur.last = { kind: "kolom", idx: cur.kolom.length - 1 };
      return;
    }
    if ((m = line.match(IRIS_LABEL))) {
      const key = IRIS_CANON[m[1].toLowerCase()];
      // "Soal:" kedua dalam satu blok = soal baru (pemisah --- terlupa)
      if (key === "question" && cur.f.question !== undefined) startNew(n);
      cur.touched = true;
      cur.f[key] = m[2].trim();
      cur.last = { kind: "f", key };
      return;
    }
    if ((m = line.match(IRIS_OPT)) && cur.touched) {
      cur.opts[m[1].toUpperCase()] = m[2].trim();
      cur.last = { kind: "opt", key: m[1].toUpperCase() };
      return;
    }

    // Baris lanjutan untuk label sebelumnya
    const last = cur.last;
    if (!last) {
      issues.push({ line: n, level: "warning", message: `Baris diabaikan karena tidak diawali label: "${line.slice(0, 40)}"` });
      return;
    }
    if (last.kind === "enopt") cur.en.opts[last.key] += " " + line;
    else if (last.kind === "enexpl") cur.en.optExpl[last.key] += " " + line;
    else if (last.kind === "enf") cur.en.f[last.key] += (["question", "explanation", "mnemonic", "note"].includes(last.key) ? "\n" : " ") + line;
    else if (last.kind === "opt") cur.opts[last.key] += " " + line;
    else if (last.kind === "expl") cur.optExpl[last.key] += " " + line;
    else if (last.kind === "kolom") cur.kolom[last.idx].text += " " + line;
    else if (last.kind === "explimg") { const im = cur.explImgs[last.idx]; im.caption = str(`${im.caption} ${line}`); }
    else {
      const textual = ["question", "explanation", "mnemonic", "note"].includes(last.key);
      cur.f[last.key] += (textual ? "\n" : " ") + line;
    }
  });
  finalize();
  return { items, issues };
}

// ---------------------------------------------------------------------------
// PARSER FORMAT "TABULASI / CATATAN BELAJAR" (mis. Tabul UTB Farmako)
//   N. Judul soal  |  Soal N & M: Judul soal
//   Jawaban yang Benar: ...
//   Penjelasan Mendetail Setiap Opsi:
//     ● a. Teks opsi (BENAR) penjelasan...   ● b. Teks opsi (SALAH): penjelasan...
//   💡 Ringkasan Belajar  → ● Mnemonic / Buzzwords / Pitfall
// Kunci dibaca dari tanda (BENAR). Opsi tanpa huruf diberi huruf A, B, C... sesuai urutan.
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
      const correct = m[2].toUpperCase() === "BENAR";
      const tagLabel = (m[2] + m[3]).toUpperCase();
      const expl = m[4].trim();
      m[1].split(/\s*(?:,|&)\s*(?=[a-e]\.\s)/i).forEach(piece => {
        const pm = piece.trim().match(/^([a-e])\.\s*(.+)$/i);
        entries.push({ letter: pm ? pm[1].toUpperCase() : null, text: (pm ? pm[2] : piece).trim(), correct, tagLabel, expl, gi });
      });
    });
    if (entries.length < 2) continue;

    const used = new Set(entries.map(e => e.letter).filter(Boolean));
    const free = LETTERS.filter(l => !used.has(l));
    entries.forEach(e => {
      if (!e.letter) e.letter = free.shift() || null;
    });
    const valid = entries.filter(e => e.letter).sort((a, c) => a.letter.localeCompare(c.letter));

    const options = {};
    valid.forEach(e => (options[e.letter] = e.text));
    const correctAnswers = valid.filter(e => e.correct).map(e => e.letter);

    const groups = new Map();
    valid.forEach(e => {
      if (!groups.has(e.gi)) groups.set(e.gi, { letters: [], tag: e.tagLabel, expl: e.expl });
      groups.get(e.gi).letters.push(e.letter);
    });
    const explanation =
      "Penjelasan tiap opsi:\n" +
      [...groups.values()]
        .sort((a, c) => a.letters[0].localeCompare(c.letters[0]))
        .map(g => `${g.letters.join(" & ")}. (${g.tag}) ${g.expl}`.trim())
        .join("\n");

    const sm = perQuestionSummary ? b.summary : null;
    results.push({
      question: b.title.replace(/\s+/g, " ").trim(),
      topic: defaultTopic,
      options,
      correctAnswers,
      explanation,
      mnemonic: sm?.mnemonic?.trim() || "",
      buzzword: sm?.buzz?.trim() || "",
      pitfall: sm?.pitfall?.trim() || ""
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// TEKS BERNOMOR LAMA
// ---------------------------------------------------------------------------
function parseNumberedText(text, fallbackType, defaultTopic, prakPreset) {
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
    let last = null;
    const qLines = [];

    lines.forEach(line => {
      const topicM = line.match(/^(?:Topik|Topic)\s*:\s*(.+)$/i);
      const imgM = line.match(/^(?:Gambar|Image|URL)\s*:\s*(https?:\/\/\S+)$/i);
      const keyM = line.match(/^(?:Kunci|Jawaban(?: yang Benar)?|Answer)\s*:\s*(.+)$/i);
      const expM = line.match(/^(?:Pembahasan|Explanation|Penjelasan)\s*:\s*(.*)$/i);
      const mneM = line.match(/^Mnemonic\s*:\s*(.*)$/i);
      const buzM = line.match(/^(?:Buzzword|Catatan)\s*:\s*(.*)$/i);
      const hintM = line.match(/^(?:Hint|Petunjuk)\s*:\s*(.*)$/i);
      const optM = !isPrak ? line.match(/^([A-E])[.)]\s*(.+)$/i) : null;

      if (topicM) { raw.topic = topicM[1].trim(); last = null; }
      else if (imgM) { raw.imageUrl = imgM[1].trim(); last = null; }
      else if (optM) { const k = optM[1].toUpperCase(); raw.options[k] = optM[2].trim(); last = { t: "opt", k }; }
      else if (keyM) { rawKey = keyM[1].trim(); last = null; }
      else if (expM) { raw.explanation = expM[1].trim(); last = { t: "explanation" }; }
      else if (mneM) { raw.mnemonic = mneM[1].trim(); last = { t: "mnemonic" }; }
      else if (buzM) { raw.note = buzM[1].trim(); last = { t: "note" }; }
      else if (hintM) { raw.hint = hintM[1].trim(); last = { t: "hint" }; }
      else if (last?.t === "opt") raw.options[last.k] += " " + line;
      else if (last && ["explanation", "mnemonic", "note", "hint"].includes(last.t)) raw[last.t] += "\n" + line;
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
// PINTU MASUK PARSER
// parseWithReport → { format, items, issues:[{line, level, message}] }
// ---------------------------------------------------------------------------
export function parseWithReport(rawText, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { format: "kosong", items: [], issues: [] };

  const mapAll = arr => arr.map(it => normalizeQuestionObject(it, fallbackType, defaultTopic, prakPreset)).filter(Boolean);

  // 1) JSON murni
  try {
    const parsed = JSON.parse(trimmed);
    return { format: "json", items: mapAll(Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [parsed]), issues: [] };
  } catch {
    /* lanjut */
  }

  // 2) Format Iris
  if (isIrisFormat(trimmed)) {
    const { items, issues } = parseIris(trimmed, fallbackType, defaultTopic, prakPreset);
    return { format: "iris", items, issues };
  }

  // 3) Catatan belajar (PDF)
  if (isStudyNotesFormat(trimmed)) {
    const notes = mapAll(parseStudyNotes(trimmed, defaultTopic));
    if (notes.length > 0) return { format: "catatan-belajar", items: notes, issues: [] };
  }

  // 4) Array JavaScript (mis. "const soal = [ {...} ]"). Hanya dijalankan di halaman admin.
  const first = trimmed.indexOf("[");
  const last = trimmed.lastIndexOf("]");
  if (first !== -1 && last > first && /[{]/.test(trimmed.slice(first, first + 40))) {
    try {
      const evaluated = new Function(`"use strict"; return (${trimmed.slice(first, last + 1)});`)();
      if (Array.isArray(evaluated)) return { format: "js", items: mapAll(evaluated), issues: [] };
    } catch {
      /* lanjut */
    }
  }

  // 5) Teks bernomor
  return { format: "teks-bernomor", items: parseNumberedText(trimmed, fallbackType, defaultTopic, prakPreset), issues: [] };
}

export function parseRawTextToQuestions(rawText, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  return parseWithReport(rawText, fallbackType, defaultTopic, prakPreset).items;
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
    else if (keys.some(k => !optKeys.includes(k))) errors.push(`Kunci jawaban (${keys.join(", ")}) tidak ada di antara pilihan (${optKeys.join(", ")}).`);
  }
  if (!q.explanation) warnings.push("Belum ada pembahasan.");
  (q.explanationImages || []).forEach((im, i) => {
    if (!/^https?:\/\//i.test(im.url)) warnings.push(`Gambar pembahasan ${i + 1} bukan alamat http(s): "${String(im.url).slice(0, 40)}"`);
  });
  return { errors, warnings };
}

// Kunci pembanding untuk mendeteksi soal ganda (abaikan huruf besar/tanda baca/spasi).
// Sumber ikut dihitung: soal yang sama dari sumber BERBEDA (mis. keluar lagi di tahun lain)
// bukan dianggap ganda, supaya fitur "Juga muncul di" bisa mendeteksi soal berulang.
const normKey = s =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
export function dedupeKey(q) {
  const text = normKey(q?.question || q?.vignette);
  if (!text) return "";
  const src = normKey(String(q?.source || "").replace(/\.(pdf|docx?|xlsx?|pptx?|txt|csv|json)\s*$/i, ""));
  return `${src}::${text}`;
}
