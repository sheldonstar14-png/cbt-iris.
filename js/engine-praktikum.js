// ============================================================================
// CBT IRIS — ENGINE PRAKTIKUM (FOTO PREPARAT + ISIAN 1..N KOLOM + PENILAIAN)
// Skema slot (hasil parser):
//   praktikumSlots: [{ label, acceptedAnswers:[...], matchMode:"strict"|"keyword" }]
// Fallback: fields[].accepted_answers (skema lama) atau acceptedAnswers tunggal.
// ============================================================================

import { escapeHTML, getQuestionText, getImageUrl, imageBlockHTML, bindImageFallbacks } from "./engine-cbt.js";

const FIELD_ACCENTS = [
  { text: "text-teal-600 dark:text-teal-400", border: "focus:border-teal-500", icon: "fa-dna" },
  { text: "text-blue-600 dark:text-blue-400", border: "focus:border-blue-500", icon: "fa-layer-group" },
  { text: "text-purple-600 dark:text-purple-400", border: "focus:border-purple-500", icon: "fa-microscope" },
  { text: "text-amber-600 dark:text-amber-400", border: "focus:border-amber-500", icon: "fa-tag" }
];

// ---------------------------------------------------------------------------
// NORMALISASI SLOT
// ---------------------------------------------------------------------------

export function getPraktikumSlots(q) {
  let raw = null;
  if (Array.isArray(q?.praktikumSlots) && q.praktikumSlots.length) raw = q.praktikumSlots;
  else if (Array.isArray(q?.slots) && q.slots.length) raw = q.slots;
  else if (Array.isArray(q?.fields) && q.fields.length) raw = q.fields;
  if (!raw) {
    raw = [{ label: "Identifikasi Preparat", acceptedAnswers: q?.acceptedAnswers ?? q?.accepted_answers ?? q?.answer ?? [] }];
  }

  return raw.map((s, i) => {
    const acc = s?.acceptedAnswers ?? s?.accepted_answers ?? s?.answer ?? [];
    const list = Array.isArray(acc) ? acc : String(acc).split("|");
    const mm = String(s?.matchMode || s?.match_mode || "").toLowerCase();
    return {
      label: String(s?.label || `Isian ${i + 1}`),
      placeholder: String(s?.placeholder || ""),
      multiline: s?.input_type === "textarea" || s?.multiline === true,
      matchMode: mm === "keyword" ? "keyword" : "strict",
      acceptedAnswers: list.map(x => String(x).trim()).filter(Boolean)
    };
  });
}

// ---------------------------------------------------------------------------
// PENILAIAN: toleransi ejaan (Levenshtein) untuk "strict",
// pencarian kata kunci (substring) untuk "keyword".
// ---------------------------------------------------------------------------

export function normalizeText(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

function fuzzyEquals(user, accepted) {
  if (!user || !accepted) return false;
  if (user === accepted) return true;
  const len = accepted.length;
  const tolerance = len <= 4 ? 0 : len <= 8 ? 1 : len <= 14 ? 2 : 3;
  return levenshtein(user, accepted) <= tolerance;
}

/* ---------- Pencocokan "luwes" untuk mode persis ----------
   Jawaban dianggap benar bila SEMUA kata penting dari salah satu kunci muncul di jawaban mahasiswa,
   walau ada kata tambahan, imbuhan, atau salah ketik kecil. Contoh:
     kunci "invalid (ulangi)"  ←  "invalid harus diulangi" ✔ ("diulangi" = di- + ulangi)
     kunci "invalid"           ←  "hasilnya invalid" ✔
   Pengaman supaya tidak bisa diakali:
     - kata ingkar tepat di depan kata kunci ("tidak invalid", "bukan reaktif", "non reaktif") ✘
     - jawaban menebak beberapa pilihan ("positif atau negatif", "positif/negatif") ✘
     - kata yang hanya MENGANDUNG kunci tanpa imbuhan Indonesia yang wajar ("invalid" ≠ "valid") ✘ */
const NEG_WORDS = new Set(["tidak", "tdk", "bukan", "non", "tanpa", "belum", "not", "no", "un"]);
const SKIP_WORDS = new Set(["yang", "dan", "dengan", "di", "ke", "dari", "pada", "untuk", "the", "of", "a", "an"]);
const PREFIXES = ["", "di", "me", "mem", "men", "meng", "meny", "ber", "be", "ter", "pe", "pem", "pen", "peng", "per", "ke", "se"];
const SUFFIXES = ["", "nya", "kan", "an", "i", "lah", "kah"];

function tokenMatch(u, a) {
  if (u === a) return true;
  // salah ketik kecil pada kata yang cukup panjang
  if (a.length >= 5 && levenshtein(u, a) <= (a.length >= 9 ? 2 : 1)) return true;
  // imbuhan bahasa Indonesia: di-ulangi, ulang-i, peng-ulang-an, dst.
  if (a.length >= 4) {
    for (const p of PREFIXES) for (const s of SUFFIXES) if ((p || s) && u === p + a + s) return true;
  }
  return false;
}

function containsAnswer(userRaw, acceptedNorm) {
  const raw = String(userRaw || "");
  const userTok = normalizeText(raw).split(" ").filter(Boolean);
  const keyTok = acceptedNorm.split(" ").filter(t => t && !SKIP_WORDS.has(t));
  if (!keyTok.length || !userTok.length) return false;
  // menebak beberapa jawaban sekaligus
  if (/\//.test(raw) || userTok.includes("atau") || userTok.includes("or")) return false;
  const keyHasNeg = keyTok.some(t => NEG_WORDS.has(t));
  for (const k of keyTok) {
    const j = userTok.findIndex(u => tokenMatch(u, k));
    if (j < 0) return false;
    // kata ingkar tepat sebelum kata kunci (dan kuncinya sendiri tidak mengandung kata ingkar)
    if (!keyHasNeg && !NEG_WORDS.has(k) && [userTok[j - 1], userTok[j - 2]].some(w => w && NEG_WORDS.has(w))) return false;
  }
  return true;
}

function matchSlot(slot, userRaw) {
  const user = normalizeText(userRaw);
  if (!user) return false;
  const accepted = slot.acceptedAnswers.map(normalizeText).filter(Boolean);
  if (slot.matchMode === "keyword") return accepted.some(k => user.includes(k));
  return accepted.some(a => fuzzyEquals(user, a) || containsAnswer(userRaw, a));
}

// → { status:"correct"|"partial"|"wrong", score:0..1, slotResults:[...] }
export function evaluatePraktikum(q, inputs) {
  const slots = getPraktikumSlots(q);
  const slotResults = slots.map((slot, i) => {
    const userValue = String(inputs?.[i] ?? "").trim();
    return {
      label: slot.label,
      userValue,
      isCorrect: matchSlot(slot, userValue),
      primaryAnswer: slot.acceptedAnswers.join(" / ") || "-"
    };
  });
  const correct = slotResults.filter(r => r.isCorrect).length;
  const total = slotResults.length || 1;
  const status = slotResults.length > 0 && correct === slotResults.length ? "correct" : correct > 0 ? "partial" : "wrong";
  return { status, score: correct / total, slotResults };
}

// ---------------------------------------------------------------------------
// RENDER SOAL PRAKTIKUM
//   submitted : isian dikunci
//   reveal    : tampilkan benar/salah per kolom (mode instan setelah submit)
//   onChange  : (inputs[]) => void   (dipanggil tiap mengetik, tanpa re-render)
//   onClear   : () => void
// ---------------------------------------------------------------------------

export function renderPraktikumEngine(container, q, ans, { submitted = false, reveal = false, onChange, onClear } = {}) {
  if (!container) return;

  const slots = getPraktikumSlots(q);
  const inputs = Array.isArray(ans?.inputs) ? ans.inputs : [];
  const results = Array.isArray(ans?.slotResults) ? ans.slotResults : [];
  const imageUrl = getImageUrl(q);

  // Soal tanpa gambar (mis. interpretasi rapid test) → panel gambar tidak ditampilkan sama sekali,
  // instruksi & kolom isian memakai lebar penuh. Gambar yang ADA tapi gagal dimuat tetap
  // menampilkan pesan "Gambar Gagal Dimuat" + tombol lapor (lihat bindImageFallbacks).
  const imageAreaHTML = imageUrl ? imageBlockHTML(imageUrl, "max-h-[62vh] min-h-[220px]") : "";

  const fieldsHTML = slots
    .map((slot, idx) => {
      const accent = FIELD_ACCENTS[idx % FIELD_ACCENTS.length];
      const value = inputs[idx] ?? "";
      const res = reveal ? results[idx] : null;

      let borderState = `border-slate-200 dark:border-slate-700 ${accent.border}`;
      let badge = "";
      if (res) {
        if (res.isCorrect) {
          borderState = "border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30";
          badge = `<span class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Tepat</span>`;
        } else {
          borderState = "border-rose-500 bg-rose-50/50 dark:bg-rose-950/30";
          badge = `<span class="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1"><i class="fa-solid fa-circle-xmark"></i> Kunci: ${escapeHTML(res.primaryAnswer)}</span>`;
        }
      }

      const hint = slot.matchMode === "keyword" ? `<span class="text-[10px] text-slate-400 font-normal">(kata kunci / deskripsi)</span>` : "";
      const placeholder = slot.placeholder || `Isi ${slot.label.toLowerCase()} di sini...`;
      const common = `data-slot-idx="${idx}" ${submitted ? "disabled" : ""} placeholder="${escapeHTML(placeholder)}"
        class="prak-input w-full px-3.5 py-2.5 rounded-xl border-2 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none transition ${borderState}"`;

      const inputEl = slot.multiline
        ? `<textarea ${common} rows="3">${escapeHTML(value)}</textarea>`
        : `<input type="text" ${common} value="${escapeHTML(value)}" autocomplete="off" autocapitalize="off" spellcheck="false" />`;

      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <label class="text-xs font-bold ${accent.text} flex items-center gap-1.5">
              <i class="fa-solid ${accent.icon}"></i><span>${escapeHTML(slot.label)}</span>${hint}
            </label>
            ${badge}
          </div>
          ${inputEl}
        </div>`;
    })
    .join("");

  container.innerHTML = `
    <div class="p-5 grid grid-cols-1 ${imageUrl ? "md:grid-cols-12" : ""} gap-5 items-start">
      ${
        imageUrl
          ? `<div class="md:col-span-6 space-y-2">
        <span class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <i class="fa-solid fa-microscope text-medi-500"></i> Foto Preparat / Objek
        </span>
        <div>${imageAreaHTML}</div>
      </div>`
          : ""
      }

      <div class="${imageUrl ? "md:col-span-6" : "w-full max-w-3xl"} space-y-4">
        <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5">
          <span class="text-[11px] font-bold uppercase tracking-wider text-medi-600 dark:text-medi-400">Instruksi Praktikum (${slots.length} Kolom Isian)</span>
          <p id="vignetteText" class="vignette-zoom mt-1 text-sm sm:text-[15px] font-medium text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">${escapeHTML(
            getQuestionText(q) || "Identifikasi preparat pada gambar dan lengkapi kolom jawaban di bawah."
          )}</p>
        </div>
        <div class="space-y-3">${fieldsHTML}</div>
        ${
          !submitted
            ? `<div class="flex justify-end">
                 <button type="button" id="clearPraktikumInputsBtn"
                         class="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition flex items-center gap-1.5">
                   <i class="fa-solid fa-eraser"></i> Kosongkan Isian
                 </button>
               </div>`
            : ""
        }
      </div>
    </div>`;

  if (!submitted) {
    container.querySelectorAll(".prak-input").forEach(el => {
      el.addEventListener("input", () => {
        if (typeof onChange === "function") onChange(collectPraktikumInputs(container));
      });
    });
    container.querySelector("#clearPraktikumInputsBtn")?.addEventListener("click", () => {
      if (typeof onClear === "function") onClear();
    });
  }
  bindImageFallbacks(container);
}

// Baca seluruh isian sesuai urutan kolom
export function collectPraktikumInputs(root = document) {
  return Array.from(root.querySelectorAll(".prak-input"))
    .sort((a, b) => Number(a.dataset.slotIdx) - Number(b.dataset.slotIdx))
    .map(el => el.value);
}
