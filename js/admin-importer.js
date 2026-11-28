/* =========================================================
   CBT IRIS — ADMIN IMPORTER & QUESTION MANAGER (js/admin-importer.js)
   Admin Guard, PDF/JSON/Bulk Parser, Image Upload & CRUD
   ========================================================= */

import "./firebase-config.js";

const ADMIN_EMAIL = "s.winanda14@gmail.com";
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
   1. MODULES DROPDOWN & CREATE MODULE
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
  const createBtn =
    $("createModuleBtn") ||
    Array.from(document.querySelectorAll("button")).find(b => /simpan modul|buat modul/i.test(b.textContent || ""));

  createBtn?.addEventListener("click", async () => {
    const title = ($("newModTitle") || $("modTitleInput"))?.value.trim();
    const type = ($("newModType") || $("modTypeSelect"))?.value || "cbt";
    const description = ($("newModDesc") || $("modDescInput"))?.value.trim() || "";

    if (!title) {
      showAdminToast("Judul modul tidak boleh kosong!", "warn");
      return;
    }

    createBtn.disabled = true;
    const origHTML = createBtn.innerHTML;
    createBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

    try {
      const id = `${slugifyId(title)}_${Date.now().toString(36)}`;
      await window.IrisDB.saveModule({
        id,
        title,
        type,
        description,
        questionCount: 0
      });

      if ($("newModTitle")) $("newModTitle").value = "";
      if ($("modTitleInput")) $("modTitleInput").value = "";
      if ($("newModDesc")) $("newModDesc").value = "";
      if ($("modDescInput")) $("modDescInput").value = "";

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
      createBtn.disabled = false;
      createBtn.innerHTML = origHTML;
    }
  });
}

/* =========================================================
   2. BULK QUESTION PARSER (JSON / JS ARRAY / DIKTAT PDF / TXT)
   ========================================================= */
function normalizeQuestionObject(raw, fallbackType = "cbt", defaultTopic = "Umum") {
  if (!raw || typeof raw !== "object") return null;

  const questionText = String(raw.question || raw.vignette || raw.pertanyaan || raw.soal || "").trim();
  const topic = String(raw.topic || raw.topik || raw.subtopik || defaultTopic || "Umum").trim();
  const imageUrl = String(raw.imageUrl || raw.image || raw.gambar || "").trim();
  const explanation = String(raw.explanation || raw.pembahasan || "").trim();
  const mnemonic = String(raw.mnemonic || "").trim();
  const buzzword = String(raw.buzzword || "").trim();
  const hint = String(raw.hint || raw.petunjuk || "").trim();

  const isPrak =
    raw.engineType === "praktikum" ||
    Array.isArray(raw.praktikumSlots) ||
    Array.isArray(raw.slots) ||
    fallbackType === "praktikum";

  if (isPrak && (Array.isArray(raw.praktikumSlots) || Array.isArray(raw.slots) || !raw.options)) {
    const rawSlots = raw.praktikumSlots || raw.slots || [];
    const praktikumSlots = rawSlots.map((s, idx) => ({
      label: String(s.label || `Isian ${idx + 1}`).trim(),
      acceptedAnswers: Array.isArray(s.acceptedAnswers)
        ? s.acceptedAnswers.map(x => String(x).trim()).filter(Boolean)
        : String(s.acceptedAnswers || s.answer || "").split("|").map(x => x.trim()).filter(Boolean)
    })).filter(s => s.acceptedAnswers.length > 0);

    if (praktikumSlots.length === 0 && raw.answer) {
      praktikumSlots.push({
        label: "Identifikasi Preparat",
        acceptedAnswers: String(raw.answer).split("|").map(x => x.trim()).filter(Boolean)
      });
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

function parseRawTextToQuestions(rawText, fallbackType = "cbt", defaultTopic = "Umum") {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  // 1. JSON Array / Object
  try {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [parsed];
    return arr.map(item => normalizeQuestionObject(item, fallbackType, defaultTopic)).filter(Boolean);
  } catch {
    // Lanjut ke JS Array
  }

  // 2. Ekstraksi potongan JS Array `[ { ... } ]`
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const slice = trimmed.slice(firstBracket, lastBracket + 1);
    try {
      const fn = new Function(`"use strict"; return (${slice});`);
      const evaluated = fn();
      if (Array.isArray(evaluated)) {
        return evaluated.map(item => normalizeQuestionObject(item, fallbackType, defaultTopic)).filter(Boolean);
      }
    } catch {
      // Lanjut ke parser blok teks / diktat
    }
  }

  // 3. Parser Blok Soal Bernomor (A-E + Kunci + Pembahasan)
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

function renderParsedPreview() {
  const box = $("previewListBox");
  const countBadge =
    $("previewCountBadge") ||
    Array.from(document.querySelectorAll("span, div")).find(el => /soal siap publish|soal siap simpan/i.test(el.textContent || ""));
  if (!box) return;

  if (countBadge) countBadge.textContent = `${parsedQueue.length} soal siap publish`;

  if (parsedQueue.length === 0) {
    box.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">Belum ada draf soal.</p>`;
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
          <button type="button" data-remove-idx="${idx}" class="removePreviewBtn text-rose-500 hover:text-rose-700 text-xs font-semibold">
            <i class="fa-solid fa-trash-can"></i> Hapus
          </button>
        </div>
        <p class="text-xs font-medium text-slate-800 dark:text-slate-100">${escapeHTML(q.question || "(Soal Bergambar)")}</p>
        ${q.imageUrl ? `<p class="text-[11px] text-medi-600 dark:text-medi-400 truncate"><i class="fa-solid fa-image mr-1"></i> ${escapeHTML(q.imageUrl)}</p>` : ""}
        <p class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Kunci: ${escapeHTML(keyInfo)}</p>
      </div>
    `;
  }).join("");

  box.querySelectorAll(".removePreviewBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.removeIdx);
      parsedQueue.splice(idx, 1);
      renderParsedPreview();
    });
  });
}

function initBulkImporter() {
  const allFileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
  let pdfInput =
    $("bulkFileInput") ||
    $("pdfFileInput") ||
    $("docFileInput") ||
    allFileInputs.find(el => el.id !== "preparatPhotoFiles" && !el.multiple);

  const pdfTriggerBtn =
    $("selectPdfBtn") ||
    Array.from(document.querySelectorAll("button, label")).find(el =>
      /pilih file pdf/i.test(el.textContent || "")
    );

  if (!pdfInput) {
    pdfInput = document.createElement("input");
    pdfInput.type = "file";
    pdfInput.accept = ".pdf,.json,.txt,.csv,.docx";
    pdfInput.className = "hidden";
    document.body.appendChild(pdfInput);
  }

  if (pdfTriggerBtn) {
    if (pdfTriggerBtn.tagName === "BUTTON") {
      pdfTriggerBtn.type = "button";
      pdfTriggerBtn.addEventListener("click", e => {
        e.preventDefault();
        pdfInput.click();
      });
    } else if (pdfTriggerBtn.tagName === "LABEL" && !pdfTriggerBtn.htmlFor) {
      pdfTriggerBtn.addEventListener("click", e => {
        e.preventDefault();
        pdfInput.click();
      });
    }
  }

  const targetTextarea =
    $("bulkTextInput") ||
    $("rawTextInput") ||
    document.querySelector("textarea");

  pdfInput.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = file.name.split(".").pop().toLowerCase();
    try {
      showAdminToast(`Membaca file "${file.name}"...`, "info");

      if (ext === "pdf") {
        const pdfLib = window.pdfjsLib || window["pdfjs-dist/build/pdf"];
        if (!pdfLib) {
          throw new Error("Library PDF.js belum termuat di admin.html.");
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
          throw new Error("PDF kosong atau berupa hasil scan gambar.");
        }
        if (targetTextarea) targetTextarea.value = fullText.trim();
      } else if (ext === "docx" && window.mammoth) {
        const buf = await file.arrayBuffer();
        const res = await window.mammoth.extractRawText({ arrayBuffer: buf });
        if (targetTextarea) targetTextarea.value = res.value || "";
      } else {
        const text = await file.text();
        if (targetTextarea) targetTextarea.value = text;
      }

      e.target.value = "";
      showAdminToast(`File "${file.name}" berhasil dibaca ke kotak teks!`, "success");
    } catch (err) {
      console.error("Gagal membaca file:", err);
      showAdminToast("Gagal membaca file: " + (err.message || err), "error");
    }
  });

  const parseBtn =
    $("parseBulkBtn") ||
    Array.from(document.querySelectorAll("button")).find(b => /parse/i.test(b.textContent || ""));
  parseBtn?.addEventListener("click", () => {
    const raw = targetTextarea?.value || "";
    const targetModId = $("targetModuleSelect")?.value || $("manageModuleSelect")?.value;
    const modObj = cachedModules.find(m => m.id === targetModId);
    const defaultTopic = ($("defaultTopicInput") || $("topicDefaultInput"))?.value.trim() || "Umum";
    const formatVal = ($("formatTypeSelect") || $("importFormatSelect"))?.value || "";
    const fallbackType = /praktikum/i.test(formatVal) ? "praktikum" : modObj?.type || "cbt";

    const items = parseRawTextToQuestions(raw, fallbackType, defaultTopic);
    if (items.length === 0) {
      showAdminToast("Tidak ada soal valid yang berhasil diparsing. Pastikan format soal memiliki opsi A-E atau JSON valid.", "warn");
      return;
    }

    parsedQueue = items;
    renderParsedPreview();
    showAdminToast(`${items.length} soal siap dipublish!`, "success");
  });

  const saveBtn =
    $("saveParsedBatchBtn") ||
    Array.from(document.querySelectorAll("button")).find(b => /publish/i.test(b.textContent || ""));
  saveBtn?.addEventListener("click", async () => {
    const moduleId = $("targetModuleSelect")?.value || $("manageModuleSelect")?.value;
    if (!moduleId) {
      showAdminToast("Pilih modul tujuan terlebih dahulu!", "warn");
      return;
    }
    if (parsedQueue.length === 0) {
      showAdminToast("Daftar pratinjau kosong. Klik Parse terlebih dahulu!", "warn");
      return;
    }

    saveBtn.disabled = true;
    const origHTML = saveBtn.innerHTML;
    saveBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan ${parsedQueue.length} soal...`;

    try {
      await window.IrisDB.saveQuestionsBatch(moduleId, parsedQueue);
      const count = parsedQueue.length;
      parsedQueue = [];
      renderParsedPreview();
      if (targetTextarea) targetTextarea.value = "";
      await refreshModulesDropdown();
      if ($("manageModuleSelect")?.value === moduleId) {
        await loadSavedQuestionsManager(moduleId);
      }
      showAdminToast(`${count} soal berhasil dipublish ke Firestore!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan soal: " + err.message, "error");
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = origHTML;
    }
  });
}

/* =========================================================
   3. BULK PHOTO UPLOADER (CLOUDINARY INTEGRATION)
   ========================================================= */
function initPhotoUploader() {
  const uploadBtn =
    $("uploadPhotosBtn") ||
    Array.from(document.querySelectorAll("button")).find(b => /upload.*webp|upload foto/i.test(b.textContent || ""));

  uploadBtn?.addEventListener("click", async () => {
    const photoInput =
      $("preparatPhotoFiles") ||
      Array.from(document.querySelectorAll('input[type="file"]')).find(el => el.multiple || /image/i.test(el.accept || ""));

    const files = Array.from(photoInput?.files || []);
    if (files.length === 0) {
      showAdminToast("Pilih minimal satu file foto terlebih dahulu!", "warn");
      return;
    }

    const resultBox = $("uploadedUrlsBox");
    uploadBtn.disabled = true;
    const origHTML = uploadBtn.innerHTML;
    uploadBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengunggah ${files.length} foto...`;

    const uploadedItems = [];
    try {
      for (const file of files) {
        const cleanName = `${Date.now()}_${file.name.replace(/\s+/g, "_")}`;
        const url = await window.IrisDB.uploadPreparatImage(file, cleanName, "preparat");
        uploadedItems.push({ name: file.name, url });
      }

      if (resultBox) {
        resultBox.classList.remove("hidden");
        resultBox.innerHTML = uploadedItems.map(item => `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <div class="flex items-center gap-2.5 min-w-0">
              <img src="${escapeHTML(item.url)}" alt="${escapeHTML(item.name)}" class="w-10 h-10 rounded-lg object-cover shrink-0 border" />
              <div class="min-w-0">
                <p class="font-bold truncate">${escapeHTML(item.name)}</p>
                <p class="text-[11px] text-brand-600 dark:text-brand-400 truncate">${escapeHTML(item.url)}</p>
              </div>
            </div>
            <button type="button" data-copy-url="${escapeHTML(item.url)}"
                    class="copyUrlBtn px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold shrink-0">
              Salin URL
            </button>
          </div>
        `).join("");

        resultBox.querySelectorAll(".copyUrlBtn").forEach(copyBtn => {
          copyBtn.addEventListener("click", async () => {
            await navigator.clipboard.writeText(copyBtn.dataset.copyUrl);
            showAdminToast("URL gambar disalin ke clipboard!", "success");
          });
        });
      }

      showAdminToast(`${uploadedItems.length} foto berhasil diunggah!`, "success");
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
   4. SAVED QUESTIONS MANAGER (LIST, EDIT + IMAGE UPLOAD, DELETE)
   ========================================================= */
async function loadSavedQuestionsManager(moduleId) {
  const listBox = $("savedQuestionsList");
  const countBadge = Array.from(document.querySelectorAll("span, div")).find(el =>
    /\d+\s+soal tersimpan/i.test(el.textContent || "")
  );
  if (!listBox) return;

  if (!moduleId) {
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
              ${q.imageUrl ? `<span class="px-2 py-0.5 rounded bg-medi-100 dark:bg-medi-900/40 text-medi-700 dark:text-medi-300 text-[10px] font-bold"><i class="fa-solid fa-image mr-1"></i>Bergambar</span>` : ""}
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
        if (q) openEditQuestionModal(moduleId, q);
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

function openEditQuestionModal(moduleId, q) {
  const modal = $("editQuestionModal");
  if (!modal) return;

  $("editModuleId").value = moduleId;
  $("editQuestionId").value = q.id;
  $("editTopic").value = q.topic || "Umum";
  $("editQuestionText").value = q.question || q.vignette || "";
  $("editImageUrl").value = q.imageUrl || "";
  if ($("editImageFile")) $("editImageFile").value = "";

  const opts = q.options || {};
  ["A", "B", "C", "D", "E"].forEach(k => {
    const el = $(`editOpt${k}`);
    if (el) el.value = opts[k] || "";
  });

  const keys = Array.isArray(q.correctAnswers) ? q.correctAnswers.join(", ") : (q.correctAnswer || "");
  if ($("editCorrectAnswers")) $("editCorrectAnswers").value = keys;
  if ($("editExplanation")) $("editExplanation").value = q.explanation || "";
  if ($("editMnemonic")) $("editMnemonic").value = q.mnemonic || "";
  if ($("editBuzzword")) $("editBuzzword").value = q.buzzword || "";

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function initQuestionManagerControls() {
  $("manageModuleSelect")?.addEventListener("change", async e => {
    await loadSavedQuestionsManager(e.target.value);
  });

  $("closeEditModalBtn")?.addEventListener("click", () => {
    $("editQuestionModal")?.classList.add("hidden");
    $("editQuestionModal")?.classList.remove("flex");
  });

  $("saveEditQuestionBtn")?.addEventListener("click", async () => {
    const moduleId = $("editModuleId")?.value;
    const questionId = $("editQuestionId")?.value;
    if (!moduleId || !questionId) return;

    const btn = $("saveEditQuestionBtn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

    try {
      let imageUrl = $("editImageUrl")?.value.trim() || "";
      const newFile = $("editImageFile")?.files?.[0];

      if (newFile) {
        showAdminToast("Mengunggah gambar pengganti...", "info");
        const cleanName = `${Date.now()}_${newFile.name.replace(/\s+/g, "_")}`;
        imageUrl = await window.IrisDB.uploadPreparatImage(newFile, cleanName, "preparat");
      }

      const options = {};
      ["A", "B", "C", "D", "E"].forEach(k => {
        const val = $(`editOpt${k}`)?.value.trim();
        if (val !== undefined && val !== "") options[k] = val;
      });

      const correctAnswers = ($("editCorrectAnswers")?.value || "")
        .split(/[,;\s]+/)
        .map(k => k.trim().toUpperCase())
        .filter(Boolean);

      const updates = {
        topic: $("editTopic")?.value.trim() || "Umum",
        question: $("editQuestionText")?.value.trim() || "",
        imageUrl,
        options,
        correctAnswers,
        correctAnswer: correctAnswers[0] || "",
        isMultiple: correctAnswers.length > 1,
        explanation: $("editExplanation")?.value.trim() || "",
        mnemonic: $("editMnemonic")?.value.trim() || "",
        buzzword: $("editBuzzword")?.value.trim() || ""
      };

      await window.IrisDB.updateQuestion(moduleId, questionId, updates);

      $("editQuestionModal")?.classList.add("hidden");
      $("editQuestionModal")?.classList.remove("flex");
      await loadSavedQuestionsManager(moduleId);
      showAdminToast("Perubahan soal berhasil disimpan!", "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan perubahan soal: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-check"></i> Simpan Perubahan`;
    }
  });
}

/* =========================================================
   5. QUESTION REPORTS INBOX (PENGADUAN SOAL)
   ========================================================= */
async function loadReportsInbox() {
  const box = $("reportsInboxList");
  const badge = $("openReportsCount");
  if (!box) return;

  try {
    const reports = await window.IrisDB.fetchQuestionReports();
    const openReports = reports.filter(r => r.status !== "resolved");
    if (badge) badge.textContent = `${openReports.length} Aktif`;

    if (reports.length === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">Belum ada laporan pengaduan soal masuk.</p>`;
      return;
    }

    box.innerHTML = reports.map(r => {
      const resolved = r.status === "resolved";
      return `
        <div class="rounded-xl border ${resolved ? "border-slate-200 dark:border-slate-800 opacity-65" : "border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"} p-4 space-y-2">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${resolved ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}">
              ${resolved ? "Selesai" : escapeHTML(r.category || "Kendala Soal")}
            </span>
            <span class="text-[11px] text-slate-500">${escapeHTML(r.moduleTitle || "")} • Pelapor: ${escapeHTML(r.reporterName || "Anonim")}</span>
          </div>
          <p class="text-xs font-semibold text-slate-700 dark:text-slate-200">Soal: "${escapeHTML(r.questionPreview || r.questionId || "-")}"</p>
          <p class="text-xs text-slate-600 dark:text-slate-300">${escapeHTML(r.description || "")}</p>
          ${!resolved ? `
            <div class="pt-1 flex justify-end">
              <button type="button" data-resolve-rid="${escapeHTML(r.id)}"
                      class="resolveReportBtn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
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
          showAdminToast("Laporan ditandai selesai.", "success");
        } catch (err) {
          showAdminToast("Gagal memperbarui status laporan: " + err.message, "error");
        }
      });
    });
  } catch (err) {
    console.error("Gagal memuat laporan:", err);
  }
}

/* =========================================================
   BOOTSTRAP WITH STRICT ADMIN EMAIL GUARD
   ========================================================= */
document.addEventListener("DOMContentLoaded", () => {
  initModuleCreator();
  initBulkImporter();
  initPhotoUploader();
  initQuestionManagerControls();

  const { auth, sdk } = window.IrisFirebase;
  sdk.onAuthStateChanged(auth, async user => {
    const email = String(user?.email || "").toLowerCase();
    if (!user || email !== ADMIN_EMAIL) {
      window.location.replace("index.html");
      return;
    }

    await refreshModulesDropdown();
    await loadReportsInbox();

    const initialModId = $("manageModuleSelect")?.value;
    if (initialModId) {
      await loadSavedQuestionsManager(initialModId);
    }
  });
});