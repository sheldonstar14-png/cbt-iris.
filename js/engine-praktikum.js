// ============================================================================
// CBT IRIS — PRAKTIKUM QUESTION RENDERER (PREPARAT ZOOM & DYNAMIC 1..N FIELDS)
// ============================================================================

import { STATE } from "./state.js";
import { buildStructuredExplanationHTML, escapeHTML } from "./engine-cbt.js";

// Warna aksen berurutan untuk tiap kotak jawaban dinamis
const FIELD_ACCENTS = [
  { text: "text-teal-600 dark:text-teal-400", border: "focus:border-teal-500", icon: "fa-dna" },
  { text: "text-blue-600 dark:text-blue-400", border: "focus:border-blue-500", icon: "fa-layer-group" },
  { text: "text-purple-600 dark:text-purple-400", border: "focus:border-purple-500", icon: "fa-microscope" },
  { text: "text-amber-600 dark:text-amber-400", border: "focus:border-amber-500", icon: "fa-tag" }
];

export function getNormalizedFields(question) {
  if (Array.isArray(question.fields) && question.fields.length > 0) {
    return question.fields.map((f, idx) => ({
      key: f.key || `field_${idx}`,
      label: f.label || `Kolom ${idx + 1}`,
      placeholder: f.placeholder || `Isi ${f.label || "jawaban"} di sini...`,
      input_type: f.input_type || "text",
      match_mode: f.match_mode || "strict",
      accepted_answers: f.accepted_answers || []
    }));
  }

  // Fallback jika soal praktikum hanya punya 1 jawaban sederhana
  return [
    {
      key: "jawaban",
      label: "Identifikasi / Jawaban",
      placeholder: "Ketik jawaban identifikasi preparat...",
      input_type: "text",
      match_mode: "strict",
      accepted_answers: question.accepted_answers || []
    }
  ];
}

// ============================================================================
// RENDER SOAL PRAKTIKUM KE CONTAINER UTAMA
// ============================================================================

export function renderPraktikumQuestion(question, existingAnswer, callbacks) {
  const container = document.getElementById("engineContainer");
  if (!container) return;

  const fields = getNormalizedFields(question);
  const savedValues = existingAnswer?.fieldValues || {};
  const isLocked = Boolean(existingAnswer?.graded && STATE.mode === "instant");
  const fieldResults = existingAnswer?.grade?.fieldResults || {};

  // Render area gambar preparat
  const hasImage = Boolean(question.image_url && String(question.image_url).trim() !== "");
  const imageAreaHTML = hasImage
    ? `
      <div class="relative bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-center overflow-hidden min-h-[280px] sm:min-h-[360px] max-h-[65vh] p-2">
        <img id="praktikumPreparatImg"
             src="${escapeHTML(question.image_url)}"
             alt="Preparat Praktikum"
             onerror="this.closest('#praktikumImageFrame').innerHTML = window.renderMissingImagePlaceholder();"
             class="max-w-full max-h-[62vh] object-contain rounded-lg cursor-zoom-in transition-transform hover:scale-[1.01]"
             onclick="window.openZoomModal('${escapeHTML(question.image_url)}')">
      </div>
    `
    : `
      <div class="bg-amber-50 dark:bg-amber-950/30 rounded-xl border-2 border-dashed border-amber-300 dark:border-amber-800 p-8 text-center min-h-[260px] flex flex-col items-center justify-center">
        <i class="fa-regular fa-image text-4xl text-amber-500 mb-2"></i>
        <p class="font-display font-bold text-sm text-amber-800 dark:text-amber-200">Gambar Preparat Belum Tersedia</p>
        <p class="text-xs text-amber-700 dark:text-amber-300 mt-1 max-w-xs">Jika gambar pada soal ini belum terinput atau rusak, silakan laporkan agar segera diperbaiki.</p>
        <button type="button" onclick="window.openReportModalWithPreset('Gambar Tidak Muncul')"
                class="mt-3 px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition flex items-center gap-1.5">
          <i class="fa-solid fa-triangle-exclamation"></i> Laporkan Gambar Kosong
        </button>
      </div>
    `;

  // Render kotak isian dinamis (1 kolom, 3 kolom, atau N kolom)
  const fieldsHTML = fields
    .map((field, idx) => {
      const accent = FIELD_ACCENTS[idx % FIELD_ACCENTS.length];
      const currentVal = savedValues[field.key] || "";
      const res = fieldResults[field.key];

      let borderStateClass = `border-slate-200 dark:border-slate-700 ${accent.border}`;
      let statusBadge = "";

      if (isLocked && res) {
        if (res.isCorrect) {
          borderStateClass = "border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30";
          statusBadge = `<span class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Tepat</span>`;
        } else {
          borderStateClass = "border-rose-500 bg-rose-50/50 dark:bg-rose-950/30";
          statusBadge = `<span class="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1"><i class="fa-solid fa-circle-xmark"></i> Kunci: ${escapeHTML(res.primaryAnswer)}</span>`;
        }
      }

      const modeHint =
        field.match_mode === "keyword"
          ? `<span class="text-[10px] text-slate-400 font-normal">(kata kunci / deskripsi)</span>`
          : "";

      const inputElement =
        field.input_type === "textarea"
          ? `<textarea data-field-key="${escapeHTML(field.key)}"
                       rows="3"
                       ${isLocked ? "disabled" : ""}
                       placeholder="${escapeHTML(field.placeholder)}"
                       class="praktikum-field-input w-full px-3.5 py-2.5 rounded-xl border-2 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none transition resize-none ${borderStateClass}">${escapeHTML(currentVal)}</textarea>`
          : `<input type="text"
                    data-field-key="${escapeHTML(field.key)}"
                    value="${escapeHTML(currentVal)}"
                    ${isLocked ? "disabled" : ""}
                    placeholder="${escapeHTML(field.placeholder)}"
                    class="praktikum-field-input w-full px-3.5 py-2.5 rounded-xl border-2 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none transition ${borderStateClass}">`;

      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <label class="text-xs font-bold ${accent.text} flex items-center gap-1.5">
              <i class="fa-solid ${accent.icon}"></i>
              <span>${escapeHTML(field.label)}</span>
              ${modeHint}
            </label>
            ${statusBadge}
          </div>
          ${inputElement}
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
      <!-- Kiri: Panel Foto Preparat -->
      <div class="md:col-span-6 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <i class="fa-solid fa-microscope text-medi-500"></i> Foto Preparat / Objek
          </span>
          ${
            hasImage
              ? `<button type="button" onclick="window.openZoomModal('${escapeHTML(question.image_url)}')"
                         class="text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition flex items-center gap-1">
                   <i class="fa-solid fa-magnifying-glass-plus"></i> Perbesar
                 </button>`
              : ""
          }
        </div>
        <div id="praktikumImageFrame">
          ${imageAreaHTML}
        </div>
      </div>

      <!-- Kanan: Instruksi & Kotak Jawaban Dinamis -->
      <div class="md:col-span-6 space-y-4">
        <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5">
          <div class="flex items-center justify-between mb-1">
            <span class="text-[11px] font-bold uppercase tracking-wider text-medi-600 dark:text-medi-400">
              Instruksi Praktikum (${fields.length} Kolom Isian)
            </span>
          </div>
          <p id="vignetteText" class="vignette-zoom text-sm sm:text-[15px] font-medium text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">${escapeHTML(
            question.vignette || "Identifikasi preparat pada gambar dan lengkapi kolom jawaban di bawah."
          )}</p>
        </div>

        <div id="praktikumFieldsWrap" class="space-y-3">
          ${fieldsHTML}
        </div>

        ${
          !isLocked
            ? `<div class="flex justify-end">
                 <button type="button" id="clearPraktikumInputsBtn"
                         class="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition flex items-center gap-1.5">
                   <i class="fa-solid fa-eraser"></i> Kosongkan Isian
                 </button>
               </div>`
            : ""
        }
      </div>
    </div>
  `;

  // Listener untuk tombol kosongkan isian
  const clearBtn = document.getElementById("clearPraktikumInputsBtn");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      container.querySelectorAll(".praktikum-field-input").forEach(el => {
        el.value = "";
      });
      if (callbacks?.onClearFields) callbacks.onClearFields();
    });
  }
}

// Helper membaca nilai seluruh kolom input praktikum saat ini
export function collectPraktikumValues() {
  const values = {};
  document.querySelectorAll(".praktikum-field-input").forEach(el => {
    const key = el.dataset.fieldKey;
    if (key) values[key] = el.value.trim();
  });
  return values;
}

// ============================================================================
// RENDER PANEL FEEDBACK INSTAN PRAKTIKUM
// ============================================================================

export function renderPraktikumFeedback(question, answerRecord) {
  const explainBox = document.getElementById("instantExplain");
  if (!explainBox) return;

  const grade = answerRecord.grade;
  const headerStyle = grade.isFullyCorrect
    ? "bg-emerald-500 text-white"
    : grade.isPartiallyCorrect
      ? "bg-amber-500 text-white"
      : "bg-rose-500 text-white";

  const statusText = grade.isFullyCorrect
    ? "Identifikasi Benar Semua!"
    : grade.isPartiallyCorrect
      ? `Sebagian Benar (${grade.correctFields}/${grade.totalFields} Kolom · Skor ${grade.score}%)`
      : "Identifikasi Belum Tepat";

  const statusIcon = grade.isFullyCorrect
    ? "fa-circle-check"
    : grade.isPartiallyCorrect
      ? "fa-circle-exclamation"
      : "fa-circle-xmark";

  // Ringkasan koreksi per kolom
  const breakdownItems = Object.values(grade.fieldResults || {})
    .map(res => {
      const icon = res.isCorrect
        ? `<i class="fa-solid fa-circle-check text-emerald-500 mt-0.5"></i>`
        : `<i class="fa-solid fa-circle-xmark text-rose-500 mt-0.5"></i>`;
      return `
        <div class="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm">
          ${icon}
          <div class="flex-1 min-w-0">
            <p class="font-bold text-slate-700 dark:text-slate-200">${escapeHTML(res.label)}</p>
            <p class="text-slate-500 dark:text-slate-400">Jawabanmu: <span class="font-medium text-slate-700 dark:text-slate-200">${escapeHTML(res.userValue || "(kosong)")}</span></p>
            <p class="text-emerald-700 dark:text-emerald-400">Kunci Utama: <strong>${escapeHTML(res.primaryAnswer)}</strong></p>
          </div>
        </div>
      `;
    })
    .join("");

  explainBox.innerHTML = `
    <div class="px-5 py-3.5 ${headerStyle} flex items-center justify-between flex-wrap gap-2">
      <div class="flex items-center gap-2 font-display font-bold text-base">
        <i class="fa-solid ${statusIcon} text-lg"></i>
        <span>${statusText}</span>
      </div>
      <span class="text-xs font-semibold bg-black/20 px-3 py-1 rounded-full">
        Skor Soal: ${grade.score}%
      </span>
    </div>
    <div class="p-5 space-y-4">
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        ${breakdownItems}
      </div>
      ${buildStructuredExplanationHTML(question)}
    </div>
  `;
  explainBox.classList.remove("hidden");
}

// Placeholder global jika tag <img> gagal memuat URL gambar rusak
window.renderMissingImagePlaceholder = function () {
  return `
    <div class="p-6 text-center flex flex-col items-center justify-center">
      <i class="fa-solid fa-link-slash text-3xl text-rose-500 mb-2"></i>
      <p class="font-display font-bold text-sm text-rose-700 dark:text-rose-300">Gambar Gagal Dimuat / Rusak</p>
      <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">URL gambar tidak dapat diakses atau belum terunggah sempurna.</p>
      <button type="button" onclick="window.openReportModalWithPreset('Gambar Tidak Muncul')"
              class="mt-3 px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition">
        <i class="fa-solid fa-triangle-exclamation mr-1"></i> Laporkan ke Admin
      </button>
    </div>
  `;
};