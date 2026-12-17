// ============================================================================
// CBT IRIS — ENGINE CBT (RENDER + PENILAIAN) & HELPER BERSAMA
// Tidak bergantung pada state.js. Semua status dikirim lewat parameter.
// Skema soal yang dipakai (sama dengan hasil parser):
//   { engineType:"cbt", topic, question, imageUrl, options:{A..E}, correctAnswers:[..],
//     explanation, mnemonic, note, source, hint }
// Field lama (vignette, image_url, answer_key, buzzwords) tetap dibaca sebagai fallback.
// ============================================================================

const LETTERS = ["A", "B", "C", "D", "E"];

export function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---------------------------------------------------------------------------
// HELPER DATA (dipakai juga oleh app.js & engine-praktikum.js)
// ---------------------------------------------------------------------------

export function getQuestionText(q) {
  return String(q?.question || q?.vignette || "").trim();
}

export function getImageUrl(q) {
  return String(q?.imageUrl || q?.image_url || "").trim();
}

// Catatan tambahan per soal (menggantikan "buzzword"). Data lama tetap terbaca sebagai fallback.
export function getNote(q) {
  const direct = String(q?.note || "").trim();
  if (direct) return direct;
  const raw = q?.buzzwords ?? q?.buzzword;
  if (Array.isArray(raw)) return raw.map(s => String(s).trim()).filter(Boolean).join(", ");
  return typeof raw === "string" ? raw.trim() : "";
}

export function getOptions(q) {
  const out = {};
  const o = q?.options;
  if (Array.isArray(o)) {
    o.forEach((v, i) => {
      if (LETTERS[i]) out[LETTERS[i]] = typeof v === "object" && v ? String(v.text || v.label || "") : String(v ?? "");
    });
  } else if (o && typeof o === "object") {
    Object.keys(o).forEach(k => {
      const L = k.toUpperCase();
      if (LETTERS.includes(L)) out[L] = String(o[k] ?? "");
    });
  }
  const sorted = {};
  Object.keys(out)
    .sort()
    .forEach(k => {
      if (out[k].trim() !== "") sorted[k] = out[k];
    });
  return sorted;
}

export function getAnswerKeys(q) {
  const candidates = [q?.correctAnswers, q?.answer_key, q?.correctAnswer];
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === "") continue;
    const arr = Array.isArray(raw) ? raw : String(raw).split(/[,;|\s]+/);
    const keys = [...new Set(arr.map(k => String(k).trim().toUpperCase()).filter(k => LETTERS.includes(k)))];
    if (keys.length > 0) return keys;
  }
  return [];
}

// Gambar pembahasan: [{ url, caption }] (data lama tanpa field ini → [])
export function getExplanationImages(q) {
  const arr = Array.isArray(q?.explanationImages) ? q.explanationImages : [];
  return arr.map(x => (typeof x === "string" ? { url: x, caption: "" } : { url: String(x?.url || ""), caption: String(x?.caption || "") })).filter(x => x.url.trim());
}

// Gambar dari Cloudinary dikecilkan & dikompres otomatis (format terbaik untuk browser, lebar maks 1000px)
// → hemat kuota bandwidth Cloudinary dan lebih cepat di HP. URL selain Cloudinary dibiarkan apa adanya.
export function optimizeImageUrl(url, width = 1000) {
  const u = String(url || "");
  const m = u.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/);
  if (!m) return u;
  if (/^(?:[a-z]{1,3}_[^/,]+,?)+\//.test(m[2])) return u; // sudah ada transformasi
  return `${m[1]}f_auto,q_auto,c_limit,w_${width}/${m[2]}`;
}

// ---------------------------------------------------------------------------
// PENILAIAN CBT  → { status: "correct"|"partial"|"wrong", score: 0..1, correctKeys }
// Pilihan ganda: skor = (benar dipilih − salah dipilih) / jumlah kunci, minimal 0.
// ---------------------------------------------------------------------------

export function evaluateCBT(q, selected) {
  const keys = getAnswerKeys(q);
  const sel = [...new Set((selected || []).map(s => String(s).toUpperCase()))];
  const hit = sel.filter(s => keys.includes(s)).length;
  const miss = sel.length - hit;
  const score = keys.length > 0 ? Math.max(0, (hit - miss) / keys.length) : 0;
  const status =
    keys.length > 0 && hit === keys.length && miss === 0 ? "correct" : score > 0 ? "partial" : "wrong";
  return { status, score, correctKeys: keys };
}

// ---------------------------------------------------------------------------
// GAMBAR SOAL (dipakai CBT & Praktikum) — tanpa inline JS.
// Klik zoom ditangani lewat atribut data-zoom-src (delegasi di app.js).
// ---------------------------------------------------------------------------

export function missingImageHTML({ report = true } = {}) {
  return `
    <div class="p-6 text-center flex flex-col items-center justify-center">
      <i class="fa-solid fa-link-slash text-3xl text-rose-500 mb-2"></i>
      <p class="font-display font-bold text-sm text-rose-700 dark:text-rose-300">Gambar Gagal Dimuat / Rusak</p>
      <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">URL gambar tidak dapat diakses atau belum terunggah sempurna.</p>
      ${
        report
          ? `<button type="button" data-report-preset="Gambar Tidak Muncul"
                     class="mt-3 px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition">
               <i class="fa-solid fa-triangle-exclamation mr-1"></i> Laporkan ke Admin
             </button>`
          : ""
      }
    </div>`;
}

export function imageBlockHTML(url, imgClass = "max-h-72 sm:max-h-80") {
  const safe = escapeHTML(url);
  return `
    <div class="q-image-frame rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 flex flex-col items-center">
      <img data-q-img src="${safe}" data-zoom-src="${safe}" alt="Gambar soal" loading="lazy"
           class="${imgClass} w-auto max-w-full object-contain rounded-lg cursor-zoom-in" />
      <button type="button" data-zoom-src="${safe}"
              class="mt-2 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 transition flex items-center gap-1">
        <i class="fa-solid fa-magnifying-glass-plus text-brand-500"></i> Klik untuk Perbesar Gambar
      </button>
    </div>`;
}

export function bindImageFallbacks(root, opts = {}) {
  if (!root) return;
  root.querySelectorAll("img[data-q-img]").forEach(img => {
    const fail = () => {
      const frame = img.closest(".q-image-frame");
      if (frame) frame.innerHTML = missingImageHTML(opts);
    };
    img.addEventListener("error", fail, { once: true });
    if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) fail();
  });
}

// ---------------------------------------------------------------------------
// RENDER SOAL CBT
//   submitted : jawaban sudah dikunci
//   reveal    : tampilkan benar/salah (hanya mode instan setelah submit)
//   onToggle  : (letter) => void
// ---------------------------------------------------------------------------

export function renderCBTEngine(container, q, ans, { submitted = false, reveal = false, onToggle } = {}) {
  if (!container) return;

  const keys = getAnswerKeys(q);
  const isMulti = keys.length > 1;
  const selected = Array.isArray(ans?.selected) ? ans.selected : [];
  const options = getOptions(q);
  const imageUrl = getImageUrl(q);

  const modeBadge = isMulti
    ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-fuchsia-100 dark:bg-fuchsia-900/50 text-fuchsia-700 dark:text-fuchsia-300">
         <i class="fa-solid fa-square-check"></i> Pilihan Ganda (Pilih ${keys.length} Jawaban)
       </span>`
    : `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300">
         <i class="fa-regular fa-circle-dot"></i> Pilihan Tunggal
       </span>`;

  const optionsHTML = Object.keys(options).length
    ? Object.keys(options)
        .map(letter => {
          const isSelected = selected.includes(letter);
          const isKey = keys.includes(letter);

          let cardStyle =
            "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-400 hover:bg-slate-50 dark:hover:bg-slate-800/70";
          let badgeStyle = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200";
          let rightIcon = "";

          if (reveal) {
            if (isKey && isSelected) {
              cardStyle = "border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100";
              badgeStyle = "bg-emerald-500 text-white";
              rightIcon = `<i class="fa-solid fa-circle-check text-emerald-500 text-lg"></i>`;
            } else if (isKey && !isSelected) {
              cardStyle = "border-emerald-500 border-dashed bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200";
              badgeStyle = "bg-emerald-600 text-white";
              rightIcon = `<span class="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Kunci</span>`;
            } else if (!isKey && isSelected) {
              cardStyle = "border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-950 dark:text-rose-100";
              badgeStyle = "bg-rose-500 text-white";
              rightIcon = `<i class="fa-solid fa-circle-xmark text-rose-500 text-lg"></i>`;
            }
          } else if (isSelected) {
            cardStyle = "border-brand-500 bg-brand-50/70 dark:bg-brand-950/40 text-brand-950 dark:text-brand-100 shadow-sm";
            badgeStyle = "bg-brand-600 text-white";
            rightIcon = isMulti
              ? `<i class="fa-solid fa-square-check text-brand-600 dark:text-brand-400 text-base"></i>`
              : `<i class="fa-solid fa-circle-dot text-brand-600 dark:text-brand-400 text-base"></i>`;
          }

          return `
            <button type="button" data-option="${escapeHTML(letter)}" ${submitted ? "disabled" : ""}
                    class="cbt-opt-btn w-full text-left rounded-xl border-2 p-3.5 transition-all flex items-center gap-3 ${cardStyle} ${submitted ? "cursor-default" : "cursor-pointer"}">
              <span class="w-8 h-8 rounded-lg font-display font-bold text-sm flex items-center justify-center shrink-0 transition-colors ${badgeStyle}">${escapeHTML(letter)}</span>
              <span class="flex-1 text-sm sm:text-[15px] leading-snug">${escapeHTML(options[letter])}</span>
              ${rightIcon ? `<span class="shrink-0 ml-1">${rightIcon}</span>` : ""}
            </button>`;
        })
        .join("")
    : `<p class="text-xs text-rose-500">Soal ini belum memiliki pilihan jawaban. Mohon laporkan ke Admin.</p>`;

  container.innerHTML = `
    <div class="p-5 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2">
        ${modeBadge}
        ${
          isMulti && !submitted
            ? `<span class="text-xs text-slate-500 dark:text-slate-400">Terpilih: <strong>${selected.length}</strong> opsi</span>`
            : ""
        }
      </div>
      ${imageUrl ? imageBlockHTML(imageUrl) : ""}
      <div id="vignetteText" class="vignette-zoom text-sm sm:text-base text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line font-normal">${escapeHTML(getQuestionText(q))}</div>
      <div id="cbtOptionsWrap" class="space-y-2.5 pt-1">${optionsHTML}</div>
    </div>`;

  if (!submitted && typeof onToggle === "function") {
    container.querySelectorAll(".cbt-opt-btn").forEach(btn => {
      btn.addEventListener("click", () => onToggle(btn.dataset.option));
    });
  }
  bindImageFallbacks(container);
}

// ---------------------------------------------------------------------------
// BLOK PEMBAHASAN + MNEMONIC + BUZZWORD (dipakai CBT, Praktikum, halaman hasil)
// ---------------------------------------------------------------------------

export function buildStructuredExplanationHTML(question) {
  const explanationText = String(question?.explanation || "").trim() || "Belum ada pembahasan tertulis untuk soal ini.";
  const mnemonicText = question?.mnemonic ? String(question.mnemonic).trim() : "";
  const noteText = getNote(question);
  const sourceText = String(question?.source || "").trim();

  const mnemonicBlock = mnemonicText
    ? `<div class="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 p-3.5">
         <p class="font-display font-bold text-xs uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5 mb-1">
           <i class="fa-solid fa-brain text-amber-500"></i> Mnemonic / Jembatan Keledai
         </p>
         <p class="text-xs sm:text-sm text-amber-950 dark:text-amber-100 leading-relaxed whitespace-pre-line">${escapeHTML(mnemonicText)}</p>
       </div>`
    : "";

  const noteBlock = noteText
    ? `<div class="rounded-xl bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800/80 p-3.5">
         <p class="font-display font-bold text-xs uppercase tracking-wider text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5 mb-1">
           <i class="fa-solid fa-note-sticky text-indigo-500"></i> Catatan
         </p>
         <p class="text-xs sm:text-sm text-indigo-950 dark:text-indigo-100 leading-relaxed whitespace-pre-line">${escapeHTML(noteText)}</p>
       </div>`
    : "";

  const imgs = getExplanationImages(question);
  const imagesBlock = imgs.length
    ? `<div class="mt-3 grid ${imgs.length > 1 ? "sm:grid-cols-2" : ""} gap-2.5">${imgs
        .map(
          im => `<figure class="q-image-frame rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
            <img data-q-img src="${escapeHTML(optimizeImageUrl(im.url))}" data-zoom-src="${escapeHTML(im.url)}" alt="${escapeHTML(im.caption || "Gambar pembahasan")}" loading="lazy"
                 class="w-full max-h-72 object-contain rounded cursor-zoom-in" />
            ${im.caption ? `<figcaption class="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 text-center">${escapeHTML(im.caption)}</figcaption>` : ""}
          </figure>`
        )
        .join("")}</div>`
    : "";

  const sourceBlock = sourceText
    ? `<p class="text-[11px] text-slate-500 dark:text-slate-400"><i class="fa-solid fa-book-open mr-1"></i>Sumber: ${escapeHTML(sourceText)}</p>`
    : "";

  return `
    <div class="space-y-3 pt-1">
      <div class="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5">
        <p class="font-display font-bold text-xs uppercase tracking-wider text-brand-700 dark:text-brand-300 flex items-center gap-1.5 mb-1.5">
          <i class="fa-solid fa-book-medical text-brand-500"></i> Pembahasan & Mekanisme
        </p>
        <p class="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHTML(explanationText)}</p>
        ${imagesBlock}
      </div>
      ${mnemonicBlock}
      ${noteBlock}
      ${sourceBlock}
    </div>`;
}
