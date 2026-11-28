function initBulkImporter() {
  // Deteksi otomatis ID input file dokumen di admin.html
  const fileInput =
    $("bulkFileInput") ||
    $("docFileInput") ||
    $("soalFileInput") ||
    document.querySelector('input[type="file"][accept*="pdf"], input[type="file"][accept*="json"]');

  if (fileInput) {
    fileInput.addEventListener("change", async e => {
      const file = e.target.files?.[0];
      if (!file) return;

      const ext = file.name.split(".").pop().toLowerCase();
      const targetTextarea = $("bulkTextInput") || document.querySelector("textarea");

      try {
        showAdminToast(`Membaca file "${file.name}"...`, "info");

        if (ext === "docx") {
          if (!window.mammoth) {
            throw new Error("Library Mammoth (.docx) belum termuat di admin.html.");
          }
          const buf = await file.arrayBuffer();
          const res = await window.mammoth.extractRawText({ arrayBuffer: buf });
          if (targetTextarea) targetTextarea.value = res.value || "";
        } else if (ext === "pdf") {
          const pdfLib = window.pdfjsLib || window["pdfjs-dist/build/pdf"];
          if (!pdfLib) {
            throw new Error("Library PDF.js belum termuat di admin.html.");
          }
          if (!pdfLib.GlobalWorkerOptions.workerSrc) {
            pdfLib.GlobalWorkerOptions.workerSrc =
              "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
          }

          const buf = await file.arrayBuffer();
          const loadingTask = pdfLib.getDocument({ data: new Uint8Array(buf) });
          const pdf = await loadingTask.promise;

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
            throw new Error("PDF kosong atau berupa hasil scan gambar (tidak ada teks yang bisa diekstrak).");
          }
          if (targetTextarea) targetTextarea.value = fullText.trim();
        } else {
          const text = await file.text();
          if (targetTextarea) targetTextarea.value = text;
        }

        // Reset value input agar file yang sama bisa dipilih ulang jika perlu
        e.target.value = "";
        showAdminToast(`File "${file.name}" berhasil diekstrak ke kotak teks! Klik "1. Parse & Pratinjau Soal".`, "success");
      } catch (err) {
        console.error("Error membaca file:", err);
        showAdminToast("Gagal membaca file: " + (err.message || err), "error");
      }
    });
  }

  const parseBtn = $("parseBulkBtn") || Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Parse"));
  parseBtn?.addEventListener("click", () => {
    const targetTextarea = $("bulkTextInput") || document.querySelector("textarea");
    const raw = targetTextarea?.value || "";
    const targetModId = $("targetModuleSelect")?.value || $("manageModuleSelect")?.value;
    const modObj = cachedModules.find(m => m.id === targetModId);
    const fallbackType = modObj?.type || "cbt";

    const items = parseRawTextToQuestions(raw, fallbackType);
    if (items.length === 0) {
      showAdminToast("Tidak ada soal valid yang berhasil diparsing. Pastikan format soal memiliki opsi A-E atau JSON valid.", "warn");
      return;
    }

    parsedQueue = items;
    renderParsedPreview();
    showAdminToast(`${items.length} soal berhasil diparsing ke daftar pratinjau!`, "success");
  });

  const saveBtn = $("saveParsedBatchBtn") || Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Publish"));
  saveBtn?.addEventListener("click", async () => {
    const moduleId = $("targetModuleSelect")?.value || $("manageModuleSelect")?.value;
    if (!moduleId) {
      showAdminToast("Pilih modul tujuan terlebih dahulu!", "warn");
      return;
    }
    if (parsedQueue.length === 0) {
      showAdminToast("Daftar pratinjau kosong. Klik Parse & Pratinjau terlebih dahulu!", "warn");
      return;
    }

    saveBtn.disabled = true;
    const origHTML = saveBtn.innerHTML;
    saveBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan ${parsedQueue.length} soal...`;

    try {
      await window.IrisDB.saveQuestionsBatch(moduleId, parsedQueue);
      const savedCount = parsedQueue.length;
      parsedQueue = [];
      renderParsedPreview();
      const targetTextarea = $("bulkTextInput") || document.querySelector("textarea");
      if (targetTextarea) targetTextarea.value = "";

      await refreshModulesDropdown();
      if ($("manageModuleSelect")?.value === moduleId) {
        await loadSavedQuestionsManager(moduleId);
      }

      showAdminToast(`${savedCount} soal berhasil dipublish ke Cloud Firestore!`, "success");
    } catch (err) {
      console.error(err);
      showAdminToast("Gagal menyimpan soal ke database: " + err.message, "error");
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = origHTML;
    }
  });
}