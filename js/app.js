/* =========================================================
   CBT IRIS — MAIN APPLICATION CONTROLLER (js/app.js)
   Dual-Engine Orchestrator, Auth Sync, Session & Analytics
   ========================================================= */

import "./firebase-config.js";

/* Engine dimuat secara aman: jika file engine hilang / error,
   aplikasi tetap jalan memakai renderer cadangan di bawah. */
async function safeImport(path) {
  try {
    return await import(path);
  } catch (err) {
    console.warn(`[CBT Iris] Gagal memuat ${path}, memakai renderer cadangan.`, err);
    return {};
  }
}
const CBTEngine = await safeImport("./engine-cbt.js");
const PraktikumEngine = await safeImport("./engine-praktikum.js");

const ADMIN_EMAIL = "s.winanda14@gmail.com";

const STATE = {
  user: null,
  authMode: "guest", // "google" | "guest"
  modules: [],
  selectedModuleId: null,
  selectedModule: null,
  allQuestions: [],
  selectedTopics: new Set(),
  mode: "instant",     // "instant" | "exam"
  gamification: true,
  order: "seq",        // "seq" | "shuffle"

  // Active Session
  quizQuestions: [],
  idx: 0,
  answers: {},         // { [qId]: { submitted, status, score, selected, inputs, hintUsed } }
  bookmarks: new Set(),
  energy: 100,
  streak: 0,
  maxStreak: 0,
  timerSec: 0,
  timerInterval: null,
  activeSessionId: null,

  // internal guards
  loadingModules: null,
  selToken: 0
};

/* Elemen yang tidak ada di HTML tidak lagi membuat script crash. */
const _dummies = {};
const $ = id => {
  const el = document.getElementById(id);
  if (el) return el;
  if (!_dummies[id]) {
    console.warn(`[CBT Iris] Elemen #${id} tidak ditemukan di HTML.`);
    _dummies[id] = document.createElement("div");
  }
  return _dummies[id];
};

const MODAL_IDS = ["reportModal", "cheatModal", "confirmModal", "zoomModal"];
function anyModalOpen() {
  return MODAL_IDS.some(id => {
    const el = document.getElementById(id);
    return el && !el.classList.contains("hidden");
  });
}

/* =========================================================
   UTILITIES (TOAST, ESCAPE, SHUFFLE, MODAL)
   ========================================================= */
function escapeHTML(str = "") {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg, type = "info") {
  let box = document.getElementById("toastBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "toastBox";
    box.className = "fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] flex flex-col gap-2 pointer-events-none";
    document.body.appendChild(box);
  }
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
  el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-xs sm:text-sm font-semibold flex items-center gap-2.5 animate-slideUp ${colors[type] || colors.info}`;
  el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHTML(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add("opacity-0", "transition-opacity", "duration-300");
    setTimeout(() => el.remove(), 320);
  }, 3000);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function showConfirm(title, msg, onYes) {
  const modal = document.getElementById("confirmModal");
  if (!modal) {
    if (window.confirm(`${title}\n\n${msg}`) && typeof onYes === "function") onYes();
    return;
  }
  $("confirmTitle").textContent = title;
  $("confirmMsg").textContent = msg;
  modal.classList.remove("hidden");
  modal.classList.add("flex");

  const cleanup = () => {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  };

  $("confirmNo").onclick = cleanup;
  $("confirmYes").onclick = () => {
    cleanup();
    if (typeof onYes === "function") onYes();
  };
}

function hideModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add("hidden");
  el.classList.remove("flex");
}

function switchPage(pageId) {
  ["pageCover", "pageQuiz", "pageResult"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === pageId) el.classList.remove("hidden");
    else el.classList.add("hidden");
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* =========================================================
   ENGINE HELPERS (NORMALISASI SOAL & HASIL)
   ========================================================= */
const upperKey = k => String(k ?? "").trim().toUpperCase();

function getCorrectKeys(q) {
  const raw = Array.isArray(q.correctAnswers)
    ? q.correctAnswers
    : [q.correctAnswer ?? q.answer].filter(v => v !== undefined && v !== null && v !== "");
  return raw.map(upperKey).filter(Boolean);
}

function normalizeOptions(q) {
  const src = q.options ?? q.choices ?? q.answers ?? [];
  const letters = ["A", "B", "C", "D", "E", "F", "G", "H"];
  if (Array.isArray(src)) {
    return src.map((o, i) => {
      if (o && typeof o === "object") {
        return {
          key: upperKey(o.key ?? o.id ?? o.label ?? letters[i]),
          text: String(o.text ?? o.value ?? o.content ?? "")
        };
      }
      return { key: letters[i] || String(i + 1), text: String(o ?? "") };
    });
  }
  if (src && typeof src === "object") {
    return Object.entries(src).map(([k, v]) => ({
      key: upperKey(k),
      text: typeof v === "object" && v ? String(v.text ?? v.value ?? "") : String(v ?? "")
    }));
  }
  return [];
}

function sanitizeEval(res, fallbackStatus = "wrong") {
  const valid = ["correct", "partial", "wrong"];
  let score = Number(res?.score);
  if (!Number.isFinite(score)) {
    score = res?.status === "correct" ? 1 : res?.status === "partial" ? 0.5 : 0;
  }
  score = Math.min(1, Math.max(0, score));
  let status = valid.includes(res?.status) ? res.status : null;
  if (!status) status = score >= 1 ? "correct" : score > 0 ? "partial" : fallbackStatus;
  return {
    status,
    score,
    slotResults: Array.isArray(res?.slotResults) ? res.slotResults : null
  };
}

function pickFn(mod, names) {
  for (const n of names) {
    if (typeof mod?.[n] === "function") return mod[n];
  }
  for (const n of names) {
    if (typeof window[n] === "function") return window[n];
  }
  return null;
}

/* =========================================================
   FALLBACK RENDERERS (dipakai bila engine tidak tersedia / error)
   ========================================================= */
function fallbackRenderCBT(container, q, ansState = {}, isSubmitted = false) {
  const opts = normalizeOptions(q);
  const correct = new Set(getCorrectKeys(q));
  const multi = correct.size > 1;
  const selected = new Set((ansState.selected || []).map(upperKey));

  container.innerHTML = "";

  if (q.imageUrl) {
    const img = document.createElement("img");
    img.src = q.imageUrl;
    img.alt = "Gambar soal";
    img.className = "max-h-72 rounded-xl border border-slate-200 dark:border-slate-700 object-contain mx-auto mb-3 cursor-zoom-in";
    img.addEventListener("click", () => window.openZoomModal(q.imageUrl));
    container.appendChild(img);
  }
  if (q.vignette) {
    const v = document.createElement("div");
    v.className = "vignette-text text-base leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line mb-3";
    v.textContent = q.vignette;
    container.appendChild(v);
  }
  if (q.question) {
    const p = document.createElement("p");
    p.className = "font-semibold text-sm sm:text-base text-slate-900 dark:text-white mb-3 whitespace-pre-line";
    p.textContent = q.question;
    container.appendChild(p);
  }
  if (multi && !isSubmitted) {
    const hint = document.createElement("p");
    hint.className = "text-[11px] font-semibold text-brand-600 dark:text-brand-400 mb-2";
    hint.textContent = "Pilih lebih dari satu jawaban.";
    container.appendChild(hint);
  }

  const list = document.createElement("div");
  list.className = "space-y-2";
  container.appendChild(list);

  const paint = btn => {
    const key = btn.dataset.optKey;
    const isSel = btn.dataset.selected === "true";
    let cls = "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/40 hover:border-brand-400";
    if (isSubmitted) {
      if (correct.has(key)) cls = "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30";
      else if (isSel) cls = "border-rose-500 bg-rose-50 dark:bg-rose-900/30";
    } else if (isSel) {
      cls = "border-brand-500 bg-brand-50 dark:bg-brand-900/30";
    }
    btn.className = `cbt-opt w-full text-left flex items-start gap-3 rounded-xl border-2 p-3 text-sm transition ${cls}`;
  };

  opts.forEach(o => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.optKey = o.key;
    btn.dataset.selected = selected.has(o.key) ? "true" : "false";
    btn.innerHTML = `<span class="font-display font-bold w-6 shrink-0">${escapeHTML(o.key)}.</span><span class="flex-1">${escapeHTML(o.text)}</span>`;
    paint(btn);
    btn.addEventListener("click", () => {
      if (isSubmitted) return;
      if (multi) {
        btn.dataset.selected = btn.dataset.selected === "true" ? "false" : "true";
      } else {
        list.querySelectorAll(".cbt-opt").forEach(b => { b.dataset.selected = "false"; });
        btn.dataset.selected = "true";
      }
      list.querySelectorAll(".cbt-opt").forEach(paint);
    });
    list.appendChild(btn);
  });
}

function fallbackRenderPraktikum(container, q, ansState = {}, isSubmitted = false) {
  const slots = Array.isArray(q.praktikumSlots) ? q.praktikumSlots : [];
  const inputs = Array.isArray(ansState.inputs) ? ansState.inputs : [];
  const results = Array.isArray(ansState.slotResults) ? ansState.slotResults : null;

  container.innerHTML = "";

  if (q.imageUrl) {
    const img = document.createElement("img");
    img.src = q.imageUrl;
    img.alt = "Preparat";
    img.className = "max-h-80 rounded-xl border border-slate-200 dark:border-slate-700 object-contain mx-auto mb-3 cursor-zoom-in";
    img.addEventListener("click", () => window.openZoomModal(q.imageUrl));
    container.appendChild(img);
  }
  const text = q.vignette || q.question;
  if (text) {
    const v = document.createElement("div");
    v.className = "vignette-text text-base leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line mb-3";
    v.textContent = text;
    container.appendChild(v);
  }

  const wrap = document.createElement("div");
  wrap.className = "space-y-3";
  slots.forEach((slot, i) => {
    const row = document.createElement("label");
    row.className = "block";
    const lab = document.createElement("span");
    lab.className = "block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1";
    lab.textContent = slot.label || `Isian ${i + 1}`;
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "prak-input w-full rounded-xl border-2 px-3 py-2 text-sm bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/40";
    inp.value = inputs[i] || "";
    inp.disabled = isSubmitted;
    inp.autocomplete = "off";
    let border = "border-slate-200 dark:border-slate-700";
    if (isSubmitted && results) {
      const r = results[i];
      const ok = r === true || r?.correct === true || r?.status === "correct";
      border = ok ? "border-emerald-500" : "border-rose-500";
    }
    inp.className += " " + border;
    row.appendChild(lab);
    row.appendChild(inp);
    wrap.appendChild(row);
  });
  container.appendChild(wrap);
}

/* =========================================================
   ENGINE COMPATIBILITY ADAPTERS
   ========================================================= */
function invokeRenderCBT(container, q, ansState, isSubmitted, onDraftChange) {
  const fn = pickFn(CBTEngine, ["renderCBTEngine", "renderCBT"]);
  if (fn) {
    try {
      fn(container, q, ansState, isSubmitted, onDraftChange);
      return;
    } catch (err) {
      console.error("[CBT Iris] Engine CBT error, memakai renderer cadangan:", err);
    }
  }
  fallbackRenderCBT(container, q, ansState, isSubmitted);
}

function invokeEvaluateCBT(q, selectedKeys) {
  const fn = pickFn(CBTEngine, ["evaluateCBT", "gradeCBTAnswer", "gradeCBT"]);
  if (fn) {
    try {
      const res = fn(q, selectedKeys);
      if (res && typeof res === "object") return sanitizeEval(res);
    } catch (err) {
      console.error("[CBT Iris] Evaluasi CBT error, memakai penilai cadangan:", err);
    }
  }
  const expected = new Set(getCorrectKeys(q));
  const chosen = new Set((selectedKeys || []).map(upperKey));
  let hits = 0;
  chosen.forEach(k => { if (expected.has(k)) hits++; });
  const wrongPicks = chosen.size - hits;
  if (expected.size > 0 && hits === expected.size && wrongPicks === 0) {
    return { status: "correct", score: 1, slotResults: null };
  }
  if (hits > 0) {
    const ratio = Math.max(0, (hits - wrongPicks * 0.5) / expected.size);
    return { status: ratio > 0 ? "partial" : "wrong", score: ratio, slotResults: null };
  }
  return { status: "wrong", score: 0, slotResults: null };
}

function invokeRenderPraktikum(container, q, ansState, isSubmitted) {
  const fn = pickFn(PraktikumEngine, ["renderPraktikumEngine", "renderPraktikum"]);
  if (fn) {
    try {
      fn(container, q, ansState, isSubmitted);
      return;
    } catch (err) {
      console.error("[CBT Iris] Engine Praktikum error, memakai renderer cadangan:", err);
    }
  }
  fallbackRenderPraktikum(container, q, ansState, isSubmitted);
}

function invokeEvaluatePraktikum(q, inputs) {
  const fn = pickFn(PraktikumEngine, ["evaluatePraktikum", "gradePraktikumAnswer", "gradePraktikum"]);
  if (fn) {
    try {
      const res = fn(q, inputs);
      if (res && typeof res === "object") return sanitizeEval(res);
    } catch (err) {
      console.error("[CBT Iris] Evaluasi Praktikum error, memakai penilai cadangan:", err);
    }
  }
  const slots = Array.isArray(q.praktikumSlots) ? q.praktikumSlots : [];
  if (slots.length === 0) return { status: "wrong", score: 0, slotResults: null };
  let matched = 0;
  const slotResults = slots.map((slot, i) => {
    const userVal = String((inputs || [])[i] || "").trim().toLowerCase();
    const accepted = (slot.acceptedAnswers || []).map(a => String(a).trim().toLowerCase());
    const ok = Boolean(userVal) && accepted.some(ans => userVal === ans || (ans.length >= 4 && userVal.includes(ans)));
    if (ok) matched++;
    return ok;
  });
  const score = matched / slots.length;
  return {
    status: score === 1 ? "correct" : score > 0 ? "partial" : "wrong",
    score,
    slotResults
  };
}

function isCurrentUserAdmin() {
  return Boolean(
    STATE.user &&
    STATE.authMode === "google" &&
    String(STATE.user.email || "").toLowerCase() === ADMIN_EMAIL
  );
}

function isPraktikumQuestion(q) {
  return q.engineType === "praktikum" || STATE.selectedModule?.type === "praktikum";
}

/* =========================================================
   THEME & ZOOM MODAL
   ========================================================= */
function initTheme() {
  const saved = localStorage.getItem("cbt_iris_theme");
  const isDark = saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", isDark);
  $("themeIcon").className = isDark ? "fa-solid fa-sun text-sm text-amber-400" : "fa-solid fa-moon text-sm";

  document.getElementById("themeToggle")?.addEventListener("click", () => {
    const nowDark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", nowDark);
    localStorage.setItem("cbt_iris_theme", nowDark ? "dark" : "light");
    $("themeIcon").className = nowDark ? "fa-solid fa-sun text-sm text-amber-400" : "fa-solid fa-moon text-sm";
  });
}

window.openZoomModal = function (src) {
  if (!src) return;
  $("zoomImageTarget").src = src;
  const modal = document.getElementById("zoomModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

/* =========================================================
   AUTHENTICATION (GOOGLE & GUEST MODE)
   ========================================================= */
function initAuth() {
  const { auth, sdk } = window.IrisFirebase;

  document.getElementById("googleLoginBtn")?.addEventListener("click", async () => {
    try {
      const provider = new sdk.GoogleAuthProvider();
      await sdk.signInWithPopup(auth, provider);
      showToast("Berhasil login dengan akun Google!", "success");
    } catch (err) {
      console.error(err);
      showToast("Login Google dibatalkan atau gagal: " + (err.message || ""), "error");
    }
  });

  document.getElementById("guestModeBtn")?.addEventListener("click", () => {
    STATE.authMode = "guest";
    renderAuthUI();
    showToast("Menggunakan mode Guest (tersimpan di browser ini).", "info");
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    try {
      await sdk.signOut(auth);
      STATE.user = null;
      STATE.authMode = "guest";
      renderAuthUI();
      await renderSavedSessionsList();
      showToast("Berhasil logout.", "info");
    } catch (err) {
      showToast("Gagal logout: " + err.message, "error");
    }
  });

  sdk.onAuthStateChanged(auth, async user => {
    if (user) {
      STATE.user = user;
      STATE.authMode = "google";
    } else {
      STATE.user = null;
      STATE.authMode = "guest";
    }
    renderAuthUI();
    if (STATE.modules.length === 0) {
      await loadModulesFromFirestore();
    } else {
      renderModulesGrid();
    }
    await renderSavedSessionsList();
  });
}

function renderAuthUI() {
  const guestBox = document.getElementById("authGuestBox");
  const userBox = document.getElementById("authUserBox");

  const isAdmin = isCurrentUserAdmin();
  document.querySelectorAll(".adminOnlyLink").forEach(el => {
    el.classList.toggle("hidden", !isAdmin);
  });

  if (!guestBox || !userBox) return;

  if (STATE.user && STATE.authMode === "google") {
    guestBox.classList.add("hidden");
    userBox.classList.remove("hidden");
    $("userAvatar").src = STATE.user.photoURL || "https://ui-avatars.com/api/?name=Iris";
    $("userDisplayName").textContent = STATE.user.displayName || "Mahasiswa";
    $("userEmailLabel").textContent = STATE.user.email || "Tersinkron ke Cloud";
  } else {
    guestBox.classList.remove("hidden");
    userBox.classList.add("hidden");
  }
}

/* =========================================================
   MODULES & TOPIC FILTER LOADER
   ========================================================= */
function loadModulesFromFirestore() {
  // Cegah pemanggilan ganda (bootstrap + onAuthStateChanged berjalan hampir bersamaan)
  if (STATE.loadingModules) return STATE.loadingModules;

  STATE.loadingModules = (async () => {
    const grid = document.getElementById("moduleGrid");
    if (!grid) return;

    grid.innerHTML = `
      <div class="col-span-full py-8 text-center text-slate-400 text-xs">
        <i class="fa-solid fa-spinner fa-spin text-xl mb-2 text-brand-500"></i>
        <p>Memuat daftar modul dari Cloud Firestore...</p>
      </div>
    `;

    try {
      const modules = await window.IrisDB.fetchModules();
      STATE.modules = modules;
      renderModulesGrid();
    } catch (err) {
      console.error("Gagal memuat modul:", err);
      grid.innerHTML = `
        <div class="col-span-full rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-4 text-xs text-rose-700 dark:text-rose-300">
          <p class="font-bold">Gagal terhubung ke Cloud Firestore</p>
          <p class="mt-1">${escapeHTML(err.message || "Periksa koneksi internet atau aturan Firestore Rules.")}</p>
        </div>
      `;
    }
  })().finally(() => {
    STATE.loadingModules = null;
  });

  return STATE.loadingModules;
}

function renderModulesGrid() {
  const grid = document.getElementById("moduleGrid");
  if (!grid) return;

  if (STATE.modules.length === 0) {
    const isAdmin = isCurrentUserAdmin();
    grid.innerHTML = `
      <div class="col-span-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
        <i class="fa-solid fa-folder-open text-3xl text-slate-400 mb-2"></i>
        <p class="font-display font-bold text-base">Belum Ada Modul Soal di Database</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-3">
          ${isAdmin
            ? "Silakan buka halaman Admin untuk membuat modul dan mengunggah soal pertama Anda."
            : "Bank soal sedang disiapkan oleh Admin."}
        </p>
        <a href="admin.html" class="adminOnlyLink ${isAdmin ? "" : "hidden"} inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition">
          <i class="fa-solid fa-plus"></i> Buka Halaman Admin Importer
        </a>
      </div>
    `;
    return;
  }

  grid.innerHTML = STATE.modules.map(m => {
    const isPrak = m.type === "praktikum";
    const active = STATE.selectedModuleId === m.id;
    const badgeColor = isPrak
      ? "bg-medi-100 dark:bg-medi-900/40 text-medi-700 dark:text-medi-300"
      : "bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300";
    const borderCls = active
      ? "border-brand-500 bg-brand-50/70 dark:bg-brand-900/20 ring-2 ring-brand-500/30"
      : "border-slate-200 dark:border-slate-700 hover:border-brand-400 bg-white dark:bg-slate-800/40";

    return `
      <button type="button" data-mod-id="${escapeHTML(m.id)}"
              class="moduleCard text-left rounded-xl border-2 p-4 transition-all ${borderCls}">
        <div class="flex items-start justify-between gap-2">
          <div class="w-9 h-9 rounded-lg ${badgeColor} flex items-center justify-center shrink-0">
            <i class="fa-solid ${isPrak ? "fa-microscope" : "fa-stethoscope"}"></i>
          </div>
          <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${badgeColor}">
            ${isPrak ? "Praktikum" : "CBT"}
          </span>
        </div>
        <h4 class="font-display font-bold text-sm text-slate-800 dark:text-slate-100 mt-3 line-clamp-1">${escapeHTML(m.title)}</h4>
        <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">${escapeHTML(m.description || "Bank soal terintegrasi")}</p>
        <div class="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <span><i class="fa-solid fa-list-check mr-1 text-brand-500"></i> ${m.questionCount || 0} Soal</span>
          <span class="text-brand-600 dark:text-brand-400">${active ? "Terpilih ✓" : "Pilih →"}</span>
        </div>
      </button>
    `;
  }).join("");

  grid.querySelectorAll(".moduleCard").forEach(btn => {
    btn.addEventListener("click", () => selectModule(btn.dataset.modId));
  });

  if (!STATE.selectedModuleId && STATE.modules.length > 0) {
    selectModule(STATE.modules[0].id);
  }
}

async function selectModule(moduleId) {
  const token = ++STATE.selToken;
  STATE.selectedModuleId = moduleId;
  STATE.selectedModule = STATE.modules.find(m => m.id === moduleId) || null;

  document.querySelectorAll(".moduleCard").forEach(btn => {
    const active = btn.dataset.modId === moduleId;
    btn.classList.toggle("border-brand-500", active);
    btn.classList.toggle("ring-2", active);
    btn.classList.toggle("ring-brand-500/30", active);
    btn.classList.toggle("border-slate-200", !active);
    btn.classList.toggle("dark:border-slate-700", !active);
  });

  const box = $("topicFilterBox");
  $("topicHint").textContent = "Memuat daftar topik...";
  box.innerHTML = `<div class="py-4 text-center text-xs text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Mengambil soal...</div>`;

  try {
    const questions = await window.IrisDB.fetchQuestionsByModule(moduleId);
    if (token !== STATE.selToken) return; // pengguna sudah memilih modul lain
    STATE.allQuestions = questions;

    const topicMap = new Map();
    questions.forEach(q => {
      const t = (q.topic || "Umum").trim();
      topicMap.set(t, (topicMap.get(t) || 0) + 1);
    });

    STATE.selectedTopics = new Set(topicMap.keys());
    $("topicHint").textContent = `${topicMap.size} topik ditemukan pada modul ini`;

    if (topicMap.size === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic py-2">Belum ada soal di modul ini.</p>`;
    } else {
      box.innerHTML = Array.from(topicMap.entries()).map(([topic, count]) => `
        <label class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400 transition">
          <span class="flex items-center gap-2 min-w-0">
            <input type="checkbox" class="topicCheckbox rounded text-brand-600 focus:ring-brand-500" value="${escapeHTML(topic)}" checked />
            <span class="text-xs font-medium truncate">${escapeHTML(topic)}</span>
          </span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">${count}</span>
        </label>
      `).join("");

      box.querySelectorAll(".topicCheckbox").forEach(cb => {
        cb.addEventListener("change", () => {
          if (cb.checked) STATE.selectedTopics.add(cb.value);
          else STATE.selectedTopics.delete(cb.value);
          updateSelectedCount();
        });
      });
    }

    updateSelectedCount();
    await renderSavedSessionsList();
  } catch (err) {
    console.error(err);
    if (token === STATE.selToken) {
      $("topicHint").textContent = "Gagal memuat soal";
      box.innerHTML = `<p class="text-xs text-rose-500 py-2">Gagal memuat soal modul.</p>`;
    }
    showToast("Gagal memuat soal modul: " + err.message, "error");
  }
}

function updateSelectedCount() {
  const filtered = STATE.allQuestions.filter(q => STATE.selectedTopics.has((q.topic || "Umum").trim()));
  $("selectedCount").textContent = filtered.length;
  $("selectedCountLabel").textContent = `dari ${STATE.allQuestions.length} soal tersedia`;
}

/* =========================================================
   SESSION SETTINGS & RESUME LIST
   ========================================================= */
function initCoverControls() {
  document.querySelectorAll(".modeBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.mode = btn.dataset.mode;
      document.querySelectorAll(".modeBtn").forEach(b => {
        const active = b.dataset.mode === STATE.mode;
        b.className = active
          ? "modeBtn opt-btn rounded-xl border-2 border-brand-500 bg-brand-50 dark:bg-brand-900/30 py-2 px-2 text-xs font-bold text-brand-700 dark:text-brand-300 flex items-center justify-center gap-1"
          : "modeBtn opt-btn rounded-xl border-2 border-slate-200 dark:border-slate-700 py-2 px-2 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1";
      });
    });
  });

  document.querySelectorAll(".gamifBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.gamification = btn.dataset.gamif === "on";
      document.querySelectorAll(".gamifBtn").forEach(b => {
        const active = (b.dataset.gamif === "on") === STATE.gamification;
        b.className = active
          ? "gamifBtn opt-btn rounded-xl border-2 border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 py-2 px-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-1"
          : "gamifBtn opt-btn rounded-xl border-2 border-slate-200 dark:border-slate-700 py-2 px-2 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1";
      });
    });
  });

  document.querySelectorAll(".orderBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.order = btn.dataset.order;
      document.querySelectorAll(".orderBtn").forEach(b => {
        const active = b.dataset.order === STATE.order;
        b.className = active
          ? "orderBtn opt-btn rounded-xl border-2 border-brand-500 bg-brand-50 dark:bg-brand-900/30 py-2 px-2 text-xs font-bold text-brand-700 dark:text-brand-300 flex items-center justify-center gap-1"
          : "orderBtn opt-btn rounded-xl border-2 border-slate-200 dark:border-slate-700 py-2 px-2 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1";
      });
    });
  });

  document.getElementById("selectAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => {
      cb.checked = true;
      STATE.selectedTopics.add(cb.value);
    });
    updateSelectedCount();
  });

  document.getElementById("clearAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => {
      cb.checked = false;
    });
    STATE.selectedTopics.clear();
    updateSelectedCount();
  });

  document.getElementById("startBtn")?.addEventListener("click", () => {
    const filtered = STATE.allQuestions.filter(q => STATE.selectedTopics.has((q.topic || "Umum").trim()));
    if (filtered.length === 0) {
      showToast("Pilih minimal 1 topik yang memiliki soal!", "warn");
      return;
    }
    startNewSession(filtered);
  });

  document.getElementById("resetAllBtn")?.addEventListener("click", () => {
    showConfirm("Reset Progres Lokal", "Hapus semua sesi tersimpan di perangkat ini?", () => {
      try { localStorage.removeItem("cbt_iris_sessions"); } catch { /* abaikan */ }
      renderSavedSessionsList();
      showToast("Progres lokal berhasil dihapus.", "success");
    });
  });
}

function getLocalSessions() {
  try {
    const parsed = JSON.parse(localStorage.getItem("cbt_iris_sessions") || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalSessions(obj) {
  try {
    localStorage.setItem("cbt_iris_sessions", JSON.stringify(obj));
  } catch (err) {
    console.warn("Gagal menyimpan sesi lokal:", err);
  }
}

async function persistCurrentSession() {
  if (!STATE.selectedModuleId || STATE.quizQuestions.length === 0) return;
  const sessionId = STATE.activeSessionId || `sess_${STATE.selectedModuleId}_${Date.now()}`;
  STATE.activeSessionId = sessionId;

  const answeredCount = Object.values(STATE.answers).filter(a => a && a.submitted).length;
  const raw = {
    sessionId,
    moduleId: STATE.selectedModuleId,
    moduleTitle: STATE.selectedModule?.title || "Modul",
    mode: STATE.mode,
    gamification: STATE.gamification,
    order: STATE.order,
    questionIds: STATE.quizQuestions.map(q => q.id),
    idx: STATE.idx,
    answers: STATE.answers,
    bookmarks: Array.from(STATE.bookmarks),
    energy: STATE.energy,
    streak: STATE.streak,
    maxStreak: STATE.maxStreak,
    timerSec: STATE.timerSec,
    answeredCount,
    totalCount: STATE.quizQuestions.length,
    updatedAt: Date.now()
  };
  // Buang nilai undefined agar Firestore tidak menolak dokumen
  const payload = JSON.parse(JSON.stringify(raw));

  const local = getLocalSessions();
  local[sessionId] = payload;
  saveLocalSessions(local);

  if (STATE.user && STATE.authMode === "google") {
    try {
      await window.IrisDB.saveUserSession(STATE.user.uid, sessionId, payload);
    } catch (err) {
      console.warn("Gagal sinkron sesi ke cloud:", err);
    }
  }
}

async function renderSavedSessionsList() {
  const wrap = document.getElementById("resumeSessionsWrap");
  if (!wrap) return;

  let sessions = Object.values(getLocalSessions());

  if (STATE.user && STATE.authMode === "google") {
    try {
      const cloudSessions = await window.IrisDB.fetchUserSessions(STATE.user.uid);
      const map = new Map(sessions.map(s => [s.sessionId, s]));
      cloudSessions.forEach(cs => {
        const existing = map.get(cs.sessionId);
        if (!existing || (cs.updatedAt || 0) > (existing.updatedAt || 0)) {
          map.set(cs.sessionId, cs);
        }
      });
      sessions = Array.from(map.values());
    } catch (err) {
      console.warn("Gagal memuat sesi cloud:", err);
    }
  }

  sessions = sessions.filter(s => s && s.sessionId);
  sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const topSessions = sessions.slice(0, 4);

  if (topSessions.length === 0) {
    wrap.classList.add("hidden");
    wrap.innerHTML = "";
    return;
  }

  wrap.classList.remove("hidden");
  wrap.innerHTML = `
    <p class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 pt-1">
      <i class="fa-solid fa-clock-rotate-left mr-1"></i> Lanjutkan Sesi Tersimpan
    </p>
    ${topSessions.map(s => `
      <div class="flex items-center gap-1.5">
        <button type="button" data-resume-id="${escapeHTML(s.sessionId)}"
                class="resumeBtn flex-1 text-left px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition">
          <div class="flex items-center justify-between text-xs font-bold text-amber-800 dark:text-amber-300">
            <span class="truncate">${escapeHTML(s.moduleTitle || "Modul")}</span>
            <span class="ml-2 shrink-0">${s.answeredCount || 0}/${s.totalCount || 0}</span>
          </div>
          <p class="text-[10px] text-amber-700/80 dark:text-amber-400/80 mt-0.5">
            Mode ${s.mode === "exam" ? "Ujian" : "Instan"} • Klik untuk lanjutkan
          </p>
        </button>
        <button type="button" data-del-sess="${escapeHTML(s.sessionId)}" title="Hapus Sesi"
                class="delSessBtn w-9 h-11 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-rose-100 hover:text-rose-600 text-slate-500 flex items-center justify-center transition shrink-0">
          <i class="fa-solid fa-trash-can text-xs"></i>
        </button>
      </div>
    `).join("")}
  `;

  wrap.querySelectorAll(".resumeBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      const target = topSessions.find(x => x.sessionId === btn.dataset.resumeId);
      if (target) resumeSavedSession(target);
    });
  });

  wrap.querySelectorAll(".delSessBtn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const sid = btn.dataset.delSess;
      const local = getLocalSessions();
      delete local[sid];
      saveLocalSessions(local);
      if (STATE.user && STATE.authMode === "google") {
        await window.IrisDB.deleteUserSession(STATE.user.uid, sid).catch(() => {});
      }
      renderSavedSessionsList();
      showToast("Sesi tersimpan dihapus.", "info");
    });
  });
}

async function resumeSavedSession(sess) {
  try {
    if (STATE.modules.length === 0) await loadModulesFromFirestore();
    if (STATE.selectedModuleId !== sess.moduleId || STATE.allQuestions.length === 0) {
      await selectModule(sess.moduleId);
    }
    const qMap = new Map(STATE.allQuestions.map(q => [q.id, q]));
    const orderedQs = (sess.questionIds || []).map(id => qMap.get(id)).filter(Boolean);
    if (orderedQs.length === 0) {
      showToast("Soal pada sesi ini sudah tidak ditemukan di database.", "warn");
      return;
    }

    STATE.activeSessionId = sess.sessionId;
    STATE.mode = sess.mode || "instant";
    STATE.gamification = sess.gamification !== false;
    STATE.order = sess.order || "seq";
    STATE.quizQuestions = orderedQs;
    STATE.idx = Math.max(0, Math.min(sess.idx || 0, orderedQs.length - 1));
    STATE.answers = sess.answers || {};
    STATE.bookmarks = new Set(sess.bookmarks || []);
    STATE.energy = typeof sess.energy === "number" ? sess.energy : 100;
    STATE.streak = sess.streak || 0;
    STATE.maxStreak = sess.maxStreak || 0;
    STATE.timerSec = sess.timerSec > 0 ? sess.timerSec : orderedQs.length * 60;

    launchQuizUI();
    showToast("Sesi latihan dilanjutkan!", "success");
  } catch (err) {
    showToast("Gagal melanjutkan sesi: " + err.message, "error");
  }
}

/* =========================================================
   QUIZ ENGINE RUNNER
   ========================================================= */
function startNewSession(questions) {
  STATE.activeSessionId = `sess_${STATE.selectedModuleId}_${Date.now()}`;
  STATE.quizQuestions = STATE.order === "shuffle" ? shuffleArray(questions) : [...questions];
  STATE.idx = 0;
  STATE.answers = {};
  STATE.bookmarks = new Set();
  STATE.energy = 100;
  STATE.streak = 0;
  STATE.maxStreak = 0;
  STATE.timerSec = STATE.quizQuestions.length * 60;

  launchQuizUI();
}

function launchQuizUI() {
  clearInterval(STATE.timerInterval);

  if (STATE.mode === "exam") {
    $("timerCard").classList.remove("hidden");
    updateTimerDisplay();
    STATE.timerInterval = setInterval(() => {
      STATE.timerSec--;
      updateTimerDisplay();
      if (STATE.timerSec <= 0) {
        clearInterval(STATE.timerInterval);
        showToast("Waktu ujian habis! Mengkalkulasi hasil...", "warn");
        finishQuiz();
      }
    }, 1000);
  } else {
    $("timerCard").classList.add("hidden");
  }

  $("energyCard").classList.toggle("hidden", !STATE.gamification);
  switchPage("pageQuiz");
  renderQuestion();
  persistCurrentSession();
}

function updateTimerDisplay() {
  const m = Math.floor(Math.max(0, STATE.timerSec) / 60);
  const s = Math.max(0, STATE.timerSec) % 60;
  $("timerText").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function renderQuestion() {
  const q = STATE.quizQuestions[STATE.idx];
  if (!q) return;

  const ansState = STATE.answers[q.id] || {};
  const isSubmitted = Boolean(ansState.submitted);
  const isPraktikum = isPraktikumQuestion(q);

  $("qNumberBadge").textContent = STATE.idx + 1;
  $("qTopicLabel").textContent = `${STATE.selectedModule?.title || "Modul"} • ${q.topic || "Umum"}`;

  // Bookmark icon
  const bookmarked = STATE.bookmarks.has(q.id);
  $("bookmarkIcon").className = bookmarked
    ? "fa-solid fa-flag text-sm text-amber-500"
    : "fa-regular fa-flag text-sm";

  // Hint panel
  $("hintPanel").classList.add("hidden");
  $("hintBtn").classList.toggle("hidden", !q.hint);
  if (q.hint) $("hintText").textContent = q.hint;

  // Render Dual Engine via Compatibility Adapters
  const container = $("engineContainer");
  if (isPraktikum) {
    invokeRenderPraktikum(container, q, ansState, isSubmitted);
  } else {
    invokeRenderCBT(container, q, ansState, isSubmitted, () => captureDraft());
  }

  // Navigation buttons
  $("prevBtn").disabled = STATE.idx === 0;
  $("nextBtn").disabled = STATE.idx === STATE.quizQuestions.length - 1;
  $("submitBtn").disabled = isSubmitted;
  $("submitBtn").innerHTML = isSubmitted
    ? `<i class="fa-solid fa-check"></i> Sudah Dijawab`
    : `<i class="fa-solid fa-paper-plane"></i> Submit Jawaban`;

  // Instant Explanation Panel
  const explainBox = $("instantExplain");
  if (isSubmitted && STATE.mode === "instant") {
    explainBox.classList.remove("hidden");
    explainBox.innerHTML = buildExplanationHTML(q, ansState, isPraktikum);
  } else {
    explainBox.classList.add("hidden");
    explainBox.innerHTML = "";
  }

  updateStatsAndPalette();
}

function readCurrentSelectionFromDOM(q, isPraktikum) {
  if (isPraktikum) {
    const inputs = Array.from(document.querySelectorAll("#engineContainer .prak-input")).map(el => el.value);
    return { inputs };
  }
  const selected = Array.from(document.querySelectorAll("#engineContainer .cbt-opt[data-selected='true']"))
    .map(el => el.dataset.optKey)
    .filter(Boolean);
  return { selected };
}

/* Simpan jawaban sementara (draft) agar tidak hilang saat pindah soal. */
function captureDraft() {
  const q = STATE.quizQuestions[STATE.idx];
  if (!q) return;
  if (STATE.answers[q.id]?.submitted) return;
  const draft = readCurrentSelectionFromDOM(q, isPraktikumQuestion(q));
  STATE.answers[q.id] = { ...(STATE.answers[q.id] || {}), ...draft };
}

function handleSubmitCurrentQuestion() {
  const q = STATE.quizQuestions[STATE.idx];
  if (!q) return;
  if (STATE.answers[q.id]?.submitted) return;

  const isPraktikum = isPraktikumQuestion(q);
  const draft = readCurrentSelectionFromDOM(q, isPraktikum);

  if (!isPraktikum && (!draft.selected || draft.selected.length === 0)) {
    showToast("Pilih minimal satu jawaban terlebih dahulu!", "warn");
    return;
  }
  if (isPraktikum && (!draft.inputs || draft.inputs.every(v => !String(v).trim()))) {
    showToast("Isi kolom identifikasi preparat terlebih dahulu!", "warn");
    return;
  }

  const evalResult = isPraktikum
    ? invokeEvaluatePraktikum(q, draft.inputs)
    : invokeEvaluateCBT(q, draft.selected);

  STATE.answers[q.id] = {
    ...STATE.answers[q.id],
    ...draft,
    submitted: true,
    status: evalResult.status, // "correct" | "partial" | "wrong"
    score: evalResult.score,
    slotResults: evalResult.slotResults || null
  };

  // Gamification Energy & Streak
  if (STATE.gamification) {
    if (evalResult.status === "correct") {
      STATE.streak++;
      STATE.maxStreak = Math.max(STATE.maxStreak, STATE.streak);
      if (STATE.streak > 0 && STATE.streak % 5 === 0) {
        STATE.energy = Math.min(100, STATE.energy + 10);
        triggerEnergyPop();
      }
    } else {
      STATE.streak = 0;
      STATE.energy = Math.max(0, STATE.energy - (evalResult.status === "partial" ? 5 : 10));
    }
  }

  renderQuestion();
  persistCurrentSession();
}

function triggerEnergyPop() {
  const pop = $("energyPop");
  pop.classList.remove("hidden");
  pop.classList.add("flex");
  setTimeout(() => {
    pop.classList.add("hidden");
    pop.classList.remove("flex");
  }, 1400);
}

function buildExplanationHTML(q, ansState, isPraktikum) {
  const statusMap = {
    correct: {
      bg: "bg-emerald-600",
      icon: "fa-circle-check",
      title: "Jawaban Tepat!"
    },
    partial: {
      bg: "bg-amber-500",
      icon: "fa-circle-half-stroke",
      title: "Jawaban Sebagian Benar"
    },
    wrong: {
      bg: "bg-rose-600",
      icon: "fa-circle-xmark",
      title: "Jawaban Belum Tepat"
    }
  };
  const st = statusMap[ansState.status] || statusMap.wrong;

  let keySummary = "";
  if (isPraktikum) {
    const slots = Array.isArray(q.praktikumSlots) ? q.praktikumSlots : [];
    keySummary = slots.map((s, idx) => `
      <div class="text-xs">
        <span class="font-bold text-slate-600 dark:text-slate-300">${escapeHTML(s.label || `Isian ${idx + 1}`)}:</span>
        <span class="font-semibold text-emerald-700 dark:text-emerald-300">${escapeHTML((s.acceptedAnswers || []).join(" / "))}</span>
      </div>
    `).join("");
  } else {
    const keys = getCorrectKeys(q);
    keySummary = `<p class="text-xs font-bold text-emerald-700 dark:text-emerald-300">Kunci Jawaban: ${escapeHTML(keys.join(", "))}</p>`;
  }

  return `
    <div class="px-5 py-3 ${st.bg} text-white flex items-center justify-between">
      <p class="font-display font-bold text-sm flex items-center gap-2">
        <i class="fa-solid ${st.icon}"></i> ${st.title}
      </p>
      <span class="text-xs font-semibold opacity-90">Skor: ${Math.round((ansState.score || 0) * 100)}%</span>
    </div>
    <div class="p-5 space-y-3 text-xs sm:text-sm">
      <div class="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3">
        ${keySummary}
      </div>
      ${q.explanation ? `
        <div>
          <p class="font-display font-bold text-xs uppercase tracking-wider text-slate-500 mb-1">Pembahasan Mekanistik</p>
          <div class="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHTML(q.explanation)}</div>
        </div>
      ` : ""}
      ${q.mnemonic ? `
        <div class="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3">
          <p class="font-bold text-xs text-amber-800 dark:text-amber-300 mb-0.5"><i class="fa-solid fa-brain mr-1"></i> Mnemonic & Jembatan Keledai</p>
          <p class="text-xs text-amber-900 dark:text-amber-200">${escapeHTML(q.mnemonic)}</p>
        </div>
      ` : ""}
      ${q.buzzword ? `
        <div class="rounded-xl bg-brand-50 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-800 p-3">
          <p class="font-bold text-xs text-brand-800 dark:text-brand-300 mb-0.5"><i class="fa-solid fa-key mr-1"></i> Buzzword / Kata Kunci Ujian</p>
          <p class="text-xs text-brand-900 dark:text-brand-200">${escapeHTML(q.buzzword)}</p>
        </div>
      ` : ""}
    </div>
  `;
}

function updateStatsAndPalette() {
  const total = STATE.quizQuestions.length;
  const answeredCount = Object.values(STATE.answers).filter(a => a && a.submitted).length;
  const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

  $("progText").textContent = `${answeredCount}/${total}`;
  $("progBar").style.width = `${pct}%`;
  $("answeredBadge").textContent = `${answeredCount}/${total}`;

  $("energyText").textContent = STATE.energy;
  $("energyBar").style.width = `${STATE.energy}%`;
  $("energyBar").className = `energy-bar h-full ${STATE.energy > 50 ? "bg-emerald-500" : STATE.energy > 25 ? "bg-amber-500" : "bg-rose-500"}`;

  const palette = $("navPalette");
  palette.innerHTML = STATE.quizQuestions.map((q, i) => {
    const a = STATE.answers[q.id];
    const isCurr = i === STATE.idx;
    const isBm = STATE.bookmarks.has(q.id);

    let bg = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300";
    if (a?.submitted) {
      if (a.status === "correct") bg = "bg-emerald-500 text-white";
      else if (a.status === "partial") bg = "bg-amber-500 text-white";
      else bg = "bg-rose-500 text-white";
    }
    const ring = isCurr ? "ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-slate-900" : "";
    const bmBorder = isBm ? "border-2 border-amber-400" : "";

    return `
      <button type="button" data-nav-idx="${i}"
              class="nav-pill h-8 rounded-lg font-display font-bold text-xs flex items-center justify-center ${bg} ${ring} ${bmBorder}">
        ${i + 1}
      </button>
    `;
  }).join("");

  palette.querySelectorAll(".nav-pill").forEach(btn => {
    btn.addEventListener("click", () => {
      captureDraft();
      STATE.idx = Number(btn.dataset.navIdx);
      renderQuestion();
    });
  });
}

function initQuizControls() {
  // Delegasi event: simpan draft pilihan / isian setiap ada interaksi di area soal
  const engineBox = document.getElementById("engineContainer");
  if (engineBox) {
    const scheduleCapture = () => setTimeout(captureDraft, 0);
    engineBox.addEventListener("click", scheduleCapture);
    engineBox.addEventListener("input", scheduleCapture);
  }

  document.getElementById("prevBtn")?.addEventListener("click", () => {
    if (STATE.idx > 0) {
      captureDraft();
      STATE.idx--;
      renderQuestion();
    }
  });

  document.getElementById("nextBtn")?.addEventListener("click", () => {
    if (STATE.idx < STATE.quizQuestions.length - 1) {
      captureDraft();
      STATE.idx++;
      renderQuestion();
    }
  });

  document.getElementById("submitBtn")?.addEventListener("click", handleSubmitCurrentQuestion);

  document.getElementById("bookmarkBtn")?.addEventListener("click", () => {
    const q = STATE.quizQuestions[STATE.idx];
    if (!q) return;
    if (STATE.bookmarks.has(q.id)) STATE.bookmarks.delete(q.id);
    else STATE.bookmarks.add(q.id);
    renderQuestion();
    persistCurrentSession();
  });

  document.getElementById("hintBtn")?.addEventListener("click", () => {
    const q = STATE.quizQuestions[STATE.idx];
    if (!q || !q.hint) return;
    const panel = $("hintPanel");
    if (panel.classList.contains("hidden")) {
      panel.classList.remove("hidden");
      if (STATE.gamification && !STATE.answers[q.id]?.hintUsed) {
        STATE.energy = Math.max(0, STATE.energy - 5);
        STATE.answers[q.id] = { ...(STATE.answers[q.id] || {}), hintUsed: true };
        updateStatsAndPalette();
      }
    } else {
      panel.classList.add("hidden");
    }
  });

  document.getElementById("vignetteZoomBtn")?.addEventListener("click", () => {
    const el = document.querySelector("#engineContainer .vignette-text");
    if (!el) return;
    el.classList.toggle("text-base");
    el.classList.toggle("text-lg");
  });

  document.getElementById("pauseSaveBtn")?.addEventListener("click", async () => {
    clearInterval(STATE.timerInterval);
    captureDraft();
    await persistCurrentSession();
    switchPage("pageCover");
    await renderSavedSessionsList();
    showToast("Progres latihan berhasil disimpan.", "success");
  });

  document.getElementById("finishBtn")?.addEventListener("click", () => {
    const unanswered = STATE.quizQuestions.filter(q => !STATE.answers[q.id]?.submitted).length;
    const msg = unanswered > 0
      ? `Masih ada ${unanswered} soal yang belum disubmit. Yakin ingin mengakhiri latihan?`
      : "Akhiri latihan dan lihat hasil evaluasi lengkap?";
    showConfirm("Selesaikan Latihan", msg, finishQuiz);
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", e => {
    const quizPage = document.getElementById("pageQuiz");
    if (!quizPage || quizPage.classList.contains("hidden")) return;
    if (anyModalOpen()) return;

    const active = document.activeElement;
    if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)) {
      if (e.key === "Enter" && !e.shiftKey && active.closest("#engineContainer")) {
        e.preventDefault();
        handleSubmitCurrentQuestion();
      }
      return;
    }

    const key = e.key.toUpperCase();
    if (["A", "B", "C", "D", "E"].includes(key)) {
      const optBtn = document.querySelector(`#engineContainer .cbt-opt[data-opt-key="${key}"]`);
      if (optBtn) optBtn.click();
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSubmitCurrentQuestion();
    } else if (e.key === "ArrowRight") {
      document.getElementById("nextBtn")?.click();
    } else if (e.key === "ArrowLeft") {
      document.getElementById("prevBtn")?.click();
    } else if (key === "M") {
      document.getElementById("bookmarkBtn")?.click();
    }
  });
}

/* =========================================================
   RESULTS, ANALYTICS, EXPORT & PDF
   ========================================================= */
async function finishQuiz() {
  clearInterval(STATE.timerInterval);

  let totalScore = 0;
  let correct = 0;
  let wrong = 0;
  let skip = 0;
  const topicStats = new Map();

  STATE.quizQuestions.forEach(q => {
    const t = (q.topic || "Umum").trim();
    if (!topicStats.has(t)) topicStats.set(t, { total: 0, scoreSum: 0 });
    const ts = topicStats.get(t);
    ts.total++;

    const a = STATE.answers[q.id];
    if (!a || !a.submitted) {
      skip++;
    } else {
      totalScore += a.score || 0;
      ts.scoreSum += a.score || 0;
      if (a.status === "correct") correct++;
      else wrong++;
    }
  });

  const totalQ = STATE.quizQuestions.length;
  const finalPct = totalQ > 0 ? Math.round((totalScore / totalQ) * 100) : 0;

  $("scoreBig").textContent = `${finalPct}%`;
  const circumference = 326.7;
  $("ringProgress").style.strokeDashoffset = circumference - (finalPct / 100) * circumference;

  const badge = $("passBadge");
  if (finalPct >= 80) {
    badge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-emerald-100 text-emerald-700";
    badge.textContent = "Sangat Memuaskan (Grade A)";
  } else if (finalPct >= 65) {
    badge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-amber-100 text-amber-700";
    badge.textContent = "Lulus — Tingkatkan Lagi";
  } else {
    badge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-rose-100 text-rose-700";
    badge.textContent = "Perlu Pengulangan Materi";
  }

  $("statCorrect").textContent = correct;
  $("statWrong").textContent = wrong;
  $("statSkip").textContent = skip;
  $("statStreak").textContent = STATE.maxStreak;

  $("topicAnalysis").innerHTML = Array.from(topicStats.entries()).map(([topic, st]) => {
    const pct = st.total > 0 ? Math.round((st.scoreSum / st.total) * 100) : 0;
    const barColor = pct >= 80 ? "bg-emerald-500" : pct >= 60 ? "bg-amber-500" : "bg-rose-500";
    return `
      <div>
        <div class="flex justify-between text-xs font-semibold mb-1">
          <span class="truncate pr-2">${escapeHTML(topic)}</span>
          <span>${pct}%</span>
        </div>
        <div class="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
          <div class="h-full ${barColor}" style="width:${pct}%"></div>
        </div>
      </div>
    `;
  }).join("");

  $("resultReviewList").innerHTML = STATE.quizQuestions.map((q, idx) => {
    const isPraktikum = isPraktikumQuestion(q);
    const a = STATE.answers[q.id] || { status: "wrong", score: 0 };
    const statusBadge = !a.submitted
      ? `<span class="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold">Kosong</span>`
      : a.status === "correct"
      ? `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">Benar</span>`
      : `<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">Salah / Parsial</span>`;

    return `
      <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-display font-bold text-brand-600 dark:text-brand-400">Soal #${idx + 1} • ${escapeHTML(q.topic || "Umum")}</span>
          ${statusBadge}
        </div>
        <p class="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100">${escapeHTML(q.question || q.vignette || "")}</p>
        ${q.imageUrl ? `<img src="${escapeHTML(q.imageUrl)}" alt="Preparat" class="max-h-44 rounded-lg border border-slate-200 dark:border-slate-700 object-contain" />` : ""}
        <div class="pt-1">${buildExplanationHTML(q, a, isPraktikum)}</div>
      </div>
    `;
  }).join("");

  // Hapus sesi aktif karena sudah selesai
  const finishedId = STATE.activeSessionId;
  STATE.activeSessionId = null;
  if (finishedId) {
    const local = getLocalSessions();
    delete local[finishedId];
    saveLocalSessions(local);
    if (STATE.user && STATE.authMode === "google") {
      await window.IrisDB.deleteUserSession(STATE.user.uid, finishedId).catch(() => {});
    }
  }

  switchPage("pageResult");
}

function initResultControls() {
  document.getElementById("retryAllBtn")?.addEventListener("click", () => {
    startNewSession(STATE.quizQuestions);
  });

  document.getElementById("retryWrongBtn")?.addEventListener("click", () => {
    const wrongQs = STATE.quizQuestions.filter(q => STATE.answers[q.id]?.status !== "correct");
    if (wrongQs.length === 0) {
      showToast("Semua soal sudah dijawab benar!", "success");
      return;
    }
    startNewSession(wrongQs);
  });

  document.getElementById("exportWrongBtn")?.addEventListener("click", () => {
    const wrongQs = STATE.quizQuestions.filter(q => STATE.answers[q.id]?.status !== "correct");
    if (wrongQs.length === 0) {
      showToast("Tidak ada soal salah untuk diekspor.", "info");
      return;
    }
    const text = wrongQs.map((q, i) => {
      const keys = isPraktikumQuestion(q)
        ? (q.praktikumSlots || []).map(s => `${s.label || "Isian"}: ${(s.acceptedAnswers || []).join(" / ")}`).join("; ")
        : getCorrectKeys(q).join(", ");
      return `${i + 1}. [${q.topic || "Umum"}] ${q.question || q.vignette || ""}\n   Kunci: ${keys || "-"}\n   Pembahasan: ${q.explanation || "-"}`;
    }).join("\n\n");

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Soal_Salah_${(STATE.selectedModule?.title || "CBT_Iris").replace(/\s+/g, "_")}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Daftar soal salah berhasil diunduh (.txt).", "success");
  });

  document.getElementById("downloadPdfBtn")?.addEventListener("click", () => {
    window.print();
  });

  document.getElementById("backToCoverBtn")?.addEventListener("click", async () => {
    switchPage("pageCover");
    await renderSavedSessionsList();
  });
}

/* =========================================================
   REPORT MODAL, CHEAT SHEET MODAL & ZOOM MODAL
   ========================================================= */
function initModals() {
  document.getElementById("reportBtn")?.addEventListener("click", () => {
    const q = STATE.quizQuestions[STATE.idx];
    if (!q) return;
    $("reportQuestionId").value = q.id;
    $("reportQuestionPreview").textContent = q.question || q.vignette || "(Soal Bergambar)";
    $("reportDesc").value = "";
    const modal = document.getElementById("reportModal");
    if (!modal) return;
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  });

  document.getElementById("closeReportBtn")?.addEventListener("click", () => hideModal("reportModal"));

  document.getElementById("submitReportBtn")?.addEventListener("click", async () => {
    const q = STATE.quizQuestions[STATE.idx];
    if (!q) return;
    const desc = $("reportDesc").value.trim();
    if (!desc) {
      showToast("Tuliskan detail masalah soal terlebih dahulu.", "warn");
      return;
    }

    try {
      await window.IrisDB.submitQuestionReport({
        moduleId: STATE.selectedModuleId,
        moduleTitle: STATE.selectedModule?.title || "Modul",
        questionId: q.id,
        questionPreview: String(q.question || q.vignette || "").slice(0, 140),
        category: $("reportType").value || "lainnya",
        reporterName: $("reportName").value.trim() || STATE.user?.displayName || "Anonim",
        reporterEmail: STATE.user?.email || "",
        description: desc
      });
      hideModal("reportModal");
      showToast("Laporan terkirim ke Admin. Terima kasih!", "success");
    } catch (err) {
      showToast("Gagal mengirim laporan: " + err.message, "error");
    }
  });

  document.getElementById("cheatSheetBtn")?.addEventListener("click", () => {
    const content = $("cheatContent");
    const items = STATE.allQuestions.filter(q => q.mnemonic || q.buzzword);
    $("cheatTitle").innerHTML = `<i class="fa-solid fa-bolt"></i> Cheat Sheet (${escapeHTML(STATE.selectedModule?.title || "Modul")})`;

    if (items.length === 0) {
      content.innerHTML = `<p class="text-xs text-slate-500 text-center py-8">Belum ada catatan mnemonic atau buzzword pada modul ini.</p>`;
    } else {
      content.innerHTML = items.map((q, i) => `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
          <p class="text-[11px] font-bold text-brand-600 dark:text-brand-400">#${i + 1} • ${escapeHTML(q.topic || "Umum")}</p>
          <p class="text-xs font-semibold">${escapeHTML(q.question || q.vignette || "")}</p>
          ${q.mnemonic ? `<p class="text-xs text-amber-700 dark:text-amber-300"><b>Mnemonic:</b> ${escapeHTML(q.mnemonic)}</p>` : ""}
          ${q.buzzword ? `<p class="text-xs text-brand-700 dark:text-brand-300"><b>Buzzword:</b> ${escapeHTML(q.buzzword)}</p>` : ""}
        </div>
      `).join("");
    }

    const modal = document.getElementById("cheatModal");
    if (!modal) return;
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  });

  document.getElementById("closeCheatBtn")?.addEventListener("click", () => hideModal("cheatModal"));

  // Zoom gambar: klik di mana saja / tombol close / Escape untuk menutup
  document.getElementById("zoomModal")?.addEventListener("click", () => hideModal("zoomModal"));
  document.getElementById("closeZoomBtn")?.addEventListener("click", () => hideModal("zoomModal"));

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") MODAL_IDS.forEach(hideModal);
  });
}

/* =========================================================
   BOOTSTRAP
   ========================================================= */
async function boot() {
  try {
    initTheme();
    initCoverControls();
    initQuizControls();
    initResultControls();
    initModals();
    initAuth();
    await loadModulesFromFirestore();
  } catch (err) {
    console.error("[CBT Iris] Gagal inisialisasi aplikasi:", err);
    showToast("Gagal menginisialisasi aplikasi: " + (err.message || ""), "error");
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
