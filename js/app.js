/* =========================================================
   CBT IRIS — MAIN APPLICATION CONTROLLER (js/app.js)
   Dual-Engine Orchestrator, Auth Sync, Session & Analytics
   ========================================================= */

import "./firebase-config.js";
import {
  escapeHTML,
  getQuestionText,
  getImageUrl,
  getAnswerKeys,
  evaluateCBT,
  renderCBTEngine,
  buildStructuredExplanationHTML,
  bindImageFallbacks,
  getNote,
  getOptions
} from "./engine-cbt.js";
import { SITE_CONFIG } from "./site-config.js";
import { cacheGet, cacheSet, isCacheFresh } from "./cache.js";
import { renderPraktikumEngine, evaluatePraktikum, getPraktikumSlots, collectPraktikumInputs } from "./engine-praktikum.js";

const STATE = {
  user: null,
  role: null, // owner | admin | contributor | null (dibaca dari Firestore, bukan hardcoded)
  searchTerm: "",
  publicSettings: {},
  authMode: "guest", // "google" | "guest"
  modules: [],
  selectedModuleId: null,
  selectedModule: null,
  allQuestions: [],
  selectedTopics: new Set(),
  mode: "instant", // "instant" | "exam"
  gamification: false, // bawaan: Bebas (tanpa energi)
  gameOver: false,
  order: "seq", // "seq" | "shuffle"

  // Sesi aktif
  quizQuestions: [],
  idx: 0,
  answers: {}, // { [qId]: { selected, inputs, submitted, status, score, slotResults, hintUsed } }
  bookmarks: new Set(),
  energy: 100,
  streak: 0,
  maxStreak: 0,
  timerSec: 0,
  timerInterval: null,
  activeSessionId: null,
  bigText: false
};

const $ = id => document.getElementById(id);
let selectToken = 0;
let modulesPromise = null;

// Tautan panel muncul untuk semua anggota tim (owner/admin/kontributor); izin sebenarnya dijaga firestore.rules
// Modul berstatus "upcoming" (Akan Datang): tampil untuk semua, tetapi hanya owner/admin yang boleh mengerjakan
const canTryUpcoming = () => Boolean(STATE.user && STATE.authMode === "google" && (STATE.role === "owner" || STATE.role === "admin"));
const isModuleLocked = m => Boolean(m && m.status === "upcoming" && !canTryUpcoming());

function isCurrentUserAdmin() {
  return Boolean(STATE.user && STATE.authMode === "google" && STATE.role);
}

const currentQ = () => STATE.quizQuestions[STATE.idx];
const isPrakQ = q => (q?.engineType ? q.engineType === "praktikum" : STATE.selectedModule?.type === "praktikum");
// Gamifikasi hanya jalan di mode instan (di mode ujian akan membocorkan benar/salah)
const isGamifOn = () => STATE.gamification && STATE.mode === "instant";

/* =========================================================
   UTILITIES (TOAST, SHUFFLE, MODAL)
   ========================================================= */
function showToast(msg, type = "info") {
  const box = $("toastBox");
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

function openModal(id) {
  const m = $(id);
  if (!m) return;
  m.classList.remove("hidden");
  m.classList.add("flex");
}
function closeModal(id) {
  const m = $(id);
  if (!m) return;
  m.classList.add("hidden");
  m.classList.remove("flex");
}
const MODAL_IDS = ["reportModal", "zoomModal", "confirmModal"];
const isAnyModalOpen = () => MODAL_IDS.some(id => !$(id)?.classList.contains("hidden"));

function showConfirm(title, msg, onYes) {
  $("confirmTitle").textContent = title;
  $("confirmMsg").textContent = msg;
  openModal("confirmModal");
  $("confirmNo").onclick = () => closeModal("confirmModal");
  $("confirmYes").onclick = () => {
    closeModal("confirmModal");
    if (typeof onYes === "function") onYes();
  };
}

function switchPage(pageId) {
  ["pageCover", "pageQuiz", "pageResult"].forEach(id => $(id)?.classList.toggle("hidden", id !== pageId));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* =========================================================
   THEME, ZOOM GAMBAR & HANDLER GLOBAL (tanpa inline JS)
   ========================================================= */
function initTheme() {
  const saved = localStorage.getItem("cbt_iris_theme");
  const isDark = saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const apply = dark => {
    document.documentElement.classList.toggle("dark", dark);
    $("themeIcon").className = dark ? "fa-solid fa-sun text-sm text-amber-400" : "fa-solid fa-moon text-sm";
  };
  apply(isDark);
  $("themeToggle")?.addEventListener("click", () => {
    const nowDark = !document.documentElement.classList.contains("dark");
    apply(nowDark);
    localStorage.setItem("cbt_iris_theme", nowDark ? "dark" : "light");
  });
}

function openZoom(src) {
  if (!src) return;
  $("zoomImageTarget").src = src;
  openModal("zoomModal");
}
function closeZoom() {
  closeModal("zoomModal");
  $("zoomImageTarget").removeAttribute("src");
}

function initGlobalHandlers() {
  // Zoom gambar + tombol "laporkan gambar" yang dirender oleh engine
  document.addEventListener("click", e => {
    const z = e.target.closest("[data-zoom-src]");
    if (z) {
      openZoom(z.dataset.zoomSrc);
      return;
    }
    const r = e.target.closest("[data-report-preset]");
    if (r) openReportModal(r.dataset.reportPreset);
  });

  $("zoomModal")?.addEventListener("click", closeZoom);
  $("closeZoomBtn")?.addEventListener("click", e => {
    e.stopPropagation();
    closeZoom();
  });
}

/* =========================================================
   AUTHENTICATION (GOOGLE & GUEST MODE)
   ========================================================= */
function initAuth() {
  const { auth, sdk } = window.IrisFirebase;

  $("googleLoginBtn")?.addEventListener("click", async () => {
    try {
      await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
      showToast("Berhasil login dengan akun Google!", "success");
    } catch (err) {
      console.error(err);
      showToast("Login Google dibatalkan atau gagal: " + (err.message || ""), "error");
    }
  });

  $("guestModeBtn")?.addEventListener("click", () => {
    STATE.authMode = "guest";
    renderAuthUI();
    showToast("Menggunakan mode Guest (tersimpan di browser ini).", "info");
  });

  $("logoutBtn")?.addEventListener("click", async () => {
    try {
      await sdk.signOut(auth);
      showToast("Berhasil logout.", "info");
    } catch (err) {
      showToast("Gagal logout: " + err.message, "error");
    }
  });

  sdk.onAuthStateChanged(auth, async user => {
    STATE.user = user || null;
    STATE.authMode = user ? "google" : "guest";
    STATE.role = null;
    renderAuthUI();
    if (user) {
      const r = await window.IrisDB.getRole(user.email);
      STATE.role = r?.role || null;
      renderAuthUI();
    }
    if (STATE.modules.length === 0) await ensureModules();
    else renderModulesGrid();
    await renderSavedSessionsList();
  });
}

function renderAuthUI() {
  const guestBox = $("authGuestBox");
  const userBox = $("authUserBox");
  if (!guestBox || !userBox) return;

  // Tautan Admin hanya muncul untuk akun admin
  const isAdmin = isCurrentUserAdmin();
  document.querySelectorAll(".adminOnlyLink").forEach(el => el.classList.toggle("hidden", !isAdmin));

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
function ensureModules() {
  if (!modulesPromise) {
    modulesPromise = loadModulesFromFirestore().finally(() => {
      modulesPromise = null;
    });
  }
  return modulesPromise;
}

async function loadModulesFromFirestore() {
  const grid = $("moduleGrid");
  if (!grid) return;

  grid.innerHTML = `
    <div class="col-span-full py-8 text-center text-slate-400 text-xs">
      <i class="fa-solid fa-spinner fa-spin text-xl mb-2 text-brand-500"></i>
      <p>Memuat daftar modul dari Cloud Firestore...</p>
    </div>`;

  try {
    const [mods, pub] = await Promise.all([window.IrisDB.fetchModules(), window.IrisDB.getPublicSettings()]);
    STATE.modules = mods.filter(m => ["active", "upcoming"].includes(m.status || "active")); // arsip & draf disembunyikan
    STATE.publicSettings = pub || {};
    applyPublicSettings();
    renderModulesGrid();
  } catch (err) {
    console.error("Gagal memuat modul:", err);
    grid.innerHTML = `
      <div class="col-span-full rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-4 text-xs text-rose-700 dark:text-rose-300">
        <p class="font-bold">Gagal terhubung ke Cloud Firestore</p>
        <p class="mt-1">${escapeHTML(err.message || "Periksa koneksi internet atau aturan Firestore Rules.")}</p>
      </div>`;
  }
}

function applyPublicSettings() {
  const name = STATE.publicSettings.siteName || SITE_CONFIG.defaultSiteName;
  document.title = name;
  document.querySelectorAll(".siteNameInline").forEach(el => (el.textContent = name));
  ["siteNameHeader", "siteNameCover"].forEach(id => {
    if ($(id)) $(id).textContent = name;
  });
  const ann = STATE.publicSettings.announcement;
  const bar = $("announcementBar");
  if (bar) {
    const show = Boolean(ann?.enabled && ann?.text);
    bar.classList.toggle("hidden", !show);
    if (show) bar.textContent = ann.text;
  }
}

function renderModulesGrid() {
  const grid = $("moduleGrid");
  if (!grid) return;

  if (STATE.modules.length === 0) {
    const isAdmin = isCurrentUserAdmin();
    grid.innerHTML = `
      <div class="col-span-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
        <i class="fa-solid fa-folder-open text-3xl text-slate-400 mb-2"></i>
        <p class="font-display font-bold text-base">Belum Ada Modul Soal di Database</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-3">
          ${isAdmin ? "Silakan buka halaman Admin untuk membuat modul dan mengunggah soal pertama Anda." : "Bank soal sedang disiapkan oleh Admin."}
        </p>
        <a href="admin.html" class="adminOnlyLink ${isAdmin ? "" : "hidden"} inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition">
          <i class="fa-solid fa-plus"></i> Buka Halaman Admin Importer
        </a>
      </div>`;
    return;
  }

  grid.innerHTML = STATE.modules
    .map(m => {
      const isPrak = m.type === "praktikum";
      const active = STATE.selectedModuleId === m.id;
      const badgeColor = isPrak
        ? "bg-medi-100 dark:bg-medi-900/40 text-medi-700 dark:text-medi-300"
        : "bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300";
      const upcoming = m.status === "upcoming";
      const locked = isModuleLocked(m);
      const borderCls = locked
        ? "border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-900/10 opacity-80 cursor-not-allowed"
        : active
          ? "border-brand-500 bg-brand-50/70 dark:bg-brand-900/20 ring-2 ring-brand-500/30"
          : "border-slate-200 dark:border-slate-700 hover:border-brand-400 bg-white dark:bg-slate-800/40";
      const upcomingBadge = upcoming
        ? `<span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"><i class="fa-solid fa-hourglass-half mr-1"></i>Akan Datang</span>`
        : "";
      const footRight = locked
        ? `<span class="text-amber-600 dark:text-amber-400"><i class="fa-solid fa-lock mr-1"></i>Segera hadir</span>`
        : upcoming
          ? `<span class="text-amber-600 dark:text-amber-400">${active ? "Terpilih ✓" : "Uji coba admin →"}</span>`
          : `<span class="text-brand-600 dark:text-brand-400">${active ? "Terpilih ✓" : "Pilih →"}</span>`;

      return `
        <button type="button" data-mod-id="${escapeHTML(m.id)}"
                class="moduleCard text-left rounded-xl border-2 p-4 transition-all ${borderCls}">
          <div class="flex items-start justify-between gap-2">
            <div class="w-9 h-9 rounded-lg ${badgeColor} flex items-center justify-center shrink-0">
              <i class="fa-solid ${isPrak ? "fa-microscope" : "fa-stethoscope"}"></i>
            </div>
            <div class="flex flex-col items-end gap-1">
              <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${badgeColor}">${isPrak ? "Praktikum" : "CBT"}</span>
              ${upcomingBadge}
            </div>
          </div>
          <h4 class="font-display font-bold text-sm text-slate-800 dark:text-slate-100 mt-3 line-clamp-1">${escapeHTML(m.title)}</h4>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">${escapeHTML(m.description || "Bank soal terintegrasi")}</p>
          <div class="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span><i class="fa-solid fa-list-check mr-1 text-brand-500"></i> ${m.questionCount || 0} Soal</span>
            ${footRight}
          </div>
        </button>`;
    })
    .join("");

  grid.querySelectorAll(".moduleCard").forEach(btn => {
    btn.addEventListener("click", () => selectModule(btn.dataset.modId));
  });

  // modul terpilih yang terkunci (mis. setelah logout) dilepas
  if (STATE.selectedModuleId && isModuleLocked(STATE.modules.find(m => m.id === STATE.selectedModuleId))) {
    STATE.selectedModuleId = null;
    STATE.selectedModule = null;
  }
  const firstOpen = STATE.modules.find(m => !isModuleLocked(m));
  if (!STATE.selectedModuleId && firstOpen) {
    selectModule(firstOpen.id);
  }
}

// Soal disimpan di IndexedDB per modul; dipakai ulang selama versi modul tidak berubah (hemat pembacaan Firestore)
async function loadQuestionsCached(mod) {
  const key = `questions:${mod.id}`;
  const cached = await cacheGet(key);
  if (isCacheFresh(cached, mod)) return cached.questions;
  const questions = await window.IrisDB.fetchQuestionsByModule(mod.id);
  cacheSet(key, { version: mod.version ?? null, savedAt: Date.now(), questions });
  return questions;
}

async function selectModule(moduleId) {
  const target = STATE.modules.find(m => m.id === moduleId);
  if (isModuleLocked(target)) {
    showToast("Modul ini masih dalam pengembangan dan akan segera hadir.", "info");
    return;
  }
  const token = ++selectToken;
  STATE.selectedModuleId = moduleId;
  STATE.selectedModule = STATE.modules.find(m => m.id === moduleId) || null;
  renderModulesGrid(); // perbarui highlight kartu terpilih

  const box = $("topicFilterBox");
  $("topicHint").textContent = "Memuat daftar topik...";
  box.innerHTML = `<div class="py-4 text-center text-xs text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Mengambil soal...</div>`;

  try {
    // Cek versi terbaru modul ini (hanya 1 pembacaan). Bila ada perbaikan, soal diambil ulang otomatis.
    try {
      const fresh = await window.IrisDB.fetchModule(moduleId);
      if (fresh && ["active", "upcoming"].includes(fresh.status || "active")) {
        const i = STATE.modules.findIndex(m => m.id === moduleId);
        if (i >= 0) STATE.modules[i] = { ...STATE.modules[i], ...fresh };
        STATE.selectedModule = STATE.modules[i] || STATE.selectedModule;
      }
    } catch (e) { /* offline: pakai data yang ada */ }
    const questions = await loadQuestionsCached(STATE.selectedModule);
    if (token !== selectToken) return; // user keburu pindah modul
    STATE.allQuestions = questions;

    const topicMap = new Map();
    questions.filter(q => !q.archived).forEach(q => {
      const t = (q.topic || "Umum").trim();
      topicMap.set(t, (topicMap.get(t) || 0) + 1);
    });

    STATE.selectedTopics = new Set(topicMap.keys());
    $("topicHint").textContent = `${topicMap.size} topik ditemukan pada modul ini`;

    if (topicMap.size === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic py-2">Belum ada soal di modul ini.</p>`;
    } else {
      const tOrder = Array.isArray(STATE.selectedModule?.topicOrder) ? STATE.selectedModule.topicOrder : [];
      const rank = t => { const i = tOrder.indexOf(t); return i < 0 ? 9999 : i; };
      box.innerHTML = Array.from(topicMap.entries())
        .sort((a, b) => rank(a[0]) - rank(b[0])) // topik tanpa pengaturan tetap di belakang, urutan semula
        .map(
          ([topic, count]) => `
        <label class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400 transition">
          <span class="flex items-center gap-2 min-w-0">
            <input type="checkbox" class="topicCheckbox rounded text-brand-600 focus:ring-brand-500" value="${escapeHTML(topic)}" checked />
            <span class="text-xs font-medium truncate">${escapeHTML(topic)}</span>
          </span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">${count}</span>
        </label>`
        )
        .join("");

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
    showToast("Gagal memuat soal modul: " + err.message, "error");
  }
}

function filteredQuestions() {
  const term = STATE.searchTerm.trim().toLowerCase();
  return STATE.allQuestions.filter(q => {
    if (q.archived) return false;
    if (!STATE.selectedTopics.has((q.topic || "Umum").trim())) return false;
    return !term || `${getQuestionText(q)} ${q.topic || ""}`.toLowerCase().includes(term);
  });
}

function updateSelectedCount() {
  $("selectedCount").textContent = filteredQuestions().length;
  $("selectedCountLabel").textContent = `dari ${STATE.allQuestions.filter(q => !q.archived).length} soal tersedia`;
}

/* =========================================================
   PENGATURAN SESI & DAFTAR SESI TERSIMPAN
   ========================================================= */
function segClass(kind, active, color = "brand") {
  const base = `${kind} opt-btn rounded-xl border-2 py-2 px-2 text-xs font-bold flex items-center justify-center gap-1`;
  if (!active) return `${base} border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300`;
  return color === "emerald"
    ? `${base} border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300`
    : `${base} border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300`;
}

function syncSettingButtons() {
  document.querySelectorAll(".modeBtn").forEach(b => (b.className = segClass("modeBtn", b.dataset.mode === STATE.mode)));
  document
    .querySelectorAll(".gamifBtn")
    .forEach(b => (b.className = segClass("gamifBtn", (b.dataset.gamif === "on") === STATE.gamification, "emerald")));
  document.querySelectorAll(".orderBtn").forEach(b => (b.className = segClass("orderBtn", b.dataset.order === STATE.order)));
}

function initCoverControls() {
  document.querySelectorAll(".modeBtn").forEach(btn =>
    btn.addEventListener("click", () => {
      STATE.mode = btn.dataset.mode;
      syncSettingButtons();
    })
  );
  document.querySelectorAll(".gamifBtn").forEach(btn =>
    btn.addEventListener("click", () => {
      STATE.gamification = btn.dataset.gamif === "on";
      syncSettingButtons();
    })
  );
  document.querySelectorAll(".orderBtn").forEach(btn =>
    btn.addEventListener("click", () => {
      STATE.order = btn.dataset.order;
      syncSettingButtons();
    })
  );

  $("selectAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => {
      cb.checked = true;
      STATE.selectedTopics.add(cb.value);
    });
    updateSelectedCount();
  });

  $("clearAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => (cb.checked = false));
    STATE.selectedTopics.clear();
    updateSelectedCount();
  });

  $("startBtn")?.addEventListener("click", () => {
    if (isModuleLocked(STATE.selectedModule)) return showToast("Modul ini belum dibuka.", "warn");
    const filtered = filteredQuestions();
    if (filtered.length === 0) {
      showToast("Pilih minimal 1 topik yang memiliki soal!", "warn");
      return;
    }
    startNewSession(filtered);
  });

  $("resetAllBtn")?.addEventListener("click", () => {
    showConfirm("Reset Progres Lokal", "Hapus semua sesi tersimpan di perangkat ini?", () => {
      localStorage.removeItem("cbt_iris_sessions");
      renderSavedSessionsList();
      showToast("Progres lokal berhasil dihapus.", "success");
    });
  });
}

function getLocalSessions() {
  try {
    return JSON.parse(localStorage.getItem("cbt_iris_sessions") || "{}");
  } catch {
    return {};
  }
}
function saveLocalSessions(obj) {
  try {
    localStorage.setItem("cbt_iris_sessions", JSON.stringify(obj));
  } catch (e) {
    console.warn("Gagal menyimpan sesi lokal:", e);
  }
}

async function persistCurrentSession() {
  if (!STATE.selectedModuleId || STATE.quizQuestions.length === 0) return;
  const sessionId = STATE.activeSessionId || `sess_${STATE.selectedModuleId}_${Date.now()}`;
  STATE.activeSessionId = sessionId;

  const answeredCount = Object.values(STATE.answers).filter(a => a && a.submitted).length;
  // JSON round-trip membuang nilai undefined (Firestore menolak undefined)
  const payload = JSON.parse(
    JSON.stringify({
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
      updatedAt: Date.now(),
      ...(STATE.sessionMeta || {}) // finished, finishedAt, scorePct, dst. (riwayat selesai tetap tersimpan)
    })
  );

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
  const wrap = $("resumeSessionsWrap");
  if (!wrap) return;

  let sessions = Object.values(getLocalSessions());

  if (STATE.user && STATE.authMode === "google") {
    try {
      const cloudSessions = await window.IrisDB.fetchUserSessions(STATE.user.uid);
      const map = new Map(sessions.map(s => [s.sessionId, s]));
      cloudSessions.forEach(cs => {
        const existing = map.get(cs.sessionId);
        if (!existing || (cs.updatedAt || 0) > (existing.updatedAt || 0)) map.set(cs.sessionId, cs);
      });
      sessions = Array.from(map.values());
    } catch (err) {
      console.warn("Gagal memuat sesi cloud:", err);
    }
  }

  sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const activeSess = sessions.filter(x => !x.finished).slice(0, 4);
  const historySess = sessions.filter(x => x.finished).slice(0, 10);
  const topSessions = [...activeSess, ...historySess];

  if (topSessions.length === 0) {
    wrap.classList.add("hidden");
    wrap.innerHTML = "";
    return;
  }

  const fmt = ms => (ms ? new Date(ms).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "");
  const row = s => {
    const done = !!s.finished;
    const tone = done
      ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
      : "bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/40";
    const txt = done ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300";
    const sub = done ? "text-emerald-700/80 dark:text-emerald-400/80" : "text-amber-700/80 dark:text-amber-400/80";
    return `
      <div class="flex items-center gap-1.5">
        <button type="button" data-resume-id="${escapeHTML(s.sessionId)}"
                class="resumeBtn flex-1 text-left px-3.5 py-2.5 rounded-xl border transition ${tone}">
          <div class="flex items-center justify-between text-xs font-bold ${txt}">
            <span class="truncate">${escapeHTML(s.moduleTitle)}</span>
            <span class="ml-2 shrink-0">${done ? (typeof s.scorePct === "number" ? s.scorePct + "%" : "Selesai") : (s.answeredCount || 0) + "/" + (s.totalCount || 0)}</span>
          </div>
          <p class="text-[10px] ${sub} mt-0.5">Mode ${s.mode === "exam" ? "Ujian" : "Instan"} • ${done ? `Selesai ${fmt(s.finishedAt)} • ${s.answeredCount || 0}/${s.totalCount || 0} dijawab • Klik untuk lihat hasil` : "Klik untuk lanjutkan"}</p>
        </button>
        <button type="button" data-del-sess="${escapeHTML(s.sessionId)}" title="Hapus"
                class="delSessBtn w-9 h-11 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-rose-100 hover:text-rose-600 text-slate-500 flex items-center justify-center transition shrink-0">
          <i class="fa-solid fa-trash-can text-xs"></i>
        </button>
      </div>`;
  };
  const head = (icon, t) => `<p class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 pt-1"><i class="fa-solid ${icon} mr-1"></i> ${t}</p>`;

  wrap.classList.remove("hidden");
  wrap.innerHTML =
    (activeSess.length ? head("fa-clock-rotate-left", "Lanjutkan Sesi Tersimpan") + activeSess.map(row).join("") : "") +
    (historySess.length ? head("fa-list-check", "Riwayat Pengerjaan") + historySess.map(row).join("") : "");

  wrap.querySelectorAll(".resumeBtn").forEach(btn =>
    btn.addEventListener("click", () => {
      const target = topSessions.find(x => x.sessionId === btn.dataset.resumeId);
      if (target) resumeSavedSession(target, { showResult: !!target.finished });
    })
  );

  wrap.querySelectorAll(".delSessBtn").forEach(btn =>
    btn.addEventListener("click", async () => {
      const sid = btn.dataset.delSess;
      const local = getLocalSessions();
      delete local[sid];
      saveLocalSessions(local);
      if (STATE.user && STATE.authMode === "google") {
        await window.IrisDB.deleteUserSession(STATE.user.uid, sid).catch(() => {});
      }
      renderSavedSessionsList();
      showToast("Sesi dihapus.", "info");
    })
  );
}

async function resumeSavedSession(sess, opts = {}) {
  try {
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
    STATE.idx = Math.min(sess.idx || 0, orderedQs.length - 1);
    STATE.answers = sess.answers || {};
    STATE.bookmarks = new Set(sess.bookmarks || []);
    STATE.energy = typeof sess.energy === "number" ? sess.energy : 100;
    STATE.streak = sess.streak || 0;
    STATE.maxStreak = sess.maxStreak || 0;
    STATE.timerSec = typeof sess.timerSec === "number" ? sess.timerSec : orderedQs.length * 60;

    STATE.sessionMeta = sess.finished
      ? { finished: true, finishedAt: sess.finishedAt, scorePct: sess.scorePct, correct: sess.correct, wrong: sess.wrong, skip: sess.skip, gameOver: !!sess.gameOver }
      : null;
    STATE.gameOver = !!sess.gameOver;

    syncSettingButtons();
    if (opts.showResult && sess.finished) {
      STATE.activeSessionId = null; // hanya melihat hasil; riwayat tidak diubah
      await finishQuiz({ replay: true });
      return;
    }
    launchQuizUI();
    showToast("Sesi latihan dilanjutkan!", "success");
  } catch (err) {
    showToast("Gagal melanjutkan sesi: " + err.message, "error");
  }
}

/* =========================================================
   QUIZ RUNNER
   ========================================================= */
// Mode berurutan: soal dikelompokkan mengikuti urutan topik yang diatur admin (urutan di dalam topik tetap)
function sortByTopicOrder(questions) {
  const tOrder = Array.isArray(STATE.selectedModule?.topicOrder) ? STATE.selectedModule.topicOrder : [];
  if (!tOrder.length) return [...questions];
  const rank = q => { const i = tOrder.indexOf((q.topic || "Umum").trim()); return i < 0 ? 9999 : i; };
  return questions.map((q, i) => ({ q, i })).sort((a, b) => rank(a.q) - rank(b.q) || a.i - b.i).map(x => x.q);
}

function startNewSession(questions) {
  STATE.activeSessionId = `sess_${STATE.selectedModuleId}_${Date.now()}`;
  STATE.sessionMeta = null;
  STATE.quizQuestions = STATE.order === "shuffle" ? shuffleArray(questions) : sortByTopicOrder(questions);
  STATE.idx = 0;
  STATE.answers = {};
  STATE.bookmarks = new Set();
  STATE.energy = 100;
  STATE.gameOver = false;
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
      } else if (STATE.timerSec % 30 === 0) {
        persistCurrentSession();
      }
    }, 1000);
  } else {
    $("timerCard").classList.add("hidden");
  }

  $("energyCard").classList.toggle("hidden", !isGamifOn());
  switchPage("pageQuiz");
  renderQuestion();
  persistCurrentSession();
}

function updateTimerDisplay() {
  const t = Math.max(0, STATE.timerSec);
  $("timerText").textContent = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/* ----- Draft jawaban & render engine ----- */
function setDraft(qId, patch) {
  const cur = STATE.answers[qId] || {};
  if (cur.submitted) return;
  STATE.answers[qId] = { ...cur, ...patch };
}

function toggleOption(q, letter) {
  const cur = STATE.answers[q.id]?.selected || [];
  const multi = getAnswerKeys(q).length > 1;
  const next = multi ? (cur.includes(letter) ? cur.filter(x => x !== letter) : [...cur, letter]) : [letter];
  setDraft(q.id, { selected: next });
  renderEngine();
}

function applyTextZoom() {
  const el = $("vignetteText");
  if (el) el.style.fontSize = STATE.bigText ? "1.2rem" : "";
}

function renderEngine() {
  const q = currentQ();
  if (!q) return;
  const ans = STATE.answers[q.id] || {};
  const submitted = Boolean(ans.submitted);
  const reveal = submitted && STATE.mode === "instant";
  const container = $("engineContainer");

  if (isPrakQ(q)) {
    renderPraktikumEngine(container, q, ans, {
      submitted,
      reveal,
      onChange: inputs => setDraft(q.id, { inputs }),
      onClear: () => {
        setDraft(q.id, { inputs: [] });
        renderEngine();
      }
    });
  } else {
    renderCBTEngine(container, q, ans, { submitted, reveal, onToggle: letter => toggleOption(q, letter) });
  }
  applyTextZoom();
}

function refreshBookmarkUI() {
  const q = currentQ();
  if (!q) return;
  $("bookmarkIcon").className = STATE.bookmarks.has(q.id) ? "fa-solid fa-flag text-sm text-amber-500" : "fa-regular fa-flag text-sm";
}

function renderQuestion() {
  const q = currentQ();
  if (!q) return;

  const ans = STATE.answers[q.id] || {};
  const submitted = Boolean(ans.submitted);
  const prak = isPrakQ(q);

  $("qNumberBadge").textContent = STATE.idx + 1;
  $("qTopicLabel").textContent = `${STATE.selectedModule?.title || "Modul"} • ${q.topic || "Umum"}`;
  refreshBookmarkUI();

  // Hint (disembunyikan di mode ujian)
  $("hintPanel").classList.add("hidden");
  const hintText = String(q.hint || "").trim();
  $("hintBtn").classList.toggle("hidden", !hintText || STATE.mode === "exam");
  $("hintText").textContent = hintText;

  renderEngine();

  $("prevBtn").disabled = STATE.idx === 0;
  $("nextBtn").disabled = STATE.idx === STATE.quizQuestions.length - 1;
  $("submitBtn").disabled = submitted;
  $("submitBtn").innerHTML = submitted
    ? `<i class="fa-solid fa-check"></i> Sudah Dijawab`
    : `<i class="fa-solid fa-paper-plane"></i> Submit Jawaban`;

  const explainBox = $("instantExplain");
  if (submitted && STATE.mode === "instant") {
    explainBox.classList.remove("hidden");
    explainBox.innerHTML = buildExplanationHTML(q, ans, prak);
  } else {
    explainBox.classList.add("hidden");
    explainBox.innerHTML = "";
  }

  updateStatsAndPalette();
}

function handleSubmitCurrentQuestion() {
  const q = currentQ();
  if (!q || STATE.answers[q.id]?.submitted) return;

  const prak = isPrakQ(q);
  let evalResult;
  let draft;

  if (prak) {
    const inputs = collectPraktikumInputs($("engineContainer"));
    if (inputs.length === 0 || inputs.every(v => !String(v).trim())) {
      showToast("Isi kolom identifikasi preparat terlebih dahulu!", "warn");
      return;
    }
    draft = { inputs };
    evalResult = evaluatePraktikum(q, inputs);
  } else {
    const selected = STATE.answers[q.id]?.selected || [];
    if (selected.length === 0) {
      showToast("Pilih minimal satu jawaban terlebih dahulu!", "warn");
      return;
    }
    draft = { selected };
    evalResult = evaluateCBT(q, selected);
  }

  STATE.answers[q.id] = {
    ...STATE.answers[q.id],
    ...draft,
    submitted: true,
    status: evalResult.status, // "correct" | "partial" | "wrong"
    score: evalResult.score, // 0..1
    slotResults: evalResult.slotResults || null
  };

  if (isGamifOn()) {
    if (evalResult.status === "correct") {
      STATE.streak++;
      STATE.maxStreak = Math.max(STATE.maxStreak, STATE.streak);
      if (STATE.streak % 5 === 0) {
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
  checkGameOver();
}

// Energi habis → langsung ke halaman hasil (hanya saat gamifikasi aktif)
function checkGameOver() {
  if (!isGamifOn() || STATE.energy > 0 || STATE.gameOver) return;
  STATE.gameOver = true;
  showToast("Energi habis — GAME OVER", "error");
  finishQuiz();
}

function triggerEnergyPop() {
  const pop = $("energyPop");
  if (!pop) return;
  pop.classList.remove("hidden");
  pop.classList.add("flex");
  setTimeout(() => {
    pop.classList.add("hidden");
    pop.classList.remove("flex");
  }, 1400);
}

function buildExplanationHTML(q, ans, prak) {
  const submitted = Boolean(ans?.submitted);
  const statusMap = {
    correct: { bg: "bg-emerald-600", icon: "fa-circle-check", title: "Jawaban Tepat!" },
    partial: { bg: "bg-amber-500", icon: "fa-circle-half-stroke", title: "Jawaban Sebagian Benar" },
    wrong: { bg: "bg-rose-600", icon: "fa-circle-xmark", title: "Jawaban Belum Tepat" },
    skipped: { bg: "bg-slate-500", icon: "fa-circle-minus", title: "Tidak Dijawab" }
  };
  const st = statusMap[submitted ? ans.status || "wrong" : "skipped"] || statusMap.wrong;

  let keySummary;
  if (prak) {
    const slots = getPraktikumSlots(q);
    const results = Array.isArray(ans?.slotResults) ? ans.slotResults : [];
    keySummary = slots
      .map((s, i) => {
        const r = results[i];
        const icon = r
          ? r.isCorrect
            ? `<i class="fa-solid fa-circle-check text-emerald-500 mt-0.5"></i>`
            : `<i class="fa-solid fa-circle-xmark text-rose-500 mt-0.5"></i>`
          : `<i class="fa-solid fa-key text-emerald-500 mt-0.5"></i>`;
        return `
          <div class="flex items-start gap-2 text-xs">
            ${icon}
            <div class="min-w-0">
              <p class="font-bold text-slate-700 dark:text-slate-200">${escapeHTML(s.label)}</p>
              ${r ? `<p class="text-slate-500 dark:text-slate-400">Jawabanmu: <span class="font-medium text-slate-700 dark:text-slate-200">${escapeHTML(r.userValue || "(kosong)")}</span></p>` : ""}
              <p class="text-emerald-700 dark:text-emerald-300">Kunci: <strong>${escapeHTML(s.acceptedAnswers.join(" / ") || "-")}</strong></p>
            </div>
          </div>`;
      })
      .join("");
  } else {
    keySummary = `<p class="text-xs font-bold text-emerald-700 dark:text-emerald-300">Kunci Jawaban: ${escapeHTML(getAnswerKeys(q).join(", ") || "-")}</p>`;
  }

  return `
    <div class="px-5 py-3 ${st.bg} text-white flex items-center justify-between">
      <p class="font-display font-bold text-sm flex items-center gap-2"><i class="fa-solid ${st.icon}"></i> ${st.title}</p>
      ${submitted ? `<span class="text-xs font-semibold opacity-90">Skor: ${Math.round((ans.score || 0) * 100)}%</span>` : ""}
    </div>
    <div class="p-5 space-y-3 text-xs sm:text-sm">
      <div class="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 space-y-2">${keySummary}</div>
      ${buildStructuredExplanationHTML(q)}
    </div>`;
}

function updateStatsAndPalette() {
  const total = STATE.quizQuestions.length;
  const answeredCount = Object.values(STATE.answers).filter(a => a && a.submitted).length;
  const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  const exam = STATE.mode === "exam";

  $("progText").textContent = `${answeredCount}/${total}`;
  $("progBar").style.width = `${pct}%`;
  $("answeredBadge").textContent = `${answeredCount}/${total}`;

  $("energyText").textContent = STATE.energy;
  $("energyBar").style.width = `${STATE.energy}%`;
  $("energyBar").className = `energy-bar h-full ${STATE.energy > 50 ? "bg-emerald-500" : STATE.energy > 25 ? "bg-amber-500" : "bg-rose-500"}`;

  const legend = $("paletteLegend");
  if (legend) {
    legend.innerHTML = exam
      ? `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-brand-500"></span> Sudah dijawab</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded border-2 border-amber-400"></span> Bookmark</div>`
      : `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-emerald-500"></span> Benar</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-amber-500"></span> Sebagian</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-rose-500"></span> Salah</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded border-2 border-amber-400"></span> Bookmark</div>`;
  }

  const palette = $("navPalette");
  palette.innerHTML = STATE.quizQuestions
    .map((q, i) => {
      const a = STATE.answers[q.id];
      let bg = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300";
      if (a?.submitted) {
        if (exam) bg = "bg-brand-500 text-white"; // mode ujian: jangan bocorkan benar/salah
        else if (a.status === "correct") bg = "bg-emerald-500 text-white";
        else if (a.status === "partial") bg = "bg-amber-500 text-white";
        else bg = "bg-rose-500 text-white";
      }
      const ring = i === STATE.idx ? "ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-slate-900" : "";
      const bm = STATE.bookmarks.has(q.id) ? "border-2 border-amber-400" : "";
      return `<button type="button" data-nav-idx="${i}" class="nav-pill h-8 rounded-lg font-display font-bold text-xs flex items-center justify-center ${bg} ${ring} ${bm}">${i + 1}</button>`;
    })
    .join("");

  palette.querySelectorAll(".nav-pill").forEach(btn =>
    btn.addEventListener("click", () => {
      STATE.idx = Number(btn.dataset.navIdx);
      renderQuestion();
    })
  );
}

function initQuizControls() {
  $("prevBtn")?.addEventListener("click", () => {
    if (STATE.idx > 0) {
      STATE.idx--;
      renderQuestion();
    }
  });
  $("nextBtn")?.addEventListener("click", () => {
    if (STATE.idx < STATE.quizQuestions.length - 1) {
      STATE.idx++;
      renderQuestion();
    }
  });
  $("submitBtn")?.addEventListener("click", handleSubmitCurrentQuestion);

  $("bookmarkBtn")?.addEventListener("click", () => {
    const q = currentQ();
    if (!q) return;
    if (STATE.bookmarks.has(q.id)) STATE.bookmarks.delete(q.id);
    else STATE.bookmarks.add(q.id);
    // Tidak me-render ulang engine agar isian yang sedang diketik tidak hilang
    refreshBookmarkUI();
    updateStatsAndPalette();
    persistCurrentSession();
  });

  $("hintBtn")?.addEventListener("click", () => {
    const q = currentQ();
    if (!q || !q.hint) return;
    const panel = $("hintPanel");
    if (panel.classList.contains("hidden")) {
      panel.classList.remove("hidden");
      if (isGamifOn() && !STATE.answers[q.id]?.hintUsed) {
        STATE.energy = Math.max(0, STATE.energy - 5);
        STATE.answers[q.id] = { ...(STATE.answers[q.id] || {}), hintUsed: true };
        updateStatsAndPalette();
        checkGameOver();
      }
    } else {
      panel.classList.add("hidden");
    }
  });

  $("vignetteZoomBtn")?.addEventListener("click", () => {
    STATE.bigText = !STATE.bigText;
    applyTextZoom();
  });

  $("pauseSaveBtn")?.addEventListener("click", async () => {
    clearInterval(STATE.timerInterval);
    await persistCurrentSession();
    switchPage("pageCover");
    await renderSavedSessionsList();
    showToast("Progres latihan berhasil disimpan.", "success");
  });

  $("finishBtn")?.addEventListener("click", () => {
    const unanswered = STATE.quizQuestions.filter(q => !STATE.answers[q.id]?.submitted).length;
    const msg =
      unanswered > 0
        ? `Masih ada ${unanswered} soal yang belum disubmit. Yakin ingin mengakhiri latihan?`
        : "Akhiri latihan dan lihat hasil evaluasi lengkap?";
    showConfirm("Selesaikan Latihan", msg, finishQuiz);
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      if (!$("zoomModal").classList.contains("hidden")) closeZoom();
      else if (!$("reportModal").classList.contains("hidden")) closeModal("reportModal");
      return;
    }
    if ($("pageQuiz").classList.contains("hidden") || isAnyModalOpen()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = document.activeElement?.tagName;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmitCurrentQuestion();
      }
      return;
    }

    const key = e.key.toUpperCase();
    if (["A", "B", "C", "D", "E"].includes(key)) {
      document.querySelector(`#engineContainer .cbt-opt-btn[data-option="${key}"]`)?.click();
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSubmitCurrentQuestion();
    } else if (e.key === "ArrowRight") {
      $("nextBtn")?.click();
    } else if (e.key === "ArrowLeft") {
      $("prevBtn")?.click();
    } else if (key === "M") {
      $("bookmarkBtn")?.click();
    }
  });
}

/* =========================================================
   HASIL, ANALITIK, EKSPOR & PDF
   ========================================================= */
async function finishQuiz(opts = {}) {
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

  $("gameOverBanner")?.classList.toggle("hidden", !STATE.gameOver);
  if ($("resultKicker")) $("resultKicker").textContent = STATE.gameOver ? "Game Over" : "Evaluasi Selesai";

  $("statCorrect").textContent = correct;
  $("statWrong").textContent = wrong;
  $("statSkip").textContent = skip;
  $("statStreak").textContent = STATE.maxStreak;

  $("topicAnalysis").innerHTML = Array.from(topicStats.entries())
    .map(([topic, st]) => {
      const pct = Math.round((st.scoreSum / st.total) * 100);
      const barColor = pct >= 80 ? "bg-emerald-500" : pct >= 60 ? "bg-amber-500" : "bg-rose-500";
      return `
        <div>
          <div class="flex justify-between text-xs font-semibold mb-1"><span class="truncate pr-2">${escapeHTML(topic)}</span><span>${pct}%</span></div>
          <div class="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div class="h-full ${barColor}" style="width:${pct}%"></div></div>
        </div>`;
    })
    .join("");

  $("resultReviewList").innerHTML = STATE.quizQuestions
    .map((q, idx) => {
      const a = STATE.answers[q.id] || {};
      const statusBadge = !a.submitted
        ? `<span class="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold">Kosong</span>`
        : a.status === "correct"
          ? `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">Benar</span>`
          : `<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">Salah / Parsial</span>`;
      const img = getImageUrl(q);

      return `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-display font-bold text-brand-600 dark:text-brand-400">Soal #${idx + 1} • ${escapeHTML(q.topic || "Umum")}</span>
            ${statusBadge}
          </div>
          <p class="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 whitespace-pre-line">${escapeHTML(getQuestionText(q))}</p>
          ${
            img
              ? `<div class="q-image-frame"><img data-q-img src="${escapeHTML(img)}" data-zoom-src="${escapeHTML(img)}" alt="Gambar soal" class="max-h-44 rounded-lg border border-slate-200 dark:border-slate-700 object-contain cursor-zoom-in" /></div>`
              : ""
          }
          <div class="pt-1 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">${buildExplanationHTML(q, a, isPrakQ(q))}</div>
        </div>`;
    })
    .join("");
  bindImageFallbacks($("resultReviewList"), { report: false });

  // Sesi selesai → TIDAK dihapus: ditandai selesai dan tetap tersimpan sebagai riwayat pengerjaan
  if (!opts.replay && STATE.activeSessionId) {
    STATE.sessionMeta = { finished: true, finishedAt: Date.now(), scorePct: finalPct, correct, wrong, skip, gameOver: !!STATE.gameOver };
    await persistCurrentSession();
    STATE.activeSessionId = null;
  }

  switchPage("pageResult");
}

function answerKeyText(q) {
  return isPrakQ(q)
    ? getPraktikumSlots(q)
        .map(s => `${s.label}: ${s.acceptedAnswers.join(" / ")}`)
        .join(" | ")
    : getAnswerKeys(q).join(", ") || "-";
}

function initResultControls() {
  $("retryAllBtn")?.addEventListener("click", () => startNewSession(STATE.quizQuestions));

  $("retryWrongBtn")?.addEventListener("click", () => {
    const wrongQs = STATE.quizQuestions.filter(q => STATE.answers[q.id]?.status !== "correct");
    if (wrongQs.length === 0) {
      showToast("Semua soal sudah dijawab benar!", "success");
      return;
    }
    startNewSession(wrongQs);
  });

  $("exportWrongBtn")?.addEventListener("click", () => {
    const wrongQs = STATE.quizQuestions.filter(q => STATE.answers[q.id]?.status !== "correct");
    if (wrongQs.length === 0) {
      showToast("Tidak ada soal salah untuk diekspor.", "info");
      return;
    }
    const text = wrongQs
      .map(
        (q, i) =>
          `${i + 1}. [${q.topic || "Umum"}] ${getQuestionText(q)}\n   Kunci: ${answerKeyText(q)}\n   Pembahasan: ${q.explanation || "-"}`
      )
      .join("\n\n");

    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `Soal_Salah_${(STATE.selectedModule?.title || "CBT_Iris").replace(/\s+/g, "_")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Daftar soal salah berhasil diunduh (.txt).", "success");
  });

  $("downloadPdfBtn")?.addEventListener("click", () => printResultReport());

  $("backToCoverBtn")?.addEventListener("click", async () => {
    switchPage("pageCover");
    await renderSavedSessionsList();
  });
}

/* Cetak / simpan PDF: dokumen khusus dibuat di iframe tersembunyi (tanpa Tailwind/animasi),
   jadi tidak membebani halaman utama dan tidak "stuck loading". */
async function printResultReport() {
  const btn = $("downloadPdfBtn");
  const qs = STATE.quizQuestions || [];
  if (!qs.length) return showToast("Belum ada hasil untuk dicetak.", "error");
  const origHTML = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyiapkan…`; }
  const restore = () => { if (btn) { btn.disabled = false; btn.innerHTML = origHTML; } };

  try {
    const e = escapeHTML;
    const title = STATE.selectedModule?.title || "CBT Iris";
    // Nama file PDF = judul modul (dibersihkan dari karakter yang dilarang di nama file)
    const fname = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "CBT Iris";
    // Semua soal dulu (tanpa kunci), lalu satu halaman pembahasan per soal. Tautan di PDF saling terhubung.
    let correct = 0, wrong = 0, skip = 0, sum = 0;
    qs.forEach(q => {
      const a = STATE.answers[q.id];
      if (!a || !a.submitted) skip++;
      else { sum += a.score || 0; if (a.status === "correct") correct++; else wrong++; }
    });
    const pct = Math.round((sum / qs.length) * 100);
    const logo = new URL("assets/logo.png", location.href).href;
    const nl = t => e(t).replace(/\n/g, "<br>");

    const soalHtml = qs.map((q, i) => {
      const prak = isPrakQ(q);
      const img = getImageUrl(q);
      let body = "";
      if (prak) {
        body = `<table>` + getPraktikumSlots(q).map(s => `<tr><td class="lbl">${e(s.label)}</td><td class="line"></td></tr>`).join("") + `</table>`;
      } else {
        const opts = getOptions(q);
        body = Object.keys(opts).map(L => `<div class="opt"><b>${L}.</b> ${e(opts[L])}</div>`).join("");
      }
      return `<section class="q" id="s${i + 1}"><div class="qh"><b>Soal ${i + 1}</b> · ${e(q.topic || "Umum")}
        <a class="go" href="#p${i + 1}">Lihat pembahasan &rarr;</a></div>
        <p class="qt">${nl(getQuestionText(q))}</p>
        ${img ? `<img src="${e(img)}" alt="">` : ""}${body}</section>`;
    }).join("");

    const pembHtml = qs.map((q, i) => {
      const a = STATE.answers[q.id] || {};
      const prak = isPrakQ(q);
      const st = !a.submitted ? "Tidak dijawab" : a.status === "correct" ? "Benar" : a.status === "partial" ? "Sebagian" : "Salah";
      const cls = !a.submitted ? "sk" : a.status === "correct" ? "ok" : "no";
      const img = getImageUrl(q);
      let body = "";
      if (prak) {
        const res = Array.isArray(a.slotResults) ? a.slotResults : [];
        body = `<table>` + getPraktikumSlots(q).map((s, k) => {
          const r = res[k];
          return `<tr><td class="lbl">${e(s.label)}</td><td>${r ? "Jawabanmu: " + e(r.userValue || "(kosong)") + " " + (r.isCorrect ? "✓" : "✗") : ""}</td><td><b>Kunci: ${e(s.acceptedAnswers.join(" / "))}</b></td></tr>`;
        }).join("") + `</table>`;
      } else {
        const keys = getAnswerKeys(q);
        const picked = Array.isArray(a.selected) ? a.selected : a.selected ? [a.selected] : [];
        const opts = getOptions(q);
        body = Object.keys(opts).map(L => {
          const isK = keys.includes(L), isP = picked.includes(L);
          return `<div class="opt ${isK ? "key" : isP ? "pick" : ""}"><b>${L}.</b> ${e(opts[L])}${isK ? " <i>(kunci)</i>" : ""}${isP && !isK ? " <i>(jawabanmu)</i>" : ""}</div>`;
        }).join("");
      }
      const extra = [q.explanation && `<div class="box"><b>Pembahasan</b><br>${nl(q.explanation)}</div>`,
        q.mnemonic && `<div class="box"><b>Mnemonic</b><br>${nl(q.mnemonic)}</div>`,
        getNote(q) && `<div class="box"><b>Catatan</b><br>${nl(getNote(q))}</div>`].filter(Boolean).join("");
      return `<section class="q pg" id="p${i + 1}"><div class="qh"><b>Pembahasan soal ${i + 1}</b> · ${e(q.topic || "Umum")} <span class="st ${cls}">${st}</span></div>
        <p class="qt">${nl(getQuestionText(q))}</p>
        ${img ? `<img src="${e(img)}" alt="">` : ""}${body}${extra}
        <a class="go back" href="#s${i + 1}">&larr; Kembali ke soal ${i + 1}</a> <a class="go back" href="#toc">&uarr; Daftar isi</a></section>`;
    }).join("");

    // Daftar isi per topik: tiap nomor soal adalah tautan ke soalnya
    const tmap = new Map();
    qs.forEach((q, i) => { const t = (q.topic || "Umum").trim(); if (!tmap.has(t)) tmap.set(t, []); tmap.get(t).push(i + 1); });
    const tocHtml = `<div class="toc" id="toc"><b>Daftar isi per topik</b>` + Array.from(tmap.entries()).map(([t, ns]) =>
      `<div class="tr"><span class="tn">${e(t)} <small>(${ns.length})</small></span><span>${ns.map(n => `<a href="#s${n}">${n}</a>`).join(" ")}</span></div>`).join("") + `</div>`;

    const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${e(fname)}</title><style>
      @page{size:A4;margin:14mm}
      *{box-sizing:border-box}body{font:12px/1.5 Arial,Helvetica,sans-serif;color:#111;margin:0}
      .hd{display:flex;align-items:center;gap:12px;border-bottom:2px solid #0f766e;padding-bottom:8px;margin-bottom:10px}
      .hd img{width:46px;height:46px;border-radius:50%}.hd h1{font-size:17px;margin:0}.hd p{margin:0;color:#555}
      .sum{display:flex;gap:8px;margin:8px 0 12px}.sum div{flex:1;border:1px solid #ccc;border-radius:6px;padding:6px;text-align:center}
      .sum b{display:block;font-size:16px}
      .q{border:1px solid #ccc;border-radius:6px;padding:8px 10px;margin:0 0 9px;break-inside:avoid-page}
      .pg{break-before:page;margin:0}
      .qh{color:#0f766e;margin-bottom:3px}.st{float:right;font-weight:700}.ok{color:#047857}.no{color:#be123c}.sk{color:#64748b}
      .go{float:right;color:#0f766e;font-weight:700;text-decoration:none;border:1px solid #0f766e;border-radius:5px;padding:1px 8px;font-size:11px}
      .back{float:none;display:inline-block;margin-top:10px}
      .toc{border:1px solid #ccc;border-radius:6px;padding:8px 10px;margin:0 0 12px}.tr{display:flex;gap:10px;padding:3px 0;border-bottom:1px dotted #ddd}.tn{flex:0 0 38%;font-weight:600}
      .tr a{display:inline-block;min-width:22px;text-align:center;margin:1px;padding:0 4px;border:1px solid #0f766e;border-radius:4px;color:#0f766e;text-decoration:none;font-size:11px}
      .qt{margin:2px 0 5px;font-weight:600}.q img{max-height:170px;max-width:100%;display:block;margin:4px 0;border:1px solid #ddd}
      .opt{padding:2px 6px;margin:1px 0;border-radius:4px}.key{background:#d1fae5}.pick{background:#ffe4e6}
      .box{background:#f1f5f9;border-radius:5px;padding:5px 8px;margin-top:5px}
      table{width:100%;border-collapse:collapse}td{padding:2px 4px;border-bottom:1px solid #eee;vertical-align:top}.lbl{width:20%;font-weight:700}.line{border-bottom:1px solid #777;height:20px}
    </style></head><body>
      <div class="hd"><img src="${e(logo)}" alt=""><div><h1>${e(title)}</h1><p>${qs.length} soal · ${new Date().toLocaleString("id-ID")} · tekan "Lihat pembahasan" di tiap soal</p></div></div>
      <div class="sum"><div><b>${pct}%</b>Skor</div><div><b>${correct}</b>Benar</div><div><b>${wrong}</b>Salah</div><div><b>${skip}</b>Kosong</div><div><b>${qs.length}</b>Total</div></div>
      ${tocHtml}${soalHtml}${pembHtml}</body></html>`;

    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    doc.open(); doc.write(html); doc.close();

    // tunggu gambar (maks 6 detik), lalu cetak
    const imgs = Array.from(doc.images);
    await Promise.race([
      Promise.all(imgs.map(im => (im.complete ? 1 : new Promise(r => { im.onload = im.onerror = r; })))),
      new Promise(r => setTimeout(r, 6000))
    ]);
    // Chrome memakai judul halaman utama sebagai nama file saat simpan PDF; set sementara lalu kembalikan
    const prevTitle = document.title;
    document.title = fname;
    const cleanup = () => { document.title = prevTitle; setTimeout(() => frame.remove(), 1000); };
    frame.contentWindow.addEventListener("afterprint", cleanup);
    window.addEventListener("afterprint", () => { document.title = prevTitle; }, { once: true });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => { document.title = prevTitle; if (frame.isConnected) frame.remove(); }, 120000);
  } catch (err) {
    console.error("Cetak gagal:", err);
    showToast("Gagal menyiapkan cetakan: " + (err.message || err), "error");
  } finally {
    restore();
  }
}

/* =========================================================
   MODAL LAPORAN
   ========================================================= */
function openReportModal(preset) {
  const q = currentQ();
  if (!q) return;
  $("reportQuestionId").value = q.id;
  $("reportQuestionPreview").textContent = getQuestionText(q) || "(Soal Bergambar)";
  $("reportDesc").value = "";
  if (preset) $("reportType").value = preset;
  openModal("reportModal");
}

function initModals() {
  $("reportBtn")?.addEventListener("click", () => openReportModal());
  $("closeReportBtn")?.addEventListener("click", () => closeModal("reportModal"));

  $("submitReportBtn")?.addEventListener("click", async () => {
    const qId = $("reportQuestionId").value;
    const q = STATE.quizQuestions.find(x => x.id === qId) || currentQ();
    if (!q) return;
    const desc = $("reportDesc").value.trim();
    if (!desc) {
      showToast("Tuliskan detail masalah soal terlebih dahulu.", "warn");
      return;
    }

    const btn = $("submitReportBtn");
    btn.disabled = true;
    try {
      await window.IrisDB.submitQuestionReport({
        moduleId: STATE.selectedModuleId,
        moduleTitle: STATE.selectedModule?.title || "Modul",
        questionId: q.id,
        questionPreview: getQuestionText(q).slice(0, 140),
        category: $("reportType").value,
        reporterName: $("reportName").value.trim() || STATE.user?.displayName || "Anonim",
        reporterEmail: STATE.user?.email || "",
        description: desc.slice(0, 1500)
      });
      closeModal("reportModal");
      showToast("Laporan terkirim ke Admin. Terima kasih!", "success");
    } catch (err) {
      showToast("Gagal mengirim laporan: " + err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });
}

/* =========================================================
   BOOTSTRAP
   ========================================================= */
function boot() {
  initTheme();
  initGlobalHandlers();
  initAuth();
  initCoverControls();
  initQuizControls();
  initResultControls();
  initModals();
  $("questionSearchInput")?.addEventListener("input", e => {
    STATE.searchTerm = e.target.value || "";
    updateSelectedCount();
  });
  ensureModules();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();

/* ---------- Pemberitahuan pembaruan soal (tidak mengubah kuis yang sedang berjalan) ---------- */
(function watchQuestionUpdates() {
  let busy = false;
  async function check() {
    const id = STATE.selectedModuleId;
    if (busy || !id || !STATE.quizQuestions?.length || document.hidden) return;
    busy = true;
    try {
      const fresh = await window.IrisDB.fetchModule(id);
      const cur = STATE.selectedModule?.version ?? null;
      if (fresh && fresh.version != null && cur != null && fresh.version !== cur && STATE._notifiedVersion !== fresh.version) {
        STATE._notifiedVersion = fresh.version;
        showToast("Ada pembaruan soal. Kuis ini tetap memakai soal lama; selesai dulu, lalu pilih modul lagi untuk memakai versi terbaru.", "warn");
      }
    } catch (e) { /* offline: abaikan */ }
    busy = false;
  }
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();
