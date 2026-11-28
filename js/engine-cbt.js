// ============================================================================
// CBT IRIS — CBT QUESTION RENDERER & STRUCTURED EXPLANATION ENGINE
// ============================================================================

import { STATE } from "./state.js";

// Helper untuk merender blok Pembahasan, Mnemonic, & Buzzword secara seragam
export function buildStructuredExplanationHTML(question) {
  const explanation = question.explanation || "Belum ada pembahasan tertulis untuk soal ini.";
  const mnemonic = question.mnemonic || "";
  const buzzwords = Array.isArray(question.buzzwords)
    ? question.buzzwords.filter(Boolean)
    : typeof question.buzzwords === "string" && question.buzzwords.trim()
      ? question.buzzwords.split(",").map(s => s.trim()).filter(Boolean)
      : [];

  let html = `
    <div class="space-y-3 text-sm">
      <!-- Pembahasan Mekanistik -->
      <div class="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5">
        <p class="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400 mb-1.5 flex items-center gap-1.5">
          <i class="fa-solid fa-book-open-reader"></i> Pembahasan & Analisis
        </p>
        <div class="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHTML(explanation)}</div>
      </div>
  `;

  // Mnemonic (jika tersedia)
  if (mnemonic) {
    html += `
      <div class="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 p-3.5">
        <p class="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 mb-1 flex items-center gap-1.5">
          <i class="fa-solid fa-brain"></i> Mnemonic / Jembatan Keledai
        </p>
        <div class="text-amber-900 dark:text-amber-100 leading-relaxed whitespace-pre-line">${escapeHTML(mnemonic)}</div>
      </div>
    `;
  }

  // Buzzwords (jika tersedia)
  if (buzzwords.length > 0) {
    html += `
      <div class="rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 p-3.5">
        <p class="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-2 flex items-center gap-1.5">
          <i class="fa-solid fa-tags"></i> Buzzword Kunci
        </p>
        <div class="flex flex-wrap gap-1.5">
          ${buzzwords
            .map(
              bw =>
                `<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700">${escapeHTML(bw)}</span>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  html += `</div>`;
  return html;
}

export function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============================================================================
// RENDER SOAL CBT KE CONTAINER UTAMA
// ============================================================================

export function renderCBTQuestion(question, existingAnswer, callbacks) {
  const container = document.getElementById("engineContainer");
  if (!container) return;

  const rawKeys = Array.isArray(question.answer_key)
    ? question.answer_key
    : [question.answer_key];
  const isMulti = rawKeys.filter(Boolean).length > 1;

  // Opsi terurut A, B, C, D, E
  const optionEntries = Object.entries(question.options || {})
    .filter(([_, val]) => val !== null && val !== undefined && String(val).trim() !== "")
    .sort(([a], [b]) => a.localeCompare(b));

  const selectedKeys = new Set(
    existingAnswer?.selected || []
  );
  const isLocked = Boolean(existingAnswer?.graded && STATE.mode === "instant");

  // Badge tipe jawaban (Single vs Multi)
  const badgeHTML = isMulti
    ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-fuchsia-100 dark:bg-fuchsia-900/40 text-fuchsia-700 dark:text-fuchsia-300">
         <i class="fa-solid fa-list-check"></i> Jawaban Ganda (${rawKeys.length} opsi benar)
       </span>`
    : `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">
         <i class="fa-regular fa-circle-dot"></i> Pilihan Tunggal
       </span>`;

  // Gambar pendukung jika soal CBT memiliki gambar (EKG, radiologi, kurva farmako, dll.)
  const imageHTML = question.image_url
    ? `<div class="mt-3 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-2 flex justify-center">
         <img src="${escapeHTML(question.image_url)}" alt="Gambar Soal"
              class="max-h-80 object-contain rounded-lg cursor-zoom-in"
              onclick="window.openZoomModal('${escapeHTML(question.image_url)}')">
       </div>`
    : "";

  // Render daftar opsi jawaban
  const optionsHTML = optionEntries
    .map(([letter, text]) => {
      const upper = letter.toUpperCase();
      const isSelected = selectedKeys.has(upper);
      const isCorrectKey = rawKeys.map(k => String(k).toUpperCase()).includes(upper);

      let cardClass =
        "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-400 dark:hover:border-brand-500";
      let badgeLetterClass =
        "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300";
      let statusIcon = "";

      if (isLocked) {
        if (isCorrectKey) {
          cardClass =
            "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-100";
          badgeLetterClass = "bg-emerald-500 text-white";
          statusIcon = `<i class="fa-solid fa-circle-check text-emerald-500 text-base shrink-0"></i>`;
        } else if (isSelected && !isCorrectKey) {
          cardClass =
            "border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100";
          badgeLetterClass = "bg-rose-500 text-white";
          statusIcon = `<i class="fa-solid fa-circle-xmark text-rose-500 text-base shrink-0"></i>`;
        } else {
          cardClass =
            "border-slate-200 dark:border-slate-800 opacity-60 bg-slate-50 dark:bg-slate-900/50";
        }
      } else if (isSelected) {
        cardClass =
          "border-brand-500 bg-brand-50 dark:bg-brand-900/30 ring-1 ring-brand-500";
        badgeLetterClass = "bg-brand-600 text-white";
      }

      return `
        <button type="button"
                data-option="${upper}"
                ${isLocked ? "disabled" : ""}
                class="cbt-opt-btn w-full text-left rounded-xl border-2 p-3.5 transition-all flex items-start gap-3 ${cardClass}">
          <span class="w-8 h-8 rounded-lg font-display font-bold text-sm flex items-center justify-center shrink-0 transition ${badgeLetterClass}">
            ${upper}
          </span>
          <span class="flex-1 text-sm sm:text-[15px] leading-relaxed pt-0.5">${escapeHTML(text)}</span>
          ${statusIcon}
        </button>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="space-y-4">
      <!-- Vignette & Gambar -->
      <div class="px-5 pt-4">
        <div class="mb-2.5 flex items-center justify-between flex-wrap gap-2">
          ${badgeHTML}
          ${
            question.image_url
              ? `<span class="text-[11px] font-semibold text-medi-600 dark:text-medi-400"><i class="fa-regular fa-image mr-1"></i>Klik gambar untuk memperbesar</span>`
              : ""
          }
        </div>
        <div id="vignetteText" class="vignette-zoom text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line text-[15px] sm:text-base">${escapeHTML(
          question.vignette || ""
        )}</div>
        ${imageHTML}
      </div>

      <!-- Pilihan Jawaban -->
      <div id="cbtOptionsWrap" class="px-5 pb-2 space-y-2.5">
        ${optionsHTML}
      </div>
    </div>
  `;

  // Pasang event listener pilihan opsi
  if (!isLocked) {
    container.querySelectorAll(".cbt-opt-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const opt = btn.dataset.option;
        callbacks.onToggleOption(opt, isMulti);
      });
    });
  }
}

// ============================================================================
// RENDER PANEL FEEDBACK INSTAN CBT
// ============================================================================

export function renderCBTFeedback(question, answerRecord) {
  const explainBox = document.getElementById("instantExplain");
  if (!explainBox) return;

  const grade = answerRecord.grade;
  const headerStyle = grade.isFullyCorrect
    ? "bg-emerald-500 text-white"
    : grade.isPartiallyCorrect
      ? "bg-amber-500 text-white"
      : "bg-rose-500 text-white";

  const statusText = grade.isFullyCorrect
    ? "Jawaban Tepat!"
    : grade.isPartiallyCorrect
      ? `Sebagian Tepat (Skor ${grade.score}%)`
      : "Jawaban Kurang Tepat";

  const statusIcon = grade.isFullyCorrect
    ? "fa-circle-check"
    : grade.isPartiallyCorrect
      ? "fa-circle-exclamation"
      : "fa-circle-xmark";

  explainBox.innerHTML = `
    <div class="px-5 py-3.5 ${headerStyle} flex items-center justify-between flex-wrap gap-2">
      <div class="flex items-center gap-2 font-display font-bold text-base">
        <i class="fa-solid ${statusIcon} text-lg"></i>
        <span>${statusText}</span>
      </div>
      <div class="text-xs font-semibold bg-black/20 px-3 py-1 rounded-full">
        Kunci: ${grade.correctKeys.join(", ")} · Pilihanmu: ${grade.userKeys.join(", ") || "-"}
      </div>
    </div>
    <div class="p-5">
      ${buildStructuredExplanationHTML(question)}
    </div>
  `;
  explainBox.classList.remove("hidden");
}