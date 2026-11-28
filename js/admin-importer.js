/* =========================================================
   CBT IRIS — ADMIN IMPORTER & QUESTION MANAGER (js/admin-importer.js)
   Admin Guard, Bulk Parser (JSON/JS/DOCX/PDF/TXT), Upload Gambar & CRUD
   ========================================================= */

import "./firebase-config.js";
import { parseRawTextToQuestions, validateDraft } from "./question-parser.js";

const ADMIN_EMAIL = "s.winanda14@gmail.com";
const MAX_IMAGE_MB = 10;
const $ = id => document.getElementById(id);

let parsedQueue = [];
let cachedModules = [];
let currentManagedQuestions = [];

/* =========================================================
   UTILITIES
   ========================================================= */
function escapeHTML(str = "") {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
  const icons = { info: "fa-circle-info", success: "fa-circle-check", warn: "fa-triangle-exclamation", error: "fa-circle-xmark" };
  const el = document.createElement("div");
  el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-xs sm:text-sm font-semibold flex items-center gap-2.5 ${colors[type] || colors.info}`;
  el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHTML(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add("opacity-0", "transition-opacity", "duration-300");
    setTimeout(() => el.remove(), 320);
  }, 3500);
}

function slugifyId(str = "") {
  return (
    String(str)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "mod"
  );
}

const findModule = id => cachedModules.find(m => m.id === id);
const isPrakQuestion = (q, mod) => (q?.engineType ? q.engineType === "praktikum" : mod?.type === "praktikum");

// Upload satu gambar ke Cloudinary (dengan validasi tipe & ukuran)
async function uploadImageFile(file, folder = "preparat") {
  if (!file.type.startsWith("image/")) throw new Error(`"${file.name}" bukan file gambar.`);
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`"${file.name}" lebih dari ${MAX_IMAGE_MB} MB.`);
  const cleanName = `${Date.now()}_${file.name.replace(/\s+/g, "_")}`;
  return window.IrisDB.uploadPreparatImage(file, cleanName, folder);
}

/* =========================================================
   1. MODULES DROPDOWN & CREATE MODULE
   ========================================================= */
function syncImportTypeWithModule() {
  const mod = findModule($("targetModuleSelect")?.value);
  if (mod && $("importEngineType")) $("importEngineType").value = mod.type === "praktikum" ? "praktikum" : "cbt";
  $("prakPresetWrap")?.classList.toggle("hidden", $("importEngineType")?.value !== "praktikum");
}

async function refreshModulesDropdown() {
  try {
    cachedModules = await window.IrisDB.fetchModules();
    ["targetModuleSelect", "manageModuleSelect"].forEach(selId => {
      const sel = $(selId);
      if (!sel) return;
      const prevVal = sel.value;
      if (cachedModules.length === 0) {
        sel.innerHTML = `<option value="">-- Belum ada modul --</option>`;
      } else {
        sel.innerHTML = cachedModules
          .map(
            m => `<option value="${escapeHTML(m.id)}">${escapeHTML(m.title)} (${m.type === "praktikum" ? "Praktikum" : "CBT"} • ${m.questionCount || 0} soal)</option>`
          )
          .join("");
        if (prevVal && cachedModules.some(m => m.id === prevVal)) sel.value = prevVal;
      }
    });
    syncImportTypeWithModule();
  } catch (err) {
    console.error("Gagal memuat daftar modul:", err);
    showAdminToast("Gagal memuat daftar modul: " + err.message, "error");
  }
}

function initModuleCreator() {
  $("createModuleForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const title = $("newModTitle")?.value.trim();
    const description = $("newModSubtitle")?.value.trim() || "";
    const type = $("newModEngine")?.value || "cbt";
    if (!title) {
      showAdminToast("Judul modul tidak boleh kosong!", "warn");
      return;
    }

    const btn = $("createModuleBtn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;
    try {
      const id = `${slugifyId(title)}_${Date.now().toString(36)}`;
      await window.IrisDB.saveModule({ id, title, type, description, questionCount: 0 });
      $("newModTitle").value = "";
      $("newModSubtitle").value = "";
      await refreshModulesDropdown();
      if ($("targetModuleSelect")) $("targetModuleSelect").value = id;
      syncImportTypeWithModule();
      if ($("manageModuleSelect")) {
        $("manageModuleSelect").value = id;
        await loadSavedQuestionsManager(id);
      }
      showAdminToast(`Modul "${title}" berhasil dibuat!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal membuat modul: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-plus"></i> Simpan Modul ke Firestore`;
    }
  });
}

/* =========================================================
   2. BULK IMPORTER (JSON / JS ARRAY / PDF / DOCX / TXT)
   ========================================================= */
function renderParsedPreview() {
  const box = $("draftPreviewContainer");
  if (!box) return;

  const checks = parsedQueue.map(validateDraft);
  const invalidCount = checks.filter(c => c.errors.length > 0).length;

  $("draftCountBadge").textContent = `${parsedQueue.length} soal siap publish${invalidCount ? ` • ${invalidCount} bermasalah` : ""}`;
  $("publishBatchBtn").disabled = parsedQueue.length === 0;

  if (parsedQueue.length === 0) {
    box.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Belum ada draf soal.</p>`;
    return;
  }

  box.innerHTML = parsedQueue
    .map((q, idx) => {
      const isPrak = q.engineType === "praktikum";
      const { errors, warnings } = checks[idx];
      const keyInfo = isPrak
        ? (q.praktikumSlots || []).map(s => `${s.label}: ${s.acceptedAnswers.join(" / ")}`).join(" | ") || "-"
        : (q.correctAnswers || []).join(", ") || "-";

      return `
        <div class="rounded-xl border ${errors.length ? "border-rose-300 dark:border-rose-700 bg-rose-50/40 dark:bg-rose-950/20" : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"} p-3.5 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold text-brand-600 dark:text-brand-400">#${idx + 1} • ${escapeHTML(q.topic)} (${isPrak ? "Praktikum" : "CBT"})</span>
            <button type="button" data-remove-idx="${idx}" class="removePreviewBtn text-rose-500 hover:text-rose-700 text-xs font-semibold">
              <i class="fa-solid fa-trash-can"></i> Hapus
            </button>
          </div>
          <p class="text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-pre-line">${escapeHTML(q.question || "(Soal Bergambar)")}</p>
          ${errors.map(e => `<p class="text-[11px] font-semibold text-rose-600"><i class="fa-solid fa-circle-xmark mr-1"></i>${escapeHTML(e)}</p>`).join("")}
          ${warnings.map(w => `<p class="text-[11px] text-amber-600"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${escapeHTML(w)}</p>`).join("")}

          <div class="flex items-center gap-2">
            ${q.imageUrl ? `<img src="${escapeHTML(q.imageUrl)}" alt="" class="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0" />` : ""}
            <input type="text" data-draft-img="${idx}" value="${escapeHTML(q.imageUrl || "")}" placeholder="URL gambar (opsional)"
                   class="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px]" />
            <label class="cursor-pointer px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold shrink-0">
              <i class="fa-solid fa-cloud-arrow-up mr-1"></i> Upload
              <input type="file" accept="image/*" data-draft-file="${idx}" class="hidden" />
            </label>
          </div>
          <p class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Kunci: ${escapeHTML(keyInfo)}</p>
        </div>`;
    })
    .join("");

  box.querySelectorAll(".removePreviewBtn").forEach(btn =>
    btn.addEventListener("click", () => {
      parsedQueue.splice(Number(btn.dataset.removeIdx), 1);
      renderParsedPreview();
    })
  );

  box.querySelectorAll("[data-draft-img]").forEach(inp =>
    inp.addEventListener("change", () => {
      parsedQueue[Number(inp.dataset.draftImg)].imageUrl = inp.value.trim();
      renderParsedPreview();
    })
  );

  box.querySelectorAll("[data-draft-file]").forEach(inp =>
    inp.addEventListener("change", async () => {
      const file = inp.files?.[0];
      if (!file) return;
      const idx = Number(inp.dataset.draftFile);
      try {
        showAdminToast("Mengunggah gambar...", "info");
        parsedQueue[idx].imageUrl = await uploadImageFile(file);
        renderParsedPreview();
        showAdminToast("Gambar terpasang pada soal.", "success");
      } catch (err) {
        showAdminToast("Gagal upload gambar: " + err.message, "error");
      }
    })
  );
}

async function extractPdfText(file) {
  const buf = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
  let out = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    let line = "";
    let lastY = null;
    const flush = () => {
      if (line.trim()) out += line.trim() + "\n";
      line = "";
    };
    for (const it of content.items) {
      if (typeof it.str !== "string") continue;
      const y = it.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) flush(); // baris baru berdasarkan posisi Y
      line += it.str;
      lastY = y;
      if (it.hasEOL) flush();
    }
    flush();
    out += "\n";
  }
  return out;
}

function initBulkImporter() {
  $("importEngineType")?.addEventListener("change", e => {
    $("prakPresetWrap")?.classList.toggle("hidden", e.target.value !== "praktikum");
  });
  $("targetModuleSelect")?.addEventListener("change", syncImportTypeWithModule);

  $("pdfUploadInput")?.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    try {
      let text;
      if (ext === "docx") {
        if (!window.mammoth) throw new Error("Library DOCX belum termuat. Periksa koneksi internet.");
        text = (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value || "";
      } else if (ext === "pdf") {
        if (!window.pdfjsLib) throw new Error("Library PDF belum termuat. Periksa koneksi internet.");
        text = await extractPdfText(file);
      } else {
        text = await file.text();
      }
      $("rawImportTextarea").value = text;
      if ($("pdfExtractStatus")) $("pdfExtractStatus").textContent = `File "${file.name}" siap diparse.`;
      showAdminToast(`File "${file.name}" berhasil dibaca. Klik Parse & Pratinjau.`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal membaca file: " + err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  $("parseRawBtn")?.addEventListener("click", () => {
    const raw = $("rawImportTextarea")?.value || "";
    const fallbackType = $("importEngineType")?.value || findModule($("targetModuleSelect")?.value)?.type || "cbt";
    const defaultTopic = $("defaultTopicInput")?.value.trim() || "Umum";
    const prakPreset = $("prakFieldPreset")?.value || "3col";

    const items = parseRawTextToQuestions(raw, fallbackType, defaultTopic, prakPreset);
    if (items.length === 0) {
      showAdminToast("Tidak ada soal valid yang berhasil diparsing. Periksa format JSON/teks.", "warn");
      return;
    }
    parsedQueue = items;
    renderParsedPreview();
    const bad = items.filter(q => validateDraft(q).errors.length).length;
    showAdminToast(
      bad ? `${items.length} soal terbaca, ${bad} bermasalah — perbaiki/hapus sebelum publish.` : `${items.length} soal berhasil diparsing!`,
      bad ? "warn" : "success"
    );
  });

  $("publishBatchBtn")?.addEventListener("click", async () => {
    const moduleId = $("targetModuleSelect")?.value;
    if (!moduleId) return showAdminToast("Pilih modul tujuan terlebih dahulu!", "warn");
    if (parsedQueue.length === 0) return showAdminToast("Daftar pratinjau kosong. Parse soal terlebih dahulu!", "warn");

    const bad = parsedQueue.filter(q => validateDraft(q).errors.length).length;
    if (bad > 0) return showAdminToast(`${bad} draf masih bermasalah (ditandai merah). Hapus atau perbaiki dulu.`, "error");

    const btn = $("publishBatchBtn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan ${parsedQueue.length} soal...`;
    try {
      await window.IrisDB.saveQuestionsBatch(moduleId, parsedQueue);
      const savedCount = parsedQueue.length;
      parsedQueue = [];
      renderParsedPreview();
      $("rawImportTextarea").value = "";
      await refreshModulesDropdown();
      if ($("manageModuleSelect")?.value === moduleId) await loadSavedQuestionsManager(moduleId);
      showAdminToast(`${savedCount} soal berhasil disimpan ke Cloud Firestore!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan soal ke database: " + err.message, "error");
    } finally {
      btn.innerHTML = `<i class="fa-solid fa-database"></i> 2. Publish Semua ke Firestore`;
      btn.disabled = parsedQueue.length === 0;
    }
  });
}

/* =========================================================
   3. BULK PHOTO UPLOADER (CLOUDINARY)
   ========================================================= */
function initPhotoUploader() {
  $("uploadImagesBtn")?.addEventListener("click", async () => {
    const files = Array.from($("bulkImageInput")?.files || []);
    if (files.length === 0) return showAdminToast("Pilih minimal satu file foto terlebih dahulu!", "warn");

    const btn = $("uploadImagesBtn");
    const resultBox = $("uploadedImagesList");
    btn.disabled = true;

    const uploaded = [];
    const failed = [];
    for (let i = 0; i < files.length; i++) {
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengunggah ${i + 1}/${files.length}...`;
      try {
        uploaded.push({ name: files[i].name, url: await uploadImageFile(files[i]) });
      } catch (err) {
        failed.push(`${files[i].name}: ${err.message}`);
      }
    }

    if (resultBox) {
      resultBox.innerHTML =
        uploaded
          .map(
            item => `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <div class="flex items-center gap-2.5 min-w-0">
              <img src="${escapeHTML(item.url)}" alt="${escapeHTML(item.name)}" class="w-10 h-10 rounded-lg object-cover shrink-0 border" />
              <div class="min-w-0">
                <p class="font-bold truncate">${escapeHTML(item.name)}</p>
                <p class="text-[11px] text-brand-600 dark:text-brand-400 truncate">${escapeHTML(item.url)}</p>
              </div>
            </div>
            <button type="button" data-copy-url="${escapeHTML(item.url)}" class="copyUrlBtn px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold shrink-0">Salin URL</button>
          </div>`
          )
          .join("") + failed.map(f => `<p class="text-[11px] text-rose-600 px-1"><i class="fa-solid fa-circle-xmark mr-1"></i>${escapeHTML(f)}</p>`).join("");

      resultBox.querySelectorAll(".copyUrlBtn").forEach(copyBtn =>
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(copyBtn.dataset.copyUrl);
            showAdminToast("URL gambar disalin ke clipboard!", "success");
          } catch {
            showAdminToast("Gagal menyalin. Salin manual dari daftar.", "warn");
          }
        })
      );
    }

    if (uploaded.length) showAdminToast(`${uploaded.length} foto berhasil diunggah!`, "success");
    if (failed.length) showAdminToast(`${failed.length} foto gagal diunggah.`, "error");
    if (uploaded.length) $("bulkImageInput").value = "";
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Upload Foto Sekarang`;
  });
}

/* =========================================================
   4. SAVED QUESTIONS MANAGER (LIST, EDIT, DELETE)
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

    const mod = findModule(moduleId);
    listBox.innerHTML = currentManagedQuestions
      .map((q, idx) => {
        const isPrak = isPrakQuestion(q, mod);
        const keyText = isPrak
          ? (q.praktikumSlots || []).map(s => (s.acceptedAnswers || []).join("/")).join(" | ") || "-"
          : (Array.isArray(q.correctAnswers) ? q.correctAnswers.join(", ") : q.correctAnswer || "-") || "-";
        const img = q.imageUrl || q.image_url;

        return `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-4 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300 text-[10px] font-bold">#${idx + 1}</span>
              <span class="text-xs font-bold text-slate-600 dark:text-slate-300">${escapeHTML(q.topic || "Umum")}</span>
              <span class="text-[10px] font-bold text-slate-400 uppercase">${isPrak ? "Praktikum" : "CBT"}</span>
              ${img ? `<span class="px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 text-[10px] font-bold"><i class="fa-solid fa-image mr-1"></i>Bergambar</span>` : ""}
            </div>
            <p class="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-2">${escapeHTML(q.question || q.vignette || "(Soal Bergambar)")}</p>
            <p class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Kunci: ${escapeHTML(keyText)}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" data-edit-qid="${escapeHTML(q.id)}" class="editQuestionBtn px-3 py-1.5 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 hover:bg-amber-200 text-xs font-bold flex items-center gap-1">
              <i class="fa-solid fa-pen-to-square"></i> Edit
            </button>
            <button type="button" data-del-qid="${escapeHTML(q.id)}" class="deleteQuestionBtn px-3 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 hover:bg-rose-200 text-xs font-bold flex items-center gap-1">
              <i class="fa-solid fa-trash-can"></i> Hapus
            </button>
          </div>
        </div>`;
      })
      .join("");

    listBox.querySelectorAll(".editQuestionBtn").forEach(btn =>
      btn.addEventListener("click", () => {
        const q = currentManagedQuestions.find(item => item.id === btn.dataset.editQid);
        if (q) openEditQuestionModal(moduleId, q);
      })
    );

    listBox.querySelectorAll(".deleteQuestionBtn").forEach(btn =>
      btn.addEventListener("click", async () => {
        if (!confirm("Yakin ingin menghapus soal ini secara permanen?")) return;
        try {
          await window.IrisDB.deleteQuestion(moduleId, btn.dataset.delQid);
          await refreshModulesDropdown();
          await loadSavedQuestionsManager(moduleId);
          showAdminToast("Soal berhasil dihapus.", "success");
        } catch (err) {
          showAdminToast("Gagal menghapus soal: " + err.message, "error");
        }
      })
    );
  } catch (err) {
    console.error(err);
    listBox.innerHTML = `<p class="text-xs text-rose-500 py-4">Gagal memuat soal: ${escapeHTML(err.message)}</p>`;
  }
}

function updateEditImagePreview(url) {
  const img = $("editQImagePreview");
  if (!img) return;
  if (url) {
    img.src = url;
    img.classList.remove("hidden");
  } else {
    img.removeAttribute("src");
    img.classList.add("hidden");
  }
}

function openEditQuestionModal(moduleId, q) {
  const modal = $("quickEditModal");
  if (!modal) return;

  const isPrak = isPrakQuestion(q, findModule(moduleId));
  $("editModuleId").value = moduleId;
  $("editQId").value = q.id;
  $("editQTopic").value = q.topic || "Umum";
  $("editQVignette").value = q.question || q.vignette || "";
  $("editQImageUrl").value = q.imageUrl || q.image_url || "";
  $("editQNewImageFile").value = "";
  updateEditImagePreview($("editQImageUrl").value);

  $("editCbtFields")?.classList.toggle("hidden", isPrak);
  $("editPrakFields")?.classList.toggle("hidden", !isPrak);

  if (isPrak) {
    $("editPrakJson").value = JSON.stringify(q.praktikumSlots || [], null, 2);
  } else {
    const opts = q.options || {};
    ["A", "B", "C", "D", "E"].forEach(k => ($(`editOpt${k}`).value = opts[k] || ""));
    $("editCbtAnswerKey").value = Array.isArray(q.correctAnswers) ? q.correctAnswers.join(", ") : q.correctAnswer || "";
  }

  $("editQExplanation").value = q.explanation || "";
  $("editQMnemonic").value = q.mnemonic || "";
  $("editQBuzzwords").value = Array.isArray(q.buzzwords) ? q.buzzwords.join(", ") : q.buzzword || q.buzzwords || "";

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function closeEditModal() {
  $("quickEditModal")?.classList.add("hidden");
  $("quickEditModal")?.classList.remove("flex");
}

function initQuestionManagerControls() {
  $("manageModuleSelect")?.addEventListener("change", e => loadSavedQuestionsManager(e.target.value));
  $("closeEditModalBtn")?.addEventListener("click", closeEditModal);
  $("editQImageUrl")?.addEventListener("input", e => updateEditImagePreview(e.target.value.trim()));
  $("editQNewImageFile")?.addEventListener("change", e => {
    const f = e.target.files?.[0];
    if (f) updateEditImagePreview(URL.createObjectURL(f));
  });

  $("saveEditedQBtn")?.addEventListener("click", async () => {
    const moduleId = $("editModuleId")?.value;
    const questionId = $("editQId")?.value;
    if (!moduleId || !questionId) return;

    const existingQ = currentManagedQuestions.find(item => item.id === questionId);
    const isPrak = isPrakQuestion(existingQ, findModule(moduleId));

    const btn = $("saveEditedQBtn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

    try {
      let imageUrl = $("editQImageUrl")?.value.trim() || "";
      const newFile = $("editQNewImageFile")?.files?.[0];
      if (newFile) {
        showAdminToast("Mengunggah gambar pengganti...", "info");
        imageUrl = await uploadImageFile(newFile);
      }

      const updates = {
        engineType: isPrak ? "praktikum" : "cbt",
        topic: $("editQTopic")?.value.trim() || "Umum",
        question: $("editQVignette")?.value.trim() || "",
        imageUrl,
        explanation: $("editQExplanation")?.value.trim() || "",
        mnemonic: $("editQMnemonic")?.value.trim() || "",
        buzzword: $("editQBuzzwords")?.value.trim() || ""
      };

      if (isPrak) {
        let slots;
        try {
          slots = JSON.parse($("editPrakJson")?.value || "[]");
        } catch {
          throw new Error("JSON kolom praktikum tidak valid (cek tanda kutip/koma).");
        }
        if (!Array.isArray(slots) || slots.length === 0 || slots.some(s => !Array.isArray(s.acceptedAnswers) || s.acceptedAnswers.length === 0)) {
          throw new Error('Setiap kolom wajib punya "acceptedAnswers" berupa array yang tidak kosong.');
        }
        updates.praktikumSlots = slots;
      } else {
        const options = {};
        ["A", "B", "C", "D", "E"].forEach(k => {
          const val = $(`editOpt${k}`)?.value.trim();
          if (val) options[k] = val;
        });
        const correctAnswers = ($("editCbtAnswerKey")?.value || "")
          .split(/[,;\s]+/)
          .map(k => k.trim().toUpperCase())
          .filter(Boolean);

        if (Object.keys(options).length < 2) throw new Error("Minimal isi 2 pilihan jawaban.");
        if (correctAnswers.length === 0 || correctAnswers.some(k => !options[k])) {
          throw new Error("Kunci jawaban harus berupa huruf yang ada di pilihan (mis. A atau A, C).");
        }
        Object.assign(updates, {
          options,
          correctAnswers,
          correctAnswer: correctAnswers[0],
          isMultiple: correctAnswers.length > 1
        });
      }

      await window.IrisDB.updateQuestion(moduleId, questionId, updates);
      closeEditModal();
      await loadSavedQuestionsManager(moduleId);
      showAdminToast("Perubahan soal berhasil disimpan!", "success");
    } catch (err) {
      console.error(err);
      showAdminToast(err.message || "Gagal menyimpan perubahan soal", "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-check mr-1"></i> Simpan Perubahan`;
    }
  });
}

/* =========================================================
   5. QUESTION REPORTS INBOX (PENGADUAN SOAL)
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
      box.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">Belum ada laporan pengaduan soal masuk.</p>`;
      return;
    }

    box.innerHTML = reports
      .map(r => {
        const resolved = r.status === "resolved";
        return `
        <div class="rounded-xl border ${resolved ? "border-slate-200 dark:border-slate-800 opacity-65" : "border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"} p-3.5 space-y-1.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${resolved ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}">
              ${resolved ? "Selesai" : escapeHTML(r.category || "Kendala Soal")}
            </span>
            <span class="text-[10px] text-slate-500">${escapeHTML(r.moduleTitle || "")} • ${escapeHTML(r.reporterName || "Anonim")}</span>
          </div>
          <p class="text-xs font-semibold text-slate-700 dark:text-slate-200">Soal: "${escapeHTML(r.questionPreview || r.questionId || "-")}"</p>
          <p class="text-xs text-slate-600 dark:text-slate-300">${escapeHTML(r.description || "")}</p>
          ${
            !resolved
              ? `<div class="pt-1 flex justify-end">
                   <button type="button" data-resolve-rid="${escapeHTML(r.id)}" class="resolveReportBtn px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold">
                     <i class="fa-solid fa-check"></i> Tandai Selesai
                   </button>
                 </div>`
              : ""
          }
        </div>`;
      })
      .join("");

    box.querySelectorAll(".resolveReportBtn").forEach(btn =>
      btn.addEventListener("click", async () => {
        try {
          await window.IrisDB.resolveQuestionReport(btn.dataset.resolveRid);
          await loadReportsInbox();
          showAdminToast("Laporan ditandai selesai.", "success");
        } catch (err) {
          showAdminToast("Gagal memperbarui status laporan: " + err.message, "error");
        }
      })
    );
  } catch (err) {
    console.error("Gagal memuat laporan:", err);
    box.innerHTML = `<p class="text-xs text-rose-500 py-4">Gagal memuat laporan: ${escapeHTML(err.message)}</p>`;
  }
}

/* =========================================================
   BOOTSTRAP — GUARD KHUSUS ADMIN
   Halaman disembunyikan (class "invisible" di <body>) sampai login admin terverifikasi.
   Catatan: guard ini hanya UX. Keamanan sesungguhnya ada di firestore.rules.
   ========================================================= */
function boot() {
  initModuleCreator();
  initBulkImporter();
  initPhotoUploader();
  initQuestionManagerControls();
  $("refreshReportsBtn")?.addEventListener("click", loadReportsInbox);

  const { auth, sdk } = window.IrisFirebase;
  let initialized = false;

  sdk.onAuthStateChanged(auth, async user => {
    const email = String(user?.email || "").toLowerCase();
    if (!user || email !== ADMIN_EMAIL || user.emailVerified === false) {
      window.location.replace("index.html");
      return;
    }

    document.body.classList.remove("invisible");
    if (initialized) return;
    initialized = true;

    await refreshModulesDropdown();
    await loadReportsInbox();
    const initialModId = $("manageModuleSelect")?.value;
    if (initialModId) await loadSavedQuestionsManager(initialModId);
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
