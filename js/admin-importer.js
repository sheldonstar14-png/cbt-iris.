/* =========================================================
   CBT IRIS — ADMIN IMPORTER & QUESTION MANAGER (js/admin-importer.js)
   100% Matched to admin.html IDs + Auto-WebP + PDF Diktat Parser
   ========================================================= */

import "./firebase-config.js";

const $ = id => document.getElementById(id);

let parsedQueue = [];
let cachedModules = [];
let currentManagedQuestions = [];

/* =========================================================
   UTILITIES
   ========================================================= */
function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showAdminToast(msg, type = "info") {
  const box = $("adminToastBox");
  if (!box) return;
  const colors = {
    info: "bg-slate-800 text-white border-slate-700",
    success: "bg-emerald-600 text-white border-emerald-500",
    warn: "bg-amber-500 text-white border-amber-400",
    error: "bg-rose-600 text-white border-rose-500"
  };
  const icons = {
    info: "fa-circle-info",
    success: "fa-circle-check",
    warn: "fa-triangle-exclamation",
    error: "fa-circle-xmark"
  };
  const el = document.createElement("div");
  el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-xs sm:text-sm font-semibold flex items-center gap-2.5 ${colors[type] || colors.info}`;
  el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHTML(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add("opacity-0", "transition-opacity", "duration-300");
    setTimeout(() => el.remove(), 320);
  }, 3200);
}

function slugifyId(str = "") {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || `mod_${Date.now()}`;
}

/* =========================================================
   1. MODULES DROPDOWN & CREATE MODULE (#createModuleForm)
   ========================================================= */
async function refreshModulesDropdown() {
  try {
    cachedModules = await window.IrisDB.fetchModules();
    const selectors = ["targetModuleSelect", "manageModuleSelect"];

    selectors.forEach(selId => {
      const sel = $(selId);
      if (!sel) return;
      const prevVal = sel.value;

      if (cachedModules.length === 0) {
        sel.innerHTML = `<option value="">-- Belum ada modul --</option>`;
      } else {
        sel.innerHTML = cachedModules.map(m => `
          <option value="${escapeHTML(m.id)}">
            ${escapeHTML(m.title)} (${m.type === "praktikum" ? "Praktikum" : "CBT"} • ${m.questionCount || 0} soal)
          </option>
        `).join("");
        if (prevVal && cachedModules.some(m => m.id === prevVal)) {
          sel.value = prevVal;
        }
      }
    });
  } catch (err) {
    console.error("Gagal memuat daftar modul:", err);
    showAdminToast("Gagal memuat daftar modul: " + err.message, "error");
  }
}

function initModuleCreator() {
  const form = $("createModuleForm");
  if (!form) return;

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const title = $("newModTitle")?.value.trim();
    const description = $("newModSubtitle")?.value.trim() || "";
    const type = $("newModEngine")?.value || "cbt";

    if (!title) {
      showAdminToast("Nama modul tidak boleh kosong!", "warn");
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    const origHTML = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Menyimpan...`;

    try {
      const id = `${slugifyId(title)}_${Date.now().toString(36)}`;
      await window.IrisDB.saveModule({
        id,
        title,
        type,
        description,
        questionCount: 0
      });

      form.reset();
      await refreshModulesDropdown();

      if ($("targetModuleSelect")) $("targetModuleSelect").value = id;
      if ($("manageModuleSelect")) {
        $("manageModuleSelect").value = id;
        await loadSavedQuestionsManager(id);
      }

      showAdminToast(`Modul "${title}" berhasil dibuat!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal membuat modul: " + err.message, "error");
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = origHTML;
    }
  });
}

/* =========================================================
   2. BULK IMAGE UPLOADER + AUTO-WEBP (#bulkImageInput)
   ========================================================= */
async function convertFileToWebPBlob(file, quality = 0.84) {
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob(
        blob => resolve(blob || file),
        "image/webp",
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

function initPhotoUploader() {
  const uploadBtn = $("uploadImagesBtn");
  const fileInput = $("bulkImageInput");
  const listBox = $("uploadedImagesList");
  if (!uploadBtn || !fileInput) return;

  uploadBtn.addEventListener("click", async () => {
    const files = Array.from(fileInput.files || []);
    if (files.length === 0) {
      showAdminToast("Pilih minimal satu file foto terlebih dahulu!", "warn");
      return;
    }

    uploadBtn.disabled = true;
    const origHTML = uploadBtn.innerHTML;
    uploadBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengompres & Upload (${files.length})...`;

    const uploadedItems = [];
    try {
      for (const file of files) {
        const webpBlob = await convertFileToWebPBlob(file, 0.84);
        const baseName = file.name.replace(/\.[^.]+$/, "").replace(/\s+/g, "_");
        const cleanName = `${Date.now()}_${baseName}.webp`;
        const url = await window.IrisDB.uploadPreparatImage(webpBlob, cleanName, "preparat");
        uploadedItems.push({ name: `${baseName}.webp`, url });
      }

      if (listBox) {
        listBox.innerHTML = uploadedItems.map(item => `
          <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <img src="${escapeHTML(item.url)}" alt="${escapeHTML(item.name)}" class="w-9 h-9 rounded-lg object-cover shrink-0 border" />
              <div class="min-w-0">
                <p class="font-bold truncate text-[11px]">${escapeHTML(item.name)}</p>
                <p class="text-[10px] text-brand-600 dark:text-brand-400 truncate">${escapeHTML(item.url)}</p>
              </div>
            </div>
            <button type="button" data-copy-url="${escapeHTML(item.url)}"
                    class="copyUrlBtn px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold shrink-0">
              Salin
            </button>
          </div>
        `).join("");

        listBox.querySelectorAll(".copyUrlBtn").forEach(btn => {
          btn.addEventListener("click", async () => {
            await navigator.clipboard.writeText(btn.dataset.copyUrl);
            showAdminToast("URL gambar .webp disalin!", "success");
          });
        });
      }

      fileInput.value = "";
      showAdminToast(`${uploadedItems.length} foto berhasil dikompres & diunggah!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal mengunggah foto: " + err.message, "error");
    } finally {
      uploadBtn.disabled = false;
      uploadBtn.innerHTML = origHTML;
    }
  });
}

/* =========================================================
   3. PARSER (JSON / JS ARRAY / DIKTAT PDF / PRAKTIKUM)
   ========================================================= */
function buildDefaultPrakSlots(preset = "3col", rawAnswer = "") {
  const parts = String(rawAnswer || "").split("|").map(x => x.trim());
  if (preset === "1col") {
    return [
      {
        label: "Identifikasi Preparat / Struktur",
        acceptedAnswers: parts[0] ? parts[0].split("/").map(s => s.trim()).filter(Boolean) : []
      }
    ];
  }
  const labels = ["Spesies", "Stadium", "Karakteristik"];
  return labels.map((lbl, idx) => ({
    label: lbl,
    acceptedAnswers: parts[idx] ? parts[idx].split("/").map(s => s.trim()).filter(Boolean) : []
  }));
}

function normalizeQuestionObject(raw, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  if (!raw || typeof raw !== "object") return null;

  const questionText = String(raw.question || raw.vignette || raw.pertanyaan || raw.soal || "").trim();
  const topic = String(raw.topic || raw.topik || raw.subtopik || defaultTopic || "Umum").trim();
  const imageUrl = String(raw.imageUrl || raw.image || raw.gambar || "").trim();
  const explanation = String(raw.explanation || raw.pembahasan || "").trim();
  const mnemonic = String(raw.mnemonic || "").trim();
  const buzzword = String(raw.buzzword || (Array.isArray(raw.buzzwords) ? raw.buzzwords.join(", ") : "") || "").trim();
  const hint = String(raw.hint || raw.petunjuk || "").trim();

  const isPrak =
    raw.engineType === "praktikum" ||
    Array.isArray(raw.praktikumSlots) ||
    Array.isArray(raw.slots) ||
    fallbackType === "praktikum";

  if (isPrak) {
    let praktikumSlots = [];
    const rawSlots = raw.praktikumSlots || raw.slots || [];
    if (Array.isArray(rawSlots) && rawSlots.length > 0) {
      praktikumSlots = rawSlots.map((s, idx) => ({
        label: String(s.label || `Isian ${idx + 1}`).trim(),
        acceptedAnswers: Array.isArray(s.acceptedAnswers)
          ? s.acceptedAnswers.map(x => String(x).trim()).filter(Boolean)
          : String(s.acceptedAnswers || s.answer || "").split(/[/|]+/).map(x => x.trim()).filter(Boolean)
      })).filter(s => s.acceptedAnswers.length > 0);
    } else if (raw.answer || raw.kunci) {
      praktikumSlots = buildDefaultPrakSlots(prakPreset, raw.answer || raw.kunci)
        .filter(s => s.acceptedAnswers.length > 0);
    }

    if (!questionText && !imageUrl) return null;
    return {
      engineType: "praktikum",
      topic,
      question: questionText,
      imageUrl,
      praktikumSlots,
      explanation,
      mnemonic,
      buzzword,
      hint
    };
  }

  let options = {};
  if (Array.isArray(raw.options)) {
    const letters = ["A", "B", "C", "D", "E"];
    raw.options.forEach((opt, i) => {
      if (letters[i]) {
        options[letters[i]] = typeof opt === "object" ? String(opt.text || opt.label || "") : String(opt || "");
      }
    });
  } else if (raw.options && typeof raw.options === "object") {
    ["A", "B", "C", "D", "E"].forEach(k => {
      if (raw.options[k] !== undefined) options[k] = String(raw.options[k] || "").trim();
    });
  } else {
    ["A", "B", "C", "D", "E"].forEach(k => {
      const val = raw[k] || raw[`opt${k}`] || raw[`option${k}`];
      if (val !== undefined) options[k] = String(val || "").trim();
    });
  }

  let correctAnswers = [];
  if (Array.isArray(raw.correctAnswers)) {
    correctAnswers = raw.correctAnswers.map(k => String(k).trim().toUpperCase()).filter(Boolean);
  } else if (raw.correctAnswer || raw.answer || raw.kunci) {
    const rawAns = String(raw.correctAnswer || raw.answer || raw.kunci);
    correctAnswers = rawAns.split(/[,;|]+/).map(k => k.trim().toUpperCase()).filter(Boolean);
  }

  if (!questionText && !imageUrl) return null;

  return {
    engineType: "cbt",
    topic,
    question: questionText,
    imageUrl,
    options,
    correctAnswers,
    correctAnswer: correctAnswers[0] || "",
    isMultiple: correctAnswers.length > 1 || Boolean(raw.isMultiple),
    explanation,
    mnemonic,
    buzzword,
    hint
  };
}

function parseRawTextToQuestions(rawText, fallbackType = "cbt", defaultTopic = "Umum", prakPreset = "3col") {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  // 1. JSON Array / Object
  try {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [parsed];
    return arr.map(item => normalizeQuestionObject(item, fallbackType, defaultTopic, prakPreset)).filter(Boolean);
  } catch {
    // Lanjut ke JS Array
  }

  // 2. Potongan JS Array `[ { ... } ]`
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const slice = trimmed.slice(firstBracket, lastBracket + 1);
    try {
      const fn = new Function(`"use strict"; return (${slice});`);
      const evaluated = fn();
      if (Array.isArray(evaluated)) {
        return evaluated.map(item => normalizeQuestionObject(item, fallbackType, defaultTopic, prakPreset)).filter(Boolean);
      }
    } catch {
      // Lanjut ke parser blok teks / diktat PDF
    }
  }

  // 3. Parser Blok Soal Bernomor (A–E + Jawaban yang Benar + Penjelasan Mendetail)
  const blocks = trimmed
    .split(/\n\s*(?=(?:\d+[\.\)]\s+|SOAL\s*\d+|#))/i)
    .map(b => b.trim())
    .filter(Boolean);

  const results = [];
  blocks.forEach(block => {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return;

    let topic = defaultTopic || "Umum";
    let qLines = [];
    const options = {};
    let correctAnswers = [];
    let explanation = "";
    let mnemonic = "";
    let buzzword = "";
    let imageUrl = "";
    let inExplainMode = false;

    lines.forEach(line => {
      const topicMatch = line.match(/^(?:Topik|Topic)\s*:\s*(.+)$/i);
      const imgMatch = line.match(/^(?:Gambar|Image|URL)\s*:\s*(https?:\/\/\S+)$/i);
      const optMatch = line.match(/^([A-E])[\.\)]\s*(.+)$/i);
      const keyMatch = line.match(/^(?:Kunci|Jawaban(?:\s+yang\s+Benar)?|Answer)\s*:\s*(.+)$/i);
      const expMatch = line.match(/^(?:Pembahasan|Penjelasan(?:\s+Mendetail.*)?|Explanation)\s*:?\s*(.*)$/i);
      const mneMatch = line.match(/^(?:Mnemonic)\s*:\s*(.+)$/i);
      const buzMatch = line.match(/^(?:Buzzword)\s*:\s*(.+)$/i);

      if (topicMatch) {
        topic = topicMatch[1].trim();
      } else if (imgMatch) {
        imageUrl = imgMatch[1].trim();
      } else if (optMatch && !inExplainMode) {
        options[optMatch[1].toUpperCase()] = optMatch[2].trim();
      } else if (keyMatch) {
        const letters = keyMatch[1].match(/\b[A-E]\b/gi);
        if (letters) correctAnswers = letters.map(x => x.toUpperCase());
      } else if (expMatch) {
        inExplainMode = true;
        if (expMatch[1]) explanation += (explanation ? "\n" : "") + expMatch[1].trim();
      } else if (mneMatch) {
        mnemonic = mneMatch[1].trim();
      } else if (buzMatch) {
        buzzword = buzMatch[1].trim();
      } else if (inExplainMode) {
        explanation += (explanation ? "\n" : "") + line;
      } else {
        qLines.push(line.replace(/^(?:Soal\s*)?\d+[\.\):]\s*/i, ""));
      }
    });

    const questionText = qLines.join(" ").trim();
    if (questionText && Object.keys(options).length >= 2) {
      results.push({
        engineType: "cbt",
        topic,
        question: questionText,
        imageUrl,
        options,
        correctAnswers,
        correctAnswer: correctAnswers[0] || "",
        isMultiple: correctAnswers.length > 1,
        explanation: explanation.trim(),
        mnemonic,
        buzzword,
        hint: ""
      });
    }
  });

  return results;
}

function renderDraftPreview() {
  const box = $("draftPreviewContainer");
  const badge = $("draftCountBadge");
  const publishBtn = $("publishBatchBtn");

  if (badge) badge.textContent = `${parsedQueue.length} soal siap publish`;
  if (publishBtn) publishBtn.disabled = parsedQueue.length === 0;
  if (!box) return;

  if (parsedQueue.length === 0) {
    box.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Belum ada draf soal.</p>`;
    return;
  }

  box.innerHTML = parsedQueue.map((q, idx) => {
    const isPrak = q.engineType === "praktikum";
    const keyInfo = isPrak
      ? (q.praktikumSlots || []).map(s => `${s.label}: ${s.acceptedAnswers.join(" / ")}`).join(" | ")
      : (q.correctAnswers || []).join(", ") || "-";

    return `
      <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 bg-white dark:bg-slate-900 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-bold text-brand-600 dark:text-brand-400">
            #${idx + 1} • ${escapeHTML(q.topic)} (${isPrak ? "Praktikum" : "CBT"})
          </span>
          <button type="button" data-remove-idx="${idx}" class="removeDraftBtn text-rose-500 hover:text-rose-700 text-xs font-semibold">
            <i class="fa-solid fa-trash-can"></i> Hapus
          </button>
        </div>
        <p class="text-xs font-medium text-slate-800 dark:text-slate-100">${escapeHTML(q.question || "(Soal Bergambar)")}</p>
        ${q.imageUrl ? `<p class="text-[11px] text-teal-600 dark:text-teal-400 truncate"><i class="fa-solid fa-image mr-1"></i> ${escapeHTML(q.imageUrl)}</p>` : ""}
        <p class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Kunci: ${escapeHTML(keyInfo)}</p>
      </div>
    `;
  }).join("");

  box.querySelectorAll(".removeDraftBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      parsedQueue.splice(Number(btn.dataset.removeIdx), 1);
      renderDraftPreview();
    });
  });
}

function initBulkImporter() {
  const engineSel = $("importEngineType");
  const presetWrap = $("prakPresetWrap");
  engineSel?.addEventListener("change", () => {
    if (presetWrap) {
      presetWrap.classList.toggle("hidden", engineSel.value !== "praktikum");
    }
  });

  // Upload PDF (#pdfUploadInput)
  const pdfInput = $("pdfUploadInput");
  const pdfStatus = $("pdfExtractStatus");
  const rawTextarea = $("rawImportTextarea");

  pdfInput?.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (pdfStatus) {
        pdfStatus.textContent = `Sedang mengekstrak teks dari "${file.name}"...`;
      }
      showAdminToast(`Membaca PDF "${file.name}"...`, "info");

      const pdfLib = window.pdfjsLib;
      if (!pdfLib) {
        throw new Error("Library PDF.js belum termuat.");
      }
      pdfLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

      const buf = await file.arrayBuffer();
      const pdf = await pdfLib.getDocument({ data: new Uint8Array(buf) }).promise;

      let fullText = "";
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        let lastY = null;
        let pageLines = [];
        let currentLine = "";

        for (const item of content.items) {
          const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
            pageLines.push(currentLine.trim());
            currentLine = item.str || "";
          } else {
            currentLine += (currentLine && item.str ? " " : "") + (item.str || "");
          }
          if (y !== null) lastY = y;
        }
        if (currentLine.trim()) pageLines.push(currentLine.trim());
        fullText += pageLines.join("\n") + "\n\n";
      }

      if (!fullText.trim()) {
        throw new Error("PDF tidak berisi teks (kemungkinan hasil scan gambar).");
      }

      if (rawTextarea) rawTextarea.value = fullText.trim();
      if (pdfStatus) {
        pdfStatus.textContent = `Berhasil mengekstrak ${pdf.numPages} halaman dari "${file.name}". Klik "1. Parse & Pratinjau Soal".`;
      }
      showAdminToast(`Berhasil membaca "${file.name}" (${pdf.numPages} halaman)!`, "success");
    } catch (err) {
      console.error("Error PDF:", err);
      if (pdfStatus) pdfStatus.textContent = "Gagal membaca PDF: " + err.message;
      showAdminToast("Gagal membaca PDF: " + err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  // Tombol 1. Parse & Pratinjau Soal (#parseRawBtn)
  $("parseRawBtn")?.addEventListener("click", () => {
    const raw = rawTextarea?.value || "";
    const defaultTopic = $("defaultTopicInput")?.value.trim() || "Umum";
    const fallbackType = $("importEngineType")?.value || "cbt";
    const prakPreset = $("prakFieldPreset")?.value || "3col";

    const items = parseRawTextToQuestions(raw, fallbackType, defaultTopic, prakPreset);
    if (items.length === 0) {
      showAdminToast("Tidak ada soal valid yang berhasil diparsing. Periksa format soal atau JSON.", "warn");
      return;
    }

    parsedQueue = items;
    renderDraftPreview();
    showAdminToast(`${items.length} soal berhasil diparsing!`, "success");
  });

  // Tombol 2. Publish Semua ke Firestore (#publishBatchBtn)
  const publishBtn = $("publishBatchBtn");
  publishBtn?.addEventListener("click", async () => {
    const moduleId = $("targetModuleSelect")?.value;
    if (!moduleId) {
      showAdminToast("Pilih modul tujuan terlebih dahulu!", "warn");
      return;
    }
    if (parsedQueue.length === 0) {
      showAdminToast("Daftar draf soal masih kosong!", "warn");
      return;
    }

    publishBtn.disabled = true;
    const origHTML = publishBtn.innerHTML;
    publishBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan ${parsedQueue.length} soal...`;

    try {
      await window.IrisDB.saveQuestionsBatch(moduleId, parsedQueue);
      const savedCount = parsedQueue.length;
      parsedQueue = [];
      renderDraftPreview();
      if (rawTextarea) rawTextarea.value = "";

      await refreshModulesDropdown();
      if ($("manageModuleSelect")?.value === moduleId) {
        await loadSavedQuestionsManager(moduleId);
      }

      showAdminToast(`${savedCount} soal berhasil dipublish ke Firestore!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan ke Firestore: " + err.message, "error");
    } finally {
      publishBtn.innerHTML = origHTML;
      publishBtn.disabled = parsedQueue.length === 0;
    }
  });
}

/* =========================================================
   4. KELOLA & EDIT SOAL TERSIMPAN (#savedQuestionsList & #quickEditModal)
   ========================================================= */
async function loadSavedQuestionsManager(moduleId) {
  const listBox = $("savedQuestionsList");
  const countBadge = $("savedQuestionsCount");
  if (!listBox) return;

  if (!moduleId) {
    if (countBadge) countBadge.textContent = "0 soal tersimpan";
    listBox.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">Pilih modul untuk melihat daftar soal tersimpan.</p>`;
    return;
  }

  listBox.innerHTML = `<div class="py-6 text-center text-xs text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Memuat daftar soal...</div>`;

  try {
    currentManagedQuestions = await window.IrisDB.fetchQuestionsByModule(moduleId);
    if (countBadge) countBadge.textContent = `${currentManagedQuestions.length} soal tersimpan`;

    if (currentManagedQuestions.length === 0) {
      listBox.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">Belum ada soal tersimpan pada modul ini.</p>`;
      return;
    }

    listBox.innerHTML = currentManagedQuestions.map((q, idx) => {
      const isPrak = q.engineType === "praktikum";
      const keyText = isPrak
        ? (q.praktikumSlots || []).map(s => (s.acceptedAnswers || []).join("/")).join(" | ")
        : (Array.isArray(q.correctAnswers) ? q.correctAnswers.join(", ") : (q.correctAnswer || "-"));

      return `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-4 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300 text-[10px] font-bold">#${idx + 1}</span>
              <span class="text-xs font-bold text-slate-600 dark:text-slate-300">${escapeHTML(q.topic || "Umum")}</span>
              ${q.imageUrl ? `<span class="px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 text-[10px] font-bold"><i class="fa-solid fa-image mr-1"></i>Bergambar</span>` : ""}
            </div>
            <p class="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-2">${escapeHTML(q.question || q.vignette || "(Soal Bergambar)")}</p>
            <p class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Kunci: ${escapeHTML(keyText)}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" data-edit-qid="${escapeHTML(q.id)}"
                    class="editQuestionBtn px-3 py-1.5 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 hover:bg-amber-200 text-xs font-bold flex items-center gap-1">
              <i class="fa-solid fa-pen-to-square"></i> Edit
            </button>
            <button type="button" data-del-qid="${escapeHTML(q.id)}"
                    class="deleteQuestionBtn px-3 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 hover:bg-rose-200 text-xs font-bold flex items-center gap-1">
              <i class="fa-solid fa-trash-can"></i> Hapus
            </button>
          </div>
        </div>
      `;
    }).join("");

    listBox.querySelectorAll(".editQuestionBtn").forEach(btn => {
      btn.addEventListener("click", () => {
        const q = currentManagedQuestions.find(item => item.id === btn.dataset.editQid);
        if (q) openQuickEditModal(q);
      });
    });

    listBox.querySelectorAll(".deleteQuestionBtn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const qid = btn.dataset.delQid;
        if (!confirm("Yakin ingin menghapus soal ini secara permanen?")) return;
        try {
          await window.IrisDB.deleteQuestion(moduleId, qid);
          await loadSavedQuestionsManager(moduleId);
          await refreshModulesDropdown();
          showAdminToast("Soal berhasil dihapus.", "success");
        } catch (err) {
          showAdminToast("Gagal menghapus soal: " + err.message, "error");
        }
      });
    });
  } catch (err) {
    console.error(err);
    listBox.innerHTML = `<p class="text-xs text-rose-500 py-4">Gagal memuat soal: ${escapeHTML(err.message)}</p>`;
  }
}

function openQuickEditModal(q, reportId = "") {
  const modal = $("quickEditModal");
  if (!modal) return;

  $("editQId").value = q.id;
  $("editQReportId").value = reportId || "";
  $("editQTopic").value = q.topic || "Umum";
  $("editQVignette").value = q.question || q.vignette || "";
  $("editQImageUrl").value = q.imageUrl || "";
  if ($("editQNewImageFile")) $("editQNewImageFile").value = "";

  const isPrak = q.engineType === "praktikum";
  $("editCbtFields")?.classList.toggle("hidden", isPrak);
  $("editPrakFields")?.classList.toggle("hidden", !isPrak);

  if (isPrak) {
    $("editPrakJson").value = JSON.stringify(q.praktikumSlots || [], null, 2);
  } else {
    const opts = q.options || {};
    ["A", "B", "C", "D", "E"].forEach(k => {
      const el = $(`editOpt${k}`);
      if (el) el.value = opts[k] || "";
    });
    const keys = Array.isArray(q.correctAnswers) ? q.correctAnswers.join(", ") : (q.correctAnswer || "");
    $("editCbtAnswerKey").value = keys;
  }

  $("editQExplanation").value = q.explanation || "";
  $("editQMnemonic").value = q.mnemonic || "";
  $("editQBuzzwords").value = q.buzzword || "";

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function initQuestionManagerControls() {
  $("manageModuleSelect")?.addEventListener("change", async e => {
    await loadSavedQuestionsManager(e.target.value);
  });

  $("closeEditModalBtn")?.addEventListener("click", () => {
    $("quickEditModal")?.classList.add("hidden");
    $("quickEditModal")?.classList.remove("flex");
  });

  $("saveEditedQBtn")?.addEventListener("click", async () => {
    const moduleId = $("manageModuleSelect")?.value;
    const questionId = $("editQId")?.value;
    if (!moduleId || !questionId) return;

    const btn = $("saveEditedQBtn");
    const origHTML = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Menyimpan...`;

    try {
      let imageUrl = $("editQImageUrl")?.value.trim() || "";
      const newFile = $("editQNewImageFile")?.files?.[0];

      if (newFile) {
        showAdminToast("Mengunggah gambar baru...", "info");
        const webpBlob = await convertFileToWebPBlob(newFile, 0.84);
        const baseName = newFile.name.replace(/\.[^.]+$/, "").replace(/\s+/g, "_");
        imageUrl = await window.IrisDB.uploadPreparatImage(webpBlob, `${Date.now()}_${baseName}.webp`, "preparat");
      }

      const existingQ = currentManagedQuestions.find(item => item.id === questionId);
      const isPrak = existingQ?.engineType === "praktikum";

      const updates = {
        topic: $("editQTopic")?.value.trim() || "Umum",
        question: $("editQVignette")?.value.trim() || "",
        imageUrl,
        explanation: $("editQExplanation")?.value.trim() || "",
        mnemonic: $("editQMnemonic")?.value.trim() || "",
        buzzword: $("editQBuzzwords")?.value.trim() || ""
      };

      if (isPrak) {
        updates.praktikumSlots = JSON.parse($("editPrakJson")?.value || "[]");
      } else {
        const options = {};
        ["A", "B", "C", "D", "E"].forEach(k => {
          const val = $(`editOpt${k}`)?.value.trim();
          if (val !== undefined && val !== "") options[k] = val;
        });
        const correctAnswers = ($("editCbtAnswerKey")?.value || "")
          .split(/[,;\s]+/)
          .map(k => k.trim().toUpperCase())
          .filter(Boolean);

        updates.options = options;
        updates.correctAnswers = correctAnswers;
        updates.correctAnswer = correctAnswers[0] || "";
        updates.isMultiple = correctAnswers.length > 1;
      }

      await window.IrisDB.updateQuestion(moduleId, questionId, updates);

      const linkedReportId = $("editQReportId")?.value;
      if (linkedReportId) {
        await window.IrisDB.resolveQuestionReport(linkedReportId).catch(() => {});
        await loadReportsInbox();
      }

      $("quickEditModal")?.classList.add("hidden");
      $("quickEditModal")?.classList.remove("flex");
      await loadSavedQuestionsManager(moduleId);
      showAdminToast("Perubahan soal berhasil disimpan!", "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan perubahan soal: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHTML;
    }
  });
}

/* =========================================================
   5. KOTAK MASUK PENGADUAN SOAL (#reportsListContainer)
   ========================================================= */
async function loadReportsInbox() {
  const box = $("reportsListContainer");
  const badge = $("openReportsBadge");
  if (!box) return;

  try {
    const reports = await window.IrisDB.fetchQuestionReports();
    const openReports = reports.filter(r => r.status !== "resolved");
    if (badge) badge.textContent = `${openReports.length} Aktif`;

    if (reports.length === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-4">Belum ada pengaduan soal masuk.</p>`;
      return;
    }

    box.innerHTML = reports.map(r => {
      const resolved = r.status === "resolved";
      return `
        <div class="rounded-xl border ${resolved ? "border-slate-200 dark:border-slate-800 opacity-60" : "border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"} p-3 space-y-1.5 text-xs">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${resolved ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}">
              ${resolved ? "Selesai" : escapeHTML(r.category || "Kendala Soal")}
            </span>
            <span class="text-[10px] text-slate-500">${escapeHTML(r.moduleTitle || "")} • ${escapeHTML(r.reporterName || "Anonim")}</span>
          </div>
          <p class="font-semibold text-slate-700 dark:text-slate-200 line-clamp-1">"${escapeHTML(r.questionPreview || r.questionId || "-")}"</p>
          <p class="text-slate-600 dark:text-slate-300">${escapeHTML(r.description || "")}</p>
          ${!resolved ? `
            <div class="pt-1 flex justify-end gap-1.5">
              <button type="button" data-resolve-rid="${escapeHTML(r.id)}"
                      class="resolveReportBtn px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold">
                <i class="fa-solid fa-check"></i> Tandai Selesai
              </button>
            </div>
          ` : ""}
        </div>
      `;
    }).join("");

    box.querySelectorAll(".resolveReportBtn").forEach(btn => {
      btn.addEventListener("click", async () => {
        try {
          await window.IrisDB.resolveQuestionReport(btn.dataset.resolveRid);
          await loadReportsInbox();
          showAdminToast("Pengaduan ditandai selesai.", "success");
        } catch (err) {
          showAdminToast("Gagal memperbarui laporan: " + err.message, "error");
        }
      });
    });
  } catch (err) {
    console.error("Gagal memuat laporan:", err);
  }
}

/* =========================================================
   BOOTSTRAP
   ========================================================= */
document.addEventListener("DOMContentLoaded", async () => {
  initModuleCreator();
  initPhotoUploader();
  initBulkImporter();
  initQuestionManagerControls();

  $("refreshReportsBtn")?.addEventListener("click", loadReportsInbox);

  await refreshModulesDropdown();
  await loadReportsInbox();

  const initialModId = $("manageModuleSelect")?.value;
  if (initialModId) {
    await loadSavedQuestionsManager(initialModId);
  }
});