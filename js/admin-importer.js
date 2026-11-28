// ============================================================================
// CBT IRIS — ADMIN IMPORTER, BULK IMAGE WEBP, QUESTION MANAGER & REPORTS
// ============================================================================

import { IrisDB } from "./firebase-config.js";
import { escapeHTML } from "./engine-cbt.js";

let parsedDraftQuestions = [];
let allModulesCache = [];
let allReportsCache = [];

function showAdminToast(msg, type = "info") {
  const box = document.getElementById("adminToastBox");
  if (!box) return;
  const colors = {
    info: "bg-slate-800 text-white",
    success: "bg-emerald-600 text-white",
    warning: "bg-amber-500 text-white",
    error: "bg-rose-600 text-white"
  };
  const el = document.createElement("div");
  el.className = `px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-semibold transition-all ${colors[type] || colors.info}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ============================================================================
// 1. KOMPRESI GAMBAR KE WEBP & UPLOAD KE FIREBASE STORAGE
// ============================================================================

async function compressImageToWebP(file, maxWidth = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          blob => {
            if (blob) resolve(blob);
            else reject(new Error("Gagal mengonversi gambar ke WebP"));
          },
          "image/webp",
          quality
        );
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleBulkImageUpload() {
  const input = document.getElementById("bulkImageInput");
  const listBox = document.getElementById("uploadedImagesList");
  const files = Array.from(input?.files || []);

  if (files.length === 0) {
    showAdminToast("Pilih minimal satu file gambar terlebih dahulu", "warning");
    return;
  }

  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const btn = document.getElementById("uploadImagesBtn");
  btn.disabled = true;
  listBox.innerHTML = "";

  const uploadedResults = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengunggah ${i + 1}/${files.length}...`;

    try {
      const webpBlob = await compressImageToWebP(file);
      const webpName = file.name.replace(/\.[^.]+$/, ".webp");
      const url = await IrisDB.uploadPreparatImage(webpBlob, webpName, "preparat");

      uploadedResults.push({ originalName: file.name, url });

      if (parsedDraftQuestions[i]) {
        parsedDraftQuestions[i].image_url = url;
      }

      listBox.innerHTML += `
        <div class="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <img src="${url}" class="w-9 h-9 rounded object-cover shrink-0" />
            <div class="min-w-0">
              <p class="font-bold truncate">#${i + 1} · ${escapeHTML(file.name)}</p>
              <p class="text-[10px] text-emerald-600 dark:text-emerald-400 truncate">${url}</p>
            </div>
          </div>
          <button type="button" onclick="navigator.clipboard.writeText('${url}')"
                  class="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 hover:bg-brand-500 hover:text-white text-[10px] font-semibold shrink-0">
            Salin URL
          </button>
        </div>
      `;
    } catch (err) {
      showAdminToast(`Gagal upload ${file.name}: ${err.message}`, "error");
    }
  }

  btn.disabled = false;
  btn.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Upload & Kompres ke WebP`;

  if (parsedDraftQuestions.length > 0) {
    renderDraftPreviewList();
    showAdminToast(`${uploadedResults.length} gambar berhasil dipasangkan otomatis ke draf soal!`, "success");
  } else {
    showAdminToast(`${uploadedResults.length} gambar berhasil diunggah ke Firebase Storage`, "success");
  }
}

// ============================================================================
// 2. EKSTRAKSI TEKS DARI FILE PDF
// ============================================================================

async function handlePdfFileExtract(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const statusEl = document.getElementById("pdfExtractStatus");
  statusEl.textContent = `Membaca file PDF "${file.name}"...`;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdfjsLib = window.pdfjsLib;
    if (!pdfjsLib) throw new Error("Library PDF.js belum termuat");

    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let rawJoined = "";

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      statusEl.textContent = `Mengekstrak halaman ${pageNum} dari ${pdf.numPages}...`;
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();

      let lastY = null;
      let pageText = "";
      for (const item of textContent.items) {
        const y = item.transform ? item.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          pageText += "\n" + item.str;
        } else {
          pageText += (pageText.endsWith(" ") || item.str.startsWith(" ") ? "" : " ") + item.str;
        }
        lastY = y;
      }
      rawJoined += "\n" + pageText;
    }

    const normalized = rawJoined
      .replace(/\s+(\d{1,3}\.\s+(?=[A-Z]))/g, "\n$1")
      .replace(/\s+(Jawaban yang Benar\s*:)/gi, "\n$1")
      .replace(/\s+(Penjelasan Mendetail Setiap Opsi\s*:)/gi, "\n$1")
      .replace(/\s+(Ringkasan Belajar)/gi, "\n$1")
      .trim();

    document.getElementById("rawImportTextarea").value = normalized;
    statusEl.textContent = `Berhasil mengekstrak ${pdf.numPages} halaman PDF. Klik "1. Parse & Pratinjau Soal".`;
    showAdminToast(`Teks dari ${pdf.numPages} halaman PDF siap diparse!`, "success");
  } catch (err) {
    statusEl.textContent = `Gagal membaca PDF: ${err.message}`;
    showAdminToast("Gagal mengekstrak PDF: " + err.message, "error");
  }
}

// ============================================================================
// 3. PARSER OTOMATIS SOAL (JSON / DIKTAT PDF / TEKS STANDAR)
// ============================================================================

function parseRawInputToQuestions() {
  const raw = document.getElementById("rawImportTextarea").value.trim();
  const moduleId = document.getElementById("targetModuleSelect").value;
  const defaultTopic = document.getElementById("defaultTopicInput").value.trim() || "Umum";
  const engineType = document.getElementById("importEngineType").value;
  const prakFieldPreset = document.getElementById("prakFieldPreset").value;

  if (!moduleId) {
    showAdminToast("Pilih atau buat Modul tujuan terlebih dahulu", "warning");
    return;
  }
  if (!raw) {
    showAdminToast("Tempelkan teks soal, JSON, atau unggah PDF terlebih dahulu", "warning");
    return;
  }

  if (raw.startsWith("[") || raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      parsedDraftQuestions = arr.map((item, idx) => ({
        order: item.order ?? idx + 1,
        module_id: moduleId,
        engine_type: item.engine_type || engineType,
        topic: item.topic || defaultTopic,
        vignette: item.vignette || item.question || "",
        image_url: item.image_url || item.gambar || "",
        options: item.options || {},
        answer_key: Array.isArray(item.answer_key)
          ? item.answer_key
          : item.answer_key
            ? [item.answer_key]
            : ["A"],
        fields: item.fields || [],
        explanation: item.explanation || item.pembahasan || "",
        mnemonic: item.mnemonic || "",
        buzzwords: Array.isArray(item.buzzwords)
          ? item.buzzwords
          : typeof item.buzzwords === "string"
            ? item.buzzwords.split(",").map(s => s.trim()).filter(Boolean)
            : []
      }));

      renderDraftPreviewList();
      showAdminToast(`Berhasil memuat ${parsedDraftQuestions.length} soal dari JSON!`, "success");
      return;
    } catch (err) {
      showAdminToast("Format JSON tidak valid: " + err.message, "error");
      return;
    }
  }

  const preparedText = raw
    .replace(/(^|\s)(\d{1,3}[\.\)]\s+(?=[A-Z]))/g, "\n$2")
    .replace(/\s*(Jawaban yang Benar\s*:)/gi, "\n$1")
    .replace(/\s*(Penjelasan Mendetail Setiap Opsi\s*:)/gi, "\n$1")
    .replace(/\s*(?:💡\s*)?(Ringkasan Belajar)/gi, "\n$1")
    .trim();

  const blocks = preparedText
    .split(/\n(?=\d{1,3}[\.\)]\s)/)
    .map(b => b.trim())
    .filter(Boolean);

  parsedDraftQuestions = blocks.map((block, idx) => {
    const cleanBlock = block.replace(/^\d{1,3}[\.\)]\s*/, "").trim();
    const isDiktatFormat = /Jawaban yang Benar\s*:/i.test(cleanBlock);

    if (engineType === "cbt" && isDiktatFormat) {
      const vignettePart = cleanBlock.split(/Jawaban yang Benar\s*:/i)[0].trim();

      const ansHeaderMatch = cleanBlock.match(/Jawaban yang Benar\s*:\s*([a-eA-E])[\.\)]/i);
      const answerKey = ansHeaderMatch ? [ansHeaderMatch[1].toUpperCase()] : ["A"];

      const detailSectionMatch = cleanBlock.match(
        /Penjelasan Mendetail Setiap Opsi\s*:([\s\S]*?)(?=Ringkasan Belajar|Mnemonic\s*:|Buzzwords?\s*:|$)/i
      );
      const detailSection = detailSectionMatch ? detailSectionMatch[1].trim() : "";

      const options = {};
      const optionExplanations = [];

      const optItemRegex =
        /(?:^|[\n•●▪\-])\s*([a-eA-E])[\.\)]\s*([\s\S]*?)\s*\((BENAR|SALAH[^\)]*)\)\s*([\s\S]*?)(?=(?:[\n•●▪\-])\s*[a-eA-E][\.\)]\s|$)/gi;

      let match;
      while ((match = optItemRegex.exec(detailSection)) !== null) {
        const letter = match[1].toUpperCase();
        const optText = match[2].replace(/\s+/g, " ").trim();
        const statusLabel = match[3].toUpperCase().trim();
        const optExplain = match[4].replace(/\s+/g, " ").trim();

        options[letter] = optText;
        optionExplanations.push(`• ${letter} (${statusLabel}): ${optExplain}`);
      }

      if (Object.keys(options).length === 0 && detailSection) {
        const letters = ["a", "b", "c", "d", "e"];
        letters.forEach((letLow, i) => {
          const nextLet = letters[i + 1];
          const fallbackRe = nextLet
            ? new RegExp(`(?:^|[\\n•●▪\\-])\\s*${letLow}[\\.\\)]\\s*([\\s\\S]*?)(?=(?:[\\n•●▪\\-])\\s*${nextLet}[\\.\\)]\\s|$)`, "i")
            : new RegExp(`(?:^|[\\n•●▪\\-])\\s*${letLow}[\\.\\)]\\s*([\\s\\S]*)$`, "i");
          const fm = detailSection.match(fallbackRe);
          if (fm) {
            const seg = fm[1].replace(/\s+/g, " ").trim();
            options[letLow.toUpperCase()] = seg.split(/[.!?]/)[0].trim();
            optionExplanations.push(`• ${letLow.toUpperCase()}: ${seg}`);
          }
        });
      }

      const mnemonicMatch = cleanBlock.match(/Mnemonic\s*:\s*([\s\S]*?)(?=(?:[•●▪\-]\s*)?Buzzwords?\s*:|(?:[•●▪\-]\s*)?Pitfall\s*:|$)/i);
      const buzzwordMatch = cleanBlock.match(/Buzzwords?\s*:\s*([\s\S]*?)(?=(?:[•●▪\-]\s*)?Pitfall\s*:|(?:[•●▪\-]\s*)?Mnemonic\s*:|$)/i);
      const pitfallMatch = cleanBlock.match(/Pitfall\s*:\s*([\s\S]*)$/i);

      const mnemonic = mnemonicMatch ? mnemonicMatch[1].replace(/[•●▪\-\s]+$/, "").trim() : "";
      const buzzwords = buzzwordMatch
        ? buzzwordMatch[1]
            .replace(/[•●▪\-\s]+$/, "")
            .split(/[,;|]/)
            .map(s => s.trim())
            .filter(Boolean)
        : [];
      const pitfallText = pitfallMatch ? `\n\n⚠️ Pitfall: ${pitfallMatch[1].trim()}` : "";

      return {
        order: idx + 1,
        module_id: moduleId,
        engine_type: "cbt",
        topic: defaultTopic,
        vignette: vignettePart,
        image_url: "",
        options,
        answer_key: answerKey,
        explanation: `${optionExplanations.join("\n")}${pitfallText}`.trim(),
        mnemonic,
        buzzwords
      };
    }

    const topicMatch = cleanBlock.match(/(?:Topik|Topic)\s*:\s*(.+)/i);
    const explainMatch = cleanBlock.match(/(?:Pembahasan|Explanation)\s*:\s*([\s\S]*?)(?=\n(?:Mnemonic|Buzzword|Gambar|Jawaban|Kunci|Spesies|Stadium|Karakteristik)\s*:|$)/i);
    const mnemonicMatch = cleanBlock.match(/(?:Mnemonic|Jembatan Keledai)\s*:\s*([\s\S]*?)(?=\n(?:Buzzword|Pembahasan|Gambar)\s*:|$)/i);
    const buzzwordMatch = cleanBlock.match(/(?:Buzzword|Buzzwords|Kata Kunci)\s*:\s*(.+)/i);
    const imageMatch = cleanBlock.match(/(?:Gambar|Image|URL)\s*:\s*(https?:\/\/\S+)/i);

    const topic = topicMatch ? topicMatch[1].trim() : defaultTopic;
    const explanation = explainMatch ? explainMatch[1].trim() : "";
    const mnemonic = mnemonicMatch ? mnemonicMatch[1].trim() : "";
    const buzzwords = buzzwordMatch
      ? buzzwordMatch[1].split(/[,;|]/).map(s => s.trim()).filter(Boolean)
      : [];
    const imageUrl = imageMatch ? imageMatch[1].trim() : "";

    if (engineType === "praktikum") {
      const vignettePart = cleanBlock.split(/\n(?:Spesies|Jawaban|Kunci|Stadium|Karakteristik|Pembahasan|Mnemonic|Buzzword|Gambar)\s*:/i)[0].trim();

      if (prakFieldPreset === "1col") {
        const ansMatch = cleanBlock.match(/(?:Jawaban|Kunci|Struktur|Spesies)\s*:\s*(.+)/i);
        const accepted = ansMatch
          ? ansMatch[1].split(/[\/|;]/).map(s => s.trim()).filter(Boolean)
          : ["Belum diisi"];

        return {
          order: idx + 1,
          module_id: moduleId,
          engine_type: "praktikum",
          topic,
          vignette: vignettePart || "Identifikasi struktur yang ditunjuk pada gambar.",
          image_url: imageUrl,
          fields: [
            {
              key: "jawaban",
              label: "Identifikasi Struktur / Jawaban",
              input_type: "text",
              match_mode: "strict",
              accepted_answers: accepted
            }
          ],
          explanation,
          mnemonic,
          buzzwords
        };
      } else {
        const spMatch = cleanBlock.match(/(?:Spesies|Kunci|Jawaban)\s*:\s*(.+)/i);
        const stMatch = cleanBlock.match(/(?:Stadium|Stage)\s*:\s*(.+)/i);
        const chMatch = cleanBlock.match(/(?:Karakteristik|Ciri)\s*:\s*(.+)/i);

        return {
          order: idx + 1,
          module_id: moduleId,
          engine_type: "praktikum",
          topic,
          vignette: vignettePart || "Identifikasi preparat pada gambar.",
          image_url: imageUrl,
          fields: [
            {
              key: "spesies",
              label: "Spesies",
              input_type: "text",
              match_mode: "strict",
              accepted_answers: spMatch ? spMatch[1].split(/[\/|;]/).map(s => s.trim()).filter(Boolean) : [""]
            },
            {
              key: "stadium",
              label: "Stadium",
              input_type: "text",
              match_mode: "strict",
              accepted_answers: stMatch ? stMatch[1].split(/[\/|;]/).map(s => s.trim()).filter(Boolean) : [""]
            },
            {
              key: "karakteristik",
              label: "Karakteristik",
              input_type: "textarea",
              match_mode: "keyword",
              accepted_answers: chMatch ? chMatch[1].split(/[\/|;]/).map(s => s.trim()).filter(Boolean) : [""]
            }
          ],
          explanation,
          mnemonic,
          buzzwords
        };
      }
    } else {
      const vignettePart = cleanBlock.split(/\nA[\.\)]\s/)[0].trim();
      const options = {};
      ["A", "B", "C", "D", "E"].forEach(letter => {
        const regex = new RegExp(`(?:^|\\n)${letter}[\\.\\)]\\s*(.+?)(?=\\n[A-E][\\.\\)]\\s|\\n(?:Jawaban|Kunci|Pembahasan|Mnemonic|Buzzword|Topik|Gambar)\\s*:|$)`, "is");
        const m = cleanBlock.match(regex);
        if (m) options[letter] = m[1].trim();
      });

      const keyMatch = cleanBlock.match(/(?:Jawaban|Kunci(?:\s*Jawaban)?)\s*:\s*([A-Ea-e,\s]+)/i);
      const answerKeys = keyMatch
        ? keyMatch[1]
            .toUpperCase()
            .split(/[\s,]+/)
            .filter(k => ["A", "B", "C", "D", "E"].includes(k))
        : ["A"];

      return {
        order: idx + 1,
        module_id: moduleId,
        engine_type: "cbt",
        topic,
        vignette: vignettePart,
        image_url: imageUrl,
        options,
        answer_key: answerKeys.length ? answerKeys : ["A"],
        explanation,
        mnemonic,
        buzzwords
      };
    }
  });

  renderDraftPreviewList();
  showAdminToast(`Berhasil mem-parse ${parsedDraftQuestions.length} soal!`, "success");
}

function renderDraftPreviewList() {
  const container = document.getElementById("draftPreviewContainer");
  const countBadge = document.getElementById("draftCountBadge");
  const publishBtn = document.getElementById("publishBatchBtn");

  countBadge.textContent = `${parsedDraftQuestions.length} soal siap publish`;
  publishBtn.disabled = parsedDraftQuestions.length === 0;

  if (parsedDraftQuestions.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 text-center py-8">Belum ada draf soal. Tempelkan teks/JSON atau unggah PDF lalu klik tombol Parse.</p>`;
    return;
  }

  container.innerHTML = parsedDraftQuestions
    .map((q, idx) => {
      const optEntries = Object.entries(q.options || {});
      const optPreviewHTML =
        q.engine_type === "cbt"
          ? optEntries.length > 0
            ? `<div class="grid sm:grid-cols-2 gap-1 pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                 ${optEntries.map(([k, v]) => `<div class="truncate"><b>${k}.</b> ${escapeHTML(v)}</div>`).join("")}
               </div>`
            : `<p class="text-[11px] text-rose-500 font-semibold">⚠️ Opsi A–E belum terbaca. Periksa format teks soal ini.</p>`
          : `<p class="font-semibold text-emerald-700 dark:text-emerald-400">${escapeHTML(
              (q.fields || []).map(f => `${f.label}: ${(f.accepted_answers || []).join(" / ")}`).join(" | ")
            )}</p>`;

      const imgPreview = q.image_url
        ? `<div class="flex items-center gap-2 pt-1">
             <img src="${escapeHTML(q.image_url)}" class="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
             <span class="text-[11px] text-teal-600 dark:text-teal-400 font-semibold">Foto terlampir</span>
           </div>`
        : "";

      return `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 space-y-1.5 text-xs">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="font-display font-bold text-brand-600 dark:text-brand-400">
              #${idx + 1} · [${q.engine_type.toUpperCase()}] · ${escapeHTML(q.topic)} · Kunci: ${(q.answer_key || []).join(", ")}
            </span>
            <div class="flex items-center gap-2">
              <label class="cursor-pointer px-2 py-1 rounded bg-teal-50 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 hover:bg-teal-100 font-semibold text-[11px]">
                <i class="fa-solid fa-image mr-1"></i> ${q.image_url ? "Ganti Foto" : "+ Upload Foto"}
                <input type="file" accept="image/*" data-draft-img="${idx}" class="draftSingleImgInput hidden" />
              </label>
              <button type="button" data-remove-draft="${idx}" class="text-rose-500 hover:underline font-semibold">
                Hapus
              </button>
            </div>
          </div>
          <p class="text-slate-800 dark:text-slate-100 font-medium">${escapeHTML(q.vignette)}</p>
          ${imgPreview}
          ${optPreviewHTML}
          <div class="flex flex-wrap gap-2 text-[11px] text-slate-500 pt-1">
            <span>Pembahasan: ${q.explanation ? "✅" : "⚠️ Kosong"}</span>
            <span>Mnemonic: ${q.mnemonic ? "✅" : "—"}</span>
            <span>Buzzword: ${q.buzzwords?.length ? `✅ (${q.buzzwords.length})` : "—"}</span>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".draftSingleImgInput").forEach(inp => {
    inp.addEventListener("change", async e => {
      const i = Number(inp.dataset.draftImg);
      const file = e.target.files?.[0];
      if (!file || !parsedDraftQuestions[i]) return;
      try {
        showAdminToast(`Mengunggah foto untuk soal #${i + 1}...`, "info");
        const webpBlob = await compressImageToWebP(file);
        const url = await IrisDB.uploadPreparatImage(webpBlob, file.name, "preparat");
        parsedDraftQuestions[i].image_url = url;
        renderDraftPreviewList();
        showAdminToast(`Foto berhasil dilampirkan ke soal #${i + 1}!`, "success");
      } catch (err) {
        showAdminToast("Gagal upload foto: " + err.message, "error");
      }
    });
  });

  container.querySelectorAll("button[data-remove-draft]").forEach(btn => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.removeDraft);
      parsedDraftQuestions.splice(i, 1);
      renderDraftPreviewList();
    });
  });
}

// ============================================================================
// 4. PUBLISH MASSAL KE CLOUD FIRESTORE
// ============================================================================

async function publishDraftQuestionsToFirestore() {
  if (parsedDraftQuestions.length === 0) return;

  const { db, sdk } = window.IrisFirebase;
  const moduleId = parsedDraftQuestions[0].module_id;
  const btn = document.getElementById("publishBatchBtn");
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan ke Firestore...`;

  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < parsedDraftQuestions.length; i += CHUNK_SIZE) {
      const chunk = parsedDraftQuestions.slice(i, i + CHUNK_SIZE);
      const batch = sdk.writeBatch(db);

      chunk.forEach(q => {
        const newDocRef = sdk.doc(sdk.collection(db, "questions"));
        batch.set(newDocRef, {
          ...q,
          created_at: sdk.serverTimestamp()
        });
      });

      await batch.commit();
    }

    await recalculateModuleStats(moduleId);

    showAdminToast(`Sukses! ${parsedDraftQuestions.length} soal telah terbit di database CBT Iris.`, "success");
    parsedDraftQuestions = [];
    document.getElementById("rawImportTextarea").value = "";
    renderDraftPreviewList();
    await refreshModulesDropdown(moduleId);
    await loadSavedQuestionsManager(moduleId);
  } catch (err) {
    showAdminToast("Gagal menyimpan ke Firestore: " + err.message, "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-database"></i> 2. Publish Semua ke Firestore`;
  }
}

async function recalculateModuleStats(moduleId) {
  if (!moduleId) return;
  const { db, sdk } = window.IrisFirebase;
  const allModuleQs = await IrisDB.fetchQuestionsByModule(moduleId);
  const uniqueTopics = [...new Set(allModuleQs.map(q => q.topic || "Umum"))];
  await sdk.updateDoc(sdk.doc(db, "modules", moduleId), {
    question_count: allModuleQs.length,
    topics: uniqueTopics
  });
}

// ============================================================================
// 5. KELOLA, EDIT & HAPUS SOAL YANG SUDAH TERSIMPAN DI FIRESTORE
// ============================================================================

async function loadSavedQuestionsManager(moduleId) {
  const listEl = document.getElementById("savedQuestionsList");
  const countEl = document.getElementById("savedQuestionsCount");
  if (!listEl) return;

  if (!moduleId) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Pilih modul untuk melihat dan mengedit soal yang sudah tersimpan.</p>`;
    return;
  }

  listEl.innerHTML = `<p class="text-xs text-slate-500 text-center py-6"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Memuat daftar soal tersimpan...</p>`;

  try {
    const qs = await IrisDB.fetchQuestionsByModule(moduleId);
    if (countEl) countEl.textContent = `${qs.length} soal tersimpan`;

    if (qs.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Modul ini belum memiliki soal tersimpan.</p>`;
      return;
    }

    listEl.innerHTML = qs
      .map((q, idx) => {
        const optCount = Object.keys(q.options || {}).length;
        const statusText =
          (q.engine_type || "cbt") === "praktikum"
            ? `${(q.fields || []).length} kolom praktikum`
            : `${optCount} opsi · Kunci: ${(q.answer_key || []).join(", ")}`;
        const imgBadge = q.image_url
          ? `<span class="px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300 text-[10px] font-semibold"><i class="fa-regular fa-image"></i> Foto</span>`
          : "";

        return `
          <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 flex items-start justify-between gap-3 text-xs">
            <div class="min-w-0 space-y-1">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-display font-bold text-brand-600 dark:text-brand-400">Soal #${idx + 1}</span>
                <span class="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-semibold">${escapeHTML(q.topic || "Umum")}</span>
                ${imgBadge}
                <span class="text-[11px] font-semibold ${optCount === 0 && (q.engine_type || "cbt") === "cbt" ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}">
                  ${escapeHTML(statusText)}
                </span>
              </div>
              <p class="text-slate-700 dark:text-slate-200 line-clamp-2">${escapeHTML(q.vignette || "(Tanpa teks pertanyaan)")}</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-manage-edit="${escapeHTML(q.id)}"
                      class="manageEditBtn px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold transition">
                <i class="fa-solid fa-pen-to-square"></i> Edit
              </button>
              <button type="button" data-manage-del="${escapeHTML(q.id)}"
                      class="manageDelBtn px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold transition">
                <i class="fa-solid fa-trash"></i>
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".manageEditBtn").forEach(btn => {
      btn.addEventListener("click", () => openQuickQuestionEditor(btn.dataset.manageEdit, ""));
    });

    listEl.querySelectorAll(".manageDelBtn").forEach(btn => {
      btn.addEventListener("click", () => deleteSavedQuestion(btn.dataset.manageDel, moduleId));
    });
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-rose-500">Gagal memuat soal: ${escapeHTML(err.message)}</p>`;
  }
}

async function deleteSavedQuestion(questionId, moduleId) {
  if (!confirm("Hapus soal ini secara permanen dari Firestore?")) return;
  const { db, sdk } = window.IrisFirebase;
  try {
    await sdk.deleteDoc(sdk.doc(db, "questions", questionId));
    await recalculateModuleStats(moduleId);
    showAdminToast("Soal berhasil dihapus", "info");
    await refreshModulesDropdown(moduleId);
    await loadSavedQuestionsManager(moduleId);
  } catch (err) {
    showAdminToast("Gagal menghapus soal: " + err.message, "error");
  }
}

// ============================================================================
// 6. BUAT MODUL BARU & DROPDOWN MODUL
// ============================================================================

async function handleCreateNewModule(e) {
  e.preventDefault();
  const { db, sdk } = window.IrisFirebase;

  const title = document.getElementById("newModTitle").value.trim();
  const subtitle = document.getElementById("newModSubtitle").value.trim();
  const engineType = document.getElementById("newModEngine").value;

  if (!title) {
    showAdminToast("Nama modul wajib diisi", "warning");
    return;
  }

  const slugId = `${engineType.toUpperCase()}-${title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .slice(0, 24)}-${Date.now().toString().slice(-4)}`;

  try {
    await sdk.setDoc(sdk.doc(db, "modules", slugId), {
      title,
      subtitle: subtitle || (engineType === "praktikum" ? "Identifikasi Preparat" : "Uji Kompetensi CBT"),
      engine_type: engineType,
      topics: [],
      question_count: 0,
      created_at: sdk.serverTimestamp()
    });

    document.getElementById("newModTitle").value = "";
    document.getElementById("newModSubtitle").value = "";
    showAdminToast(`Modul "${title}" berhasil dibuat!`, "success");
    await refreshModulesDropdown(slugId);
    await loadSavedQuestionsManager(slugId);
  } catch (err) {
    showAdminToast("Gagal membuat modul: " + err.message, "error");
  }
}

async function refreshModulesDropdown(selectId = null) {
  const select = document.getElementById("targetModuleSelect");
  const manageSelect = document.getElementById("manageModuleSelect");
  if (!select) return;

  allModulesCache = await IrisDB.fetchModules();
  if (allModulesCache.length === 0) {
    const emptyOpt = `<option value="">-- Belum ada modul (Buat di panel kiri) --</option>`;
    select.innerHTML = emptyOpt;
    if (manageSelect) manageSelect.innerHTML = emptyOpt;
    return;
  }

  const optionsHTML = allModulesCache
    .map(
      m =>
        `<option value="${escapeHTML(m.id)}">[${(m.engine_type || "cbt").toUpperCase()}] ${escapeHTML(m.title)} (${m.question_count ?? 0} soal)</option>`
    )
    .join("");

  select.innerHTML = optionsHTML;
  if (manageSelect) manageSelect.innerHTML = optionsHTML;

  const chosenId = selectId || allModulesCache[0].id;
  select.value = chosenId;
  if (manageSelect) manageSelect.value = chosenId;
  syncEngineSelectorWithModule();
}

function syncEngineSelectorWithModule() {
  const modId = document.getElementById("targetModuleSelect")?.value;
  const mod = allModulesCache.find(m => m.id === modId);
  if (!mod) return;
  const engSelect = document.getElementById("importEngineType");
  if (engSelect) {
    engSelect.value = (mod.engine_type || "cbt").toLowerCase();
    togglePraktikumPresetVisibility();
  }
}

function togglePraktikumPresetVisibility() {
  const eng = document.getElementById("importEngineType")?.value;
  const wrap = document.getElementById("prakPresetWrap");
  if (wrap) wrap.classList.toggle("hidden", eng !== "praktikum");
}

// ============================================================================
// 7. KOTAK MASUK PENGADUAN SOAL & MODAL EDITOR SOAL
// ============================================================================

async function loadReportsInbox() {
  const listEl = document.getElementById("reportsListContainer");
  const badgeEl = document.getElementById("openReportsBadge");
  if (!listEl) return;

  listEl.innerHTML = `<p class="text-xs text-slate-500 py-6 text-center"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Memuat laporan pengaduan...</p>`;

  try {
    allReportsCache = await IrisDB.fetchReports("all");
    const openCount = allReportsCache.filter(r => r.status === "open").length;
    if (badgeEl) badgeEl.textContent = `${openCount} Aktif`;

    if (allReportsCache.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-slate-400 py-8 text-center">Belum ada laporan pengaduan soal dari pengguna.</p>`;
      return;
    }

    listEl.innerHTML = allReportsCache
      .map(rep => {
        const isOpen = rep.status === "open";
        const statusBadge = isOpen
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">Perlu Tindakan</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">Selesai</span>`;

        return `
          <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs">
            <div class="flex items-start justify-between gap-2 flex-wrap">
              <div>
                <span class="font-display font-bold text-rose-600 dark:text-rose-400">${escapeHTML(rep.issue_type || "Kendala Soal")}</span>
                <span class="text-slate-400 mx-1">•</span>
                <span class="font-semibold text-slate-700 dark:text-slate-200">${escapeHTML(rep.module_title || "")} (${escapeHTML(rep.topic || "")})</span>
              </div>
              ${statusBadge}
            </div>

            <p class="text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 p-2.5 rounded-lg">
              <b>Keterangan Pelapor (${escapeHTML(rep.reporter_name || "Anonim")}):</b> ${escapeHTML(rep.description || "-")}
            </p>

            <p class="text-[11px] text-slate-500 truncate">Cuplikan Soal: ${escapeHTML(rep.question_snippet || "-")}</p>

            <div class="flex items-center justify-end gap-2 pt-1">
              <button type="button" data-edit-q="${escapeHTML(rep.question_id)}" data-rep-id="${escapeHTML(rep.id)}"
                      class="editReportedQBtn px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold transition">
                <i class="fa-solid fa-pen-to-square mr-1"></i> Edit Soal & Gambar
              </button>
              ${
                isOpen
                  ? `<button type="button" data-resolve-rep="${escapeHTML(rep.id)}"
                             class="resolveRepBtn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition">
                       <i class="fa-solid fa-check mr-1"></i> Tandai Selesai
                     </button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".editReportedQBtn").forEach(btn => {
      btn.addEventListener("click", () => openQuickQuestionEditor(btn.dataset.editQ, btn.dataset.repId));
    });

    listEl.querySelectorAll(".resolveRepBtn").forEach(btn => {
      btn.addEventListener("click", () => markReportResolved(btn.dataset.resolveRep));
    });
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-rose-500">Gagal memuat laporan: ${escapeHTML(err.message)}</p>`;
  }
}

async function openQuickQuestionEditor(questionId, reportId = "") {
  const { db, sdk } = window.IrisFirebase;
  try {
    const snap = await sdk.getDoc(sdk.doc(db, "questions", questionId));
    if (!snap.exists()) {
      showAdminToast("Dokumen soal tidak ditemukan", "error");
      return;
    }

    const q = snap.data();
    document.getElementById("editQId").value = questionId;
    document.getElementById("editQReportId").value = reportId;
    document.getElementById("editQTopic").value = q.topic || "Umum";
    document.getElementById("editQVignette").value = q.vignette || "";
    document.getElementById("editQImageUrl").value = q.image_url || "";
    document.getElementById("editQExplanation").value = q.explanation || "";
    document.getElementById("editQMnemonic").value = q.mnemonic || "";
    document.getElementById("editQBuzzwords").value = (q.buzzwords || []).join(", ");

    const cbtBox = document.getElementById("editCbtFields");
    const prakBox = document.getElementById("editPrakFields");

    if ((q.engine_type || "cbt") === "praktikum") {
      cbtBox.classList.add("hidden");
      prakBox.classList.remove("hidden");
      document.getElementById("editPrakJson").value = JSON.stringify(q.fields || [], null, 2);
    } else {
      prakBox.classList.add("hidden");
      cbtBox.classList.remove("hidden");
      const opts = q.options || {};
      document.getElementById("editOptA").value = opts.A || "";
      document.getElementById("editOptB").value = opts.B || "";
      document.getElementById("editOptC").value = opts.C || "";
      document.getElementById("editOptD").value = opts.D || "";
      document.getElementById("editOptE").value = opts.E || "";
      document.getElementById("editCbtAnswerKey").value = (q.answer_key || []).join(", ");
    }

    const modal = document.getElementById("quickEditModal");
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  } catch (err) {
    showAdminToast("Gagal membuka editor soal: " + err.message, "error");
  }
}

async function handleSaveEditedQuestion() {
  const { db, sdk } = window.IrisFirebase;
  const qId = document.getElementById("editQId").value;
  const repId = document.getElementById("editQReportId").value;
  const replacementFile = document.getElementById("editQNewImageFile")?.files?.[0];

  try {
    let imageUrl = document.getElementById("editQImageUrl").value.trim();
    if (replacementFile) {
      showAdminToast("Mengunggah gambar pengganti...", "info");
      const webpBlob = await compressImageToWebP(replacementFile);
      imageUrl = await IrisDB.uploadPreparatImage(webpBlob, replacementFile.name, "preparat");
    }

    const updatePayload = {
      topic: document.getElementById("editQTopic").value.trim() || "Umum",
      vignette: document.getElementById("editQVignette").value.trim(),
      image_url: imageUrl,
      explanation: document.getElementById("editQExplanation").value.trim(),
      mnemonic: document.getElementById("editQMnemonic").value.trim(),
      buzzwords: document
        .getElementById("editQBuzzwords")
        .value.split(",")
        .map(s => s.trim())
        .filter(Boolean)
    };

    const isPrakVisible = !document.getElementById("editPrakFields").classList.contains("hidden");
    if (isPrakVisible) {
      updatePayload.fields = JSON.parse(document.getElementById("editPrakJson").value);
    } else {
      const options = {};
      ["A", "B", "C", "D", "E"].forEach(letKey => {
        const val = document.getElementById(`editOpt${letKey}`)?.value.trim();
        if (val) options[letKey] = val;
      });
      updatePayload.options = options;
      updatePayload.answer_key = document
        .getElementById("editCbtAnswerKey")
        .value.toUpperCase()
        .split(/[\s,]+/)
        .filter(Boolean);
    }

    await sdk.updateDoc(sdk.doc(db, "questions", qId), updatePayload);

    if (repId) {
      await sdk.updateDoc(sdk.doc(db, "reports", repId), { status: "resolved" });
    }

    const modal = document.getElementById("quickEditModal");
    modal.classList.add("hidden");
    modal.classList.remove("flex");
    showAdminToast("Perubahan soal berhasil disimpan!", "success");

    const activeManageMod = document.getElementById("manageModuleSelect")?.value;
    if (activeManageMod) {
      await recalculateModuleStats(activeManageMod);
      await loadSavedQuestionsManager(activeManageMod);
    }
    await loadReportsInbox();
  } catch (err) {
    showAdminToast("Gagal menyimpan perubahan soal: " + err.message, "error");
  }
}

async function markReportResolved(reportId) {
  const { db, sdk } = window.IrisFirebase;
  await sdk.updateDoc(sdk.doc(db, "reports", reportId), { status: "resolved" });
  showAdminToast("Laporan ditandai selesai", "success");
  await loadReportsInbox();
}

// ============================================================================
// INIT HALAMAN ADMIN
// ============================================================================

document.addEventListener("DOMContentLoaded", async () => {
  await refreshModulesDropdown();
  await loadReportsInbox();

  const initialModId = document.getElementById("manageModuleSelect")?.value;
  if (initialModId) await loadSavedQuestionsManager(initialModId);

  document.getElementById("createModuleForm")?.addEventListener("submit", handleCreateNewModule);
  document.getElementById("targetModuleSelect")?.addEventListener("change", syncEngineSelectorWithModule);
  document.getElementById("manageModuleSelect")?.addEventListener("change", e => {
    loadSavedQuestionsManager(e.target.value);
  });
  document.getElementById("importEngineType")?.addEventListener("change", togglePraktikumPresetVisibility);

  document.getElementById("pdfUploadInput")?.addEventListener("change", handlePdfFileExtract);
  document.getElementById("uploadImagesBtn")?.addEventListener("click", handleBulkImageUpload);
  document.getElementById("parseRawBtn")?.addEventListener("click", parseRawInputToQuestions);
  document.getElementById("publishBatchBtn")?.addEventListener("click", publishDraftQuestionsToFirestore);
  document.getElementById("refreshReportsBtn")?.addEventListener("click", loadReportsInbox);

  document.getElementById("saveEditedQBtn")?.addEventListener("click", handleSaveEditedQuestion);
  document.getElementById("closeEditModalBtn")?.addEventListener("click", () => {
    const m = document.getElementById("quickEditModal");
    m.classList.add("hidden");
    m.classList.remove("flex");
  });
});