// ============================================================================
// CBT IRIS — CBT QUESTION RENDERER (SINGLE/MULTI-ANSWER, IMAGE & EXPLANATION)
// ============================================================================

import { STATE } from "./state.js";

export function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ============================================================================
// RENDER SOAL CBT KE CONTAINER UTAMA
// ============================================================================

export function renderCBTQuestion(question, existingAnswer, callbacks) {
  const container = document.getElementById("engineContainer");
  if (!container) return;

  const answerKeys = Array.isArray(question.answer_key)
    ? question.answer_key.map(k => String(k).toUpperCase().trim())
    : [String(question.answer_key || "").toUpperCase().trim()].filter(Boolean);

  const isMulti = answerKeys.length > 1;
  const selectedOptions = existingAnswer?.selected || [];
  const isLocked = Boolean(existingAnswer?.graded && STATE.mode === "instant");

  const modeBadge = isMulti
    ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-fuchsia-100 dark:bg-fuchsia-900/50 text-fuchsia-700 dark:text-fuchsia-300">
         <i class="fa-solid fa-square-check"></i> Pilihan Ganda (Pilih ${answerKeys.length} Jawaban)
       </span>`
    : `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300">
         <i class="fa-regular fa-circle-dot"></i> Pilihan Tunggal
       </span>`;

  // Gambar pendukung soal CBT (EKG, Radiologi, Kurva, Sediaan Obat, dll.)
  const hasImage = Boolean(question.image_url && String(question.image_url).trim() !== "");
  const imageSectionHTML = hasImage
    ? `
      <div id="cbtImageFrame" class="rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 flex flex-col items-center">
        <img src="${escapeHTML(question.image_url)}"
             alt="Ilustrasi Soal CBT"
             onerror="this.closest('#cbtImageFrame').innerHTML = window.renderMissingImagePlaceholder ? window.renderMissingImagePlaceholder() : '<p class=text-xs text-rose-500>Gambar gagal dimuat</p>';"
             onclick="window.openZoomModal('${escapeHTML(question.image_url)}')"
             class="max-h-72 sm:max-h-80 w-auto object-contain rounded-lg cursor-zoom-in transition-transform hover:scale-[1.01]" />
        <button type="button" onclick="window.openZoomModal('${escapeHTML(question.image_url)}')"
                class="mt-2 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 transition flex items-center gap-1">
          <i class="fa-solid fa-magnifying-glass-plus text-brand-500"></i> Klik untuk Perbesar Gambar
        </button>
      </div>
    `
    : "";

  const optionsObj = question.options || {};
  const optionLetters = Object.keys(optionsObj).sort();

  const optionsHTML = optionLetters
    .map(letter => {
      const optText = optionsObj[letter];
      const isSelected = selectedOptions.includes(letter);
      const isCorrectOpt = answerKeys.includes(letter);

      let cardStyle =
        "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-400 hover:bg-slate-50 dark:hover:bg-slate-800/70";
      let badgeStyle =
        "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200";
      let rightIcon = "";

      if (isLocked) {
        if (isCorrectOpt && isSelected) {
          cardStyle =
            "border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100";
          badgeStyle = "bg-emerald-500 text-white";
          rightIcon = `<i class="fa-solid fa-circle-check text-emerald-500 text-lg"></i>`;
        } else if (isCorrectOpt && !isSelected) {
          cardStyle =
            "border-emerald-500 border-dashed bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200";
          badgeStyle = "bg-emerald-600 text-white";
          rightIcon = `<span class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Kunci</span>`;
        } else if (!isCorrectOpt && isSelected) {
          cardStyle =
            "border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-950 dark:text-rose-100";
          badgeStyle = "bg-rose-500 text-white";
          rightIcon = `<i class="fa-solid fa-circle-xmark text-rose-500 text-lg"></i>`;
        }
      } else if (isSelected) {
        cardStyle =
          "border-brand-500 bg-brand-50/70 dark:bg-brand-950/40 text-brand-950 dark:text-brand-100 shadow-sm";
        badgeStyle = "bg-brand-600 text-white";
        rightIcon = isMulti
          ? `<i class="fa-solid fa-square-check text-brand-600 dark:text-brand-400 text-base"></i>`
          : `<i class="fa-solid fa-circle-dot text-brand-600 dark:text-brand-400 text-base"></i>`;
      }

      return `
        <button type="button"
                data-option="${escapeHTML(letter)}"
                ${isLocked ? "disabled" : ""}
                class="cbt-opt-btn w-full text-left rounded-xl border-2 p-3.5 transition-all flex items-center gap-3 ${cardStyle} ${isLocked ? "cursor-default" : "cursor-pointer"}">
          <span class="w-8 h-8 rounded-lg font-display font-bold text-sm flex items-center justify-center shrink-0 transition-colors ${badgeStyle}">
            ${escapeHTML(letter)}
          </span>
          <span class="flex-1 text-sm sm:text-[15px] leading-snug">${escapeHTML(optText)}</span>
          ${rightIcon ? `<span class="shrink-0 ml-1">${rightIcon}</span>` : ""}
        </button>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="p-5 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2">
        ${modeBadge}
        ${
          isMulti && !isLocked
            ? `<span class="text-xs text-slate-500 dark:text-slate-400">Terpilih: <strong>${selectedOptions.length}</strong> opsi</span>`
            : ""
        }
      </div>

      ${imageSectionHTML}

      <div id="vignetteText" class="vignette-zoom text-sm sm:text-base text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line font-normal">
        ${escapeHTML(question.vignette || "")}
      </div>

      <div id="cbtOptionsWrap" class="space-y-2.5 pt-1">
        ${optionsHTML}
      </div>
    </div>
  `;

  if (!isLocked && callbacks?.onToggleOption) {
    container.querySelectorAll(".cbt-opt-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const chosenLetter = btn.dataset.option;
        callbacks.onToggleOption(chosenLetter, isMulti);
      });
    });
  }
}

// ============================================================================
// RENDER PANEL FEEDBACK INSTAN (PEMBAHASAN, MNEMONIC, & BUZZWORD)
// ============================================================================

export function buildStructuredExplanationHTML(question) {
  const explanationText = question.explanation || "Belum ada pembahasan tertulis untuk soal ini.";
  const mnemonicText = question.mnemonic ? String(question.mnemonic).trim() : "";
  const buzzwords = Array.isArray(question.buzzwords)
    ? question.buzzwords.filter(Boolean)
    : typeof question.buzzwords === "string" && question.buzzwords.trim()
      ? question.buzzwords.split(",").map(s => s.trim()).filter(Boolean)
      : [];

  const mnemonicBlock = mnemonicText
    ? `
      <div class="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 p-3.5">
        <p class="font-display font-bold text-xs uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5 mb-1">
          <i class="fa-solid fa-brain text-amber-500"></i> Mnemonic / Jembatan Keledai
        </p>
        <p class="text-xs sm:text-sm text-amber-950 dark:text-amber-100 leading-relaxed whitespace-pre-line">${escapeHTML(mnemonicText)}</p>
      </div>
    `
    : "";

  const buzzwordBlock =
    buzzwords.length > 0
      ? `
      <div class="rounded-xl bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800/80 p-3.5">
        <p class="font-display font-bold text-xs uppercase tracking-wider text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5 mb-2">
          <i class="fa-solid fa-key text-indigo-500"></i> Buzzword & Kata Kunci Klinis
        </p>
        <div class="flex flex-wrap gap-1.5">
          ${buzzwords
            .map(
              bw =>
                `<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700">${escapeHTML(bw)}</span>`
            )
            .join("")}
        </div>
      </div>
    `
      : "";

  return `
    <div class="space-y-3 pt-1">
      <div class="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5">
        <p class="font-display font-bold text-xs uppercase tracking-wider text-brand-700 dark:text-brand-300 flex items-center gap-1.5 mb-1.5">
          <i class="fa-solid fa-book-medical text-brand-500"></i> Pembahasan & Mekanisme
        </p>
        <p class="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHTML(explanationText)}</p>
      </div>
      ${mnemonicBlock}
      ${buzzwordBlock}
    </div>
  `;
}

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
      : "Jawaban Belum Tepat";

  const statusIcon = grade.isFullyCorrect
    ? "fa-circle-check"
    : grade.isPartiallyCorrect
      ? "fa-circle-exclamation"
      : "fa-circle-xmark";

  const keyLabel = (grade.correctKeys || []).join(", ");

  explainBox.innerHTML = `
    <div class="px-5 py-3.5 ${headerStyle} flex items-center justify-between flex-wrap gap-2">
      <div class="flex items-center gap-2 font-display font-bold text-base">
        <i class="fa-solid ${statusIcon} text-lg"></i>
        <span>${statusText}</span>
      </div>
      <span class="text-xs font-semibold bg-black/20 px-3 py-1 rounded-full">
        Kunci Jawaban: ${escapeHTML(keyLabel)}
      </span>
    </div>
    <div class="p-5">
      ${buildStructuredExplanationHTML(question)}
    </div>
  `;
  explainBox.classList.remove("hidden");
}