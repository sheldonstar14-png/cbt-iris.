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
  getOptions,
  getExplanationImages,
  optimizeImageUrl
} from "./engine-cbt.js";
import { getSavedLang, saveLang, hasEnglish, localizeQuestion, topicName } from "./qlang.js";
import { SITE_CONFIG } from "./site-config.js";
import { cacheGet, cacheSet, isCacheFresh } from "./cache.js";
import { mergeCms, bindCms, mdLite, tierFor, TONE_CLASS } from "./cms.js";
import { byModuleOrder } from "./bundle.js";
import {
  registerSW, isReachable, fetchWithFallback, enqueue, flushQueue, queueSize,
  getUnsynced, markUnsynced, clearUnsynced, startAutoSync, initOfflineUI, onReachChange, lastKnownReach
} from "./offline.js";
import { renderPraktikumEngine, evaluatePraktikum, getPraktikumSlots, collectPraktikumInputs } from "./engine-praktikum.js";

const STATE = {
  user: null,
  role: null, // owner | admin | contributor | null (dibaca dari Firestore, bukan hardcoded)
  searchTerm: "",
  publicSettings: {},
  cms: mergeCms(null), // konfigurasi tampilan & isi (CMS); bawaan bila belum pernah disimpan
  touched: { mode: false, gamif: false, order: false }, // pilihan sesi yang sudah diubah pengguna
  authMode: "guest", // "google" | "guest"
  modules: [],
  selectedModuleId: null,
  selectedModule: null,
  allQuestions: [],
  selectedTopics: new Set(),
  selectedSources: new Set(), // sumber soal terpilih (dikelompokkan otomatis dari kolom "Sumber")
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
  bigText: false,
  weakStats: new Map(), // bank soal salah: qid → { wrong, total, last }
  weakModuleId: null,
  updatedQIds: new Set(), // soal yang baru diperbarui admin selama sesi ini (ditandai di navigasi)
  reviewFilter: "all", // sortir pembahasan di halaman hasil: all | correct | wrong | skip | bookmark
  // Privasi: warna benar/salah di Navigasi Soal bisa disembunyikan (jadi abu-abu). Disimpan di browser ini.
  hidePaletteColors: (() => { try { return localStorage.getItem("cbt_iris_hide_palette_colors") === "1"; } catch { return false; } })(),
  lang: getSavedLang() // "id" | "en" — bahasa teks soal (UI tetap dari CMS)
};

const $ = id => document.getElementById(id);
const G = () => STATE.cms.session.gamification; // angka gamifikasi dari CMS
const feat = name => Boolean(STATE.cms.features[name]);
/** Teks antarmuka dari CMS; {n} dst. diganti dari `vars` */
const t = (key, vars) => String(STATE.cms.texts[key] ?? "").replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? vars[k] : m));
const modeLabel = id => STATE.cms.session.modes.find(m => m.id === id)?.label || id;
let selectToken = 0;
let modulesPromise = null;

// Tautan panel muncul untuk semua anggota tim (owner/admin/kontributor); izin sebenarnya dijaga firestore.rules
// Modul berstatus "upcoming" (Akan Datang): tampil untuk semua, tetapi hanya owner/admin yang boleh mengerjakan
const canTryUpcoming = () => Boolean(STATE.user && STATE.authMode === "google" && (STATE.role === "owner" || STATE.role === "admin"));
const isModuleLocked = m => Boolean(m && m.status === "upcoming" && !canTryUpcoming());

/* ---------- Sumber soal ---------- */
const NO_SOURCE = "__none__";
// Kunci pengelompokan: spasi dirapikan, ekstensi file (.pdf dst.) dibuang, huruf besar/kecil diabaikan.
// "UAB 1 FARMAKOLOGI 2016-2021.pdf" dan "uab 1 farmakologi 2016-2021" → satu sumber.
// Soal tanpa sumber → satu kelompok sendiri. Nama tampilan = tulisan pertama yang ditemukan.
const SOURCE_LABELS = new Map();
const sourceKey = q => {
  const display = String(q?.source || "").replace(/\s+/g, " ").trim().replace(/\.(pdf|docx?|xlsx?|pptx?|txt|csv|json)$/i, "").trim();
  if (!display) return NO_SOURCE;
  const key = display.toLowerCase();
  if (!SOURCE_LABELS.has(key)) SOURCE_LABELS.set(key, display);
  return key;
};
const sourceLabel = key => (key === NO_SOURCE ? "Tanpa sumber" : SOURCE_LABELS.get(key) || key);

function isCurrentUserAdmin() {
  return Boolean(STATE.user && STATE.authMode === "google" && STATE.role);
}

const LQ = q => localizeQuestion(q, STATE.lang);
const currentQ = () => LQ(STATE.quizQuestions[STATE.idx]);
const isPrakQ = q => (q?.engineType ? q.engineType === "praktikum" : STATE.selectedModule?.type === "praktikum");
// Gamifikasi hanya jalan di mode instan (di mode ujian akan membocorkan benar/salah)
const isGamifOn = () => G().enabled && STATE.gamification && STATE.mode === "instant";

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
const MODAL_IDS = ["reportModal", "zoomModal", "confirmModal", "inboxModal"];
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
function setDarkUI(dark) {
  document.documentElement.classList.toggle("dark", dark);
  if ($("themeIcon")) $("themeIcon").className = dark ? "fa-solid fa-sun text-sm text-amber-400" : "fa-solid fa-moon text-sm";
}

function initTheme() {
  const saved = localStorage.getItem("cbt_iris_theme");
  setDarkUI(window.IrisTheme ? window.IrisTheme.resolveDark(STATE.cms.theme.defaultMode, saved) : saved === "dark");
  $("themeToggle")?.addEventListener("click", () => {
    const nowDark = !document.documentElement.classList.contains("dark");
    setDarkUI(nowDark);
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
      const roleKey = `cbt_iris_role_${user.uid}`;
      try {
        if (await isReachable()) {
          const r = await window.IrisDB.getRole(user.email);
          STATE.role = r?.role || null;
          try { localStorage.setItem(roleKey, STATE.role || ""); } catch { /* abaikan */ }
        } else {
          STATE.role = localStorage.getItem(roleKey) || null; // offline: peran terakhir yang diketahui
        }
      } catch (e) {
        console.warn("Peran tidak termuat:", e.message);
      }
      renderAuthUI();
    }
    loadInbox(); // kotak masuk balasan laporan (1 pembacaan; kosong untuk Guest)
    refreshReportReplyUI();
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

/* =========================================================
   KONFIGURASI CMS → TAMPILAN
   ========================================================= */
const TYPE_ICON = { cbt: "fa-stethoscope", praktikum: "fa-microscope" };

function applyCms(cms = STATE.cms) {
  STATE.cms = cms;
  window.IrisTheme?.apply(cms.theme);
  bindCms(document, cms);

  const name = cms.brand.siteName || SITE_CONFIG.defaultSiteName;
  document.title = name;
  document.querySelectorAll(".siteNameInline").forEach(el => (el.textContent = name));
  ["siteNameHeader", "siteNameCover"].forEach(id => {
    if ($(id)) $(id).textContent = name;
  });
  if (cms.brand.faviconUrl) {
    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(l => {
      l.href = cms.brand.faviconUrl;
      l.removeAttribute("sizes");
    });
  }
  const hero = $("coverHero");
  if (hero) {
    const base = "px-6 sm:px-10 py-7 sm:py-9 text-white ";
    const st = cms.brand.coverStyle;
    // "classic" = biru→teal tetap seperti tampilan awal, tidak ikut warna tema
    hero.className = base + (st === "solid" ? "bg-brand-600" : st === "gradient" ? "bg-gradient-to-br from-brand-600 via-brand-500 to-medi-600" : "");
    hero.style.background = st === "classic" || !st ? "linear-gradient(135deg,#2563eb 0%,#3b82f6 50%,#0d9488 100%)" : "";
  }

  // dark/light bawaan (hanya bila pengguna belum memilih sendiri)
  if (!localStorage.getItem("cbt_iris_theme") && window.IrisTheme) setDarkUI(window.IrisTheme.resolveDark(cms.theme.defaultMode, null));

  // pilihan sesi: pakai bawaan CMS selama pengguna belum mengubahnya; pastikan pilihan masih diaktifkan
  const s = cms.session;
  if (!STATE.touched.mode || !s.modes.some(m => m.id === STATE.mode && m.enabled)) STATE.mode = s.defaultMode;
  if (!STATE.touched.order || !s.orders.some(m => m.id === STATE.order && m.enabled)) STATE.order = s.defaultOrder;
  if (!STATE.touched.gamif) STATE.gamification = Boolean(s.gamification.enabled && s.gamification.defaultOn);
  if (!s.gamification.enabled) STATE.gamification = false;

  renderSessionControls();
  renderGuide();
  renderHeaderLinks();
  renderFooter();
  renderReportCategories();
  if ($("hintCostBadge")) $("hintCostBadge").textContent = "";
  if (STATE.modules.length) renderModulesGrid();
  if ($("pageQuiz") && !$("pageQuiz").classList.contains("hidden")) renderQuestion();
}

function renderGuide() {
  const box = $("guideItems");
  if (!box) return;
  box.innerHTML = STATE.cms.guide.items.map(x => `<p>• ${mdLite(x)}</p>`).join("");
}

function linkHtml(l, cls) {
  return `<a href="${escapeHTML(l.url)}" target="_blank" rel="noopener noreferrer" class="${cls}"><i class="fa-solid ${escapeHTML(l.icon)}"></i> ${escapeHTML(l.label)}</a>`;
}
function renderHeaderLinks() {
  const nav = $("headerLinks");
  if (!nav) return;
  nav.innerHTML = STATE.cms.links
    .map(l => linkHtml(l, "px-2.5 h-9 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition flex items-center gap-1.5"))
    .join("");
  nav.classList.toggle("md:flex", STATE.cms.links.length > 0);
}
function renderFooter() {
  const f = $("siteFooter");
  if (!f) return;
  const links = STATE.cms.links;
  const text = STATE.cms.brand.footer;
  f.classList.toggle("cms-hidden", !links.length && !text);
  $("footerLinks").innerHTML = links.map(l => linkHtml(l, "hover:text-brand-600 dark:hover:text-brand-400 font-semibold")).join("");
  $("footerText").innerHTML = text ? mdLite(text) : "";
}
function renderReportCategories() {
  const sel = $("reportType");
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = STATE.cms.report.categories.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join("");
  if (keep && STATE.cms.report.categories.includes(keep)) sel.value = keep;
}

/* ---------- kontrol pengaturan sesi (mode, gamifikasi, urutan) dari CMS ---------- */
function segClass(kind, active, color = "brand") {
  const base = `${kind} opt-btn flex-1 rounded-xl border-2 py-2 px-2 text-xs font-bold flex items-center justify-center gap-1`;
  if (!active) return `${base} border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300`;
  return color === "emerald"
    ? `${base} border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300`
    : `${base} border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300`;
}

function renderSessionControls() {
  if (!$("modeBtns")) return;
  const s = STATE.cms.session;
  const g = s.gamification;
  const btn = (kind, attr, it, active, color) =>
    `<button type="button" data-${attr}="${escapeHTML(it.id)}" class="${segClass(kind, active, color)}">${it.icon ? `<i class="fa-solid ${escapeHTML(it.icon)}"></i>` : ""} ${escapeHTML(it.label)}</button>`;
  const modes = s.modes.filter(m => m.enabled);
  const orders = s.orders.filter(m => m.enabled);
  $("modeBtns").innerHTML = modes.map(it => btn("modeBtn", "mode", it, it.id === STATE.mode)).join("");
  $("orderBtns").innerHTML = orders.map(it => btn("orderBtn", "order", it, it.id === STATE.order)).join("");
  $("gamifBtns").innerHTML = [
    { id: "off", label: g.offLabel, icon: "fa-infinity" },
    { id: "on", label: g.onLabel, icon: "fa-heart-pulse" }
  ].map(it => btn("gamifBtn", "gamif", it, (it.id === "on") === STATE.gamification, "emerald")).join("");
  $("modeWrap").classList.toggle("hidden", modes.length < 2);
  $("orderWrap").classList.toggle("hidden", orders.length < 2);
  $("gamifWrap").classList.toggle("hidden", !g.enabled);
  $("sessionControls").classList.toggle("hidden", modes.length < 2 && orders.length < 2 && !g.enabled);
}
const syncSettingButtons = renderSessionControls;

function applyPublicSettings() {
  if (STATE.previewLock) return; // pratinjau Panel: draf yang dikirim admin tidak boleh ditimpa data tersimpan
  const pub = STATE.publicSettings || {};
  const cms = mergeCms(pub.cms);
  if (!pub.cms && pub.siteName) cms.brand.siteName = pub.siteName; // situs lama: hanya nama yang tersimpan
  applyCms(cms);
  window.IrisTheme?.writeCache({ cms, siteName: cms.brand.siteName });

  const ann = pub.announcement;
  const bar = $("announcementBar");
  if (bar) {
    const show = Boolean(ann?.enabled && ann?.text);
    bar.classList.toggle("hidden", !show);
    if (show) bar.innerHTML = mdLite(ann.text);
  }
}

/* =========================================================
   DAFTAR MODUL (dari katalog di settings/public → 1 pembacaan)
   ========================================================= */
async function loadModulesFromFirestore() {
  const grid = $("moduleGrid");
  if (!grid) return;

  grid.innerHTML = `
    <div class="col-span-full py-8 text-center text-slate-400 text-xs">
      <i class="fa-solid fa-spinner fa-spin text-xl mb-2 text-brand-500"></i>
      <p>${escapeHTML(t("modulesLoading"))}</p>
    </div>`;

  try {
    // Dari server bila terjangkau; bila tidak (offline / WiFi memblokir), pakai salinan terakhir di perangkat.
    const { data, fromCache } = await fetchWithFallback(async () => {
      const p = (await window.IrisDB.getPublicSettings()) || {};
      // Katalog dibuat admin saat menerbitkan. Bila belum ada (situs lama), jatuh ke jalur lama: baca semua dokumen modul.
      return { pub: p, mods: Array.isArray(p.catalog) ? p.catalog : await window.IrisDB.fetchModules() };
    }, "offline:catalog", { accept: d => d.mods.length > 0 || Object.keys(d.pub).length > 0 }); // {} = server gagal membaca, bukan situs kosong
    const pub = data.pub || {};
    const mods = data.mods || [];
    STATE.catalogFromCache = Boolean(fromCache);
    if (fromCache) showToast("Offline — memakai daftar modul yang tersimpan di perangkat.", "info");
    STATE.modules = mods.filter(m => ["active", "upcoming"].includes(m.status || "active")).sort(byModuleOrder); // arsip & draf disembunyikan
    STATE.publicSettings = pub;
    applyPublicSettings();
    renderModulesGrid();
  } catch (err) {
    console.error("Gagal memuat modul:", err);
    grid.innerHTML = `
      <div class="col-span-full rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-4 text-xs text-rose-700 dark:text-rose-300">
        <p class="font-bold">Gagal terhubung ke server</p>
        <p class="mt-1">${escapeHTML(err.message || "Periksa koneksi internet atau aturan Firestore Rules.")}</p>
      </div>`;
  }
}

function moduleCard(m) {
  const isPrak = m.type === "praktikum";
  const active = STATE.selectedModuleId === m.id;
  const course = STATE.cms.courses.find(c => c.id === m.courseId);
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
    ? `<span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"><i class="fa-solid fa-hourglass-half mr-1"></i>${escapeHTML(t("badgeUpcoming"))}</span>`
    : "";
  const footRight = locked
    ? `<span class="text-amber-600 dark:text-amber-400"><i class="fa-solid fa-lock mr-1"></i>${escapeHTML(t("upcomingLocked"))}</span>`
    : upcoming
      ? `<span class="text-amber-600 dark:text-amber-400">${escapeHTML(active ? t("chosenMod") : t("tryUpcoming"))}</span>`
      : `<span class="text-brand-600 dark:text-brand-400">${escapeHTML(active ? t("chosenMod") : t("chooseMod"))}</span>`;
  const icon = m.icon || course?.icon || TYPE_ICON[isPrak ? "praktikum" : "cbt"];
  const iconStyle = course ? `style="background:${course.color}22;color:${course.color}"` : "";

  return `
    <button type="button" data-mod-id="${escapeHTML(m.id)}"
            class="moduleCard w-full min-w-0 text-left rounded-xl border-2 p-3.5 sm:p-4 transition-all ${borderCls}">
      <div class="flex items-start justify-between gap-2">
        <div class="w-9 h-9 rounded-lg ${course ? "" : badgeColor} flex items-center justify-center shrink-0" ${iconStyle}>
          <i class="fa-solid ${escapeHTML(icon)}"></i>
        </div>
        <div class="flex flex-col items-end gap-1">
          <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${badgeColor}">${escapeHTML(isPrak ? t("typePrak") : t("typeCbt"))}</span>
          ${upcomingBadge}
        </div>
      </div>
      <h4 class="font-display font-bold text-sm text-slate-800 dark:text-slate-100 mt-2.5 sm:mt-3 line-clamp-2 break-anywhere">${escapeHTML(m.title)}</h4>
      <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">${escapeHTML(m.description || t("moduleDefaultDesc"))}</p>
      <div class="mt-2.5 sm:mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2 flex-wrap text-[11px] font-semibold text-slate-500 dark:text-slate-400">
        <span><i class="fa-solid fa-list-check mr-1 text-brand-500"></i> ${escapeHTML(t("moduleCount", { n: m.questionCount || 0 }))}</span>
        ${footRight}
      </div>
    </button>`;
}

function renderModulesGrid() {
  const grid = $("moduleGrid");
  if (!grid) return;

  if (STATE.modules.length === 0) {
    const isAdmin = isCurrentUserAdmin();
    grid.innerHTML = `
      <div class="col-span-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
        <i class="fa-solid fa-folder-open text-3xl text-slate-400 mb-2"></i>
        <p class="font-display font-bold text-base">${escapeHTML(t("modulesEmptyTitle"))}</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-3">${escapeHTML(isAdmin ? t("modulesEmptyAdmin") : t("modulesEmptyUser"))}</p>
        <a href="admin.html" class="adminOnlyLink ${isAdmin ? "" : "hidden"} inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition">
          <i class="fa-solid fa-plus"></i> Panel Pengelola
        </a>
      </div>`;
    return;
  }

  // Dikelompokkan per mata kuliah bila CMS punya daftar mata kuliah dan ada modul yang ditautkan
  const courses = STATE.cms.courses;
  const hasGroups = courses.length > 0 && STATE.modules.some(m => courses.some(c => c.id === m.courseId));
  if (!hasGroups) {
    grid.className = "grid sm:grid-cols-2 gap-3";
    grid.innerHTML = STATE.modules.map(moduleCard).join("");
  } else {
    grid.className = "space-y-4";
    const sections = courses
      .map(c => ({ c, mods: STATE.modules.filter(m => m.courseId === c.id) }))
      .filter(x => x.mods.length);
    const rest = STATE.modules.filter(m => !courses.some(c => c.id === m.courseId));
    if (rest.length) sections.push({ c: { name: t("groupOther"), icon: "fa-folder", color: "#64748b" }, mods: rest });
    grid.innerHTML = sections
      .map(
        ({ c, mods }) => `
        <div>
          <p class="text-[11px] font-bold uppercase tracking-wider mb-2 flex items-center gap-1.5" style="color:${c.color}"><i class="fa-solid ${escapeHTML(c.icon)}"></i> ${escapeHTML(c.name)}</p>
          <div class="grid sm:grid-cols-2 gap-3">${mods.map(moduleCard).join("")}</div>
        </div>`
      )
      .join("");
  }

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

// Soal disimpan di IndexedDB per modul; dipakai ulang selama versi modul tidak berubah.
// Sumber: bundel (1–3 pembacaan) → jalur lama per-soal bila bundel belum diterbitkan.
async function loadQuestionsCached(mod) {
  const key = `questions:${mod.id}`;
  const cached = await cacheGet(key);
  if (isCacheFresh(cached, mod)) return cached.questions;
  const stale = Array.isArray(cached?.questions) && cached.questions.length ? cached.questions : null;
  // Offline: lebih baik soal versi lama daripada menunggu server yang tidak terjangkau.
  if (stale && !(await isReachable())) return stale;
  let version = mod.version ?? null;
  let questions = null;
  try {
    try {
      const b = await window.IrisDB.fetchBundle(mod);
      if (b) { questions = b.questions; version = b.version ?? version; }
    } catch (e) { console.warn("Bundel gagal dibaca, memakai jalur lama:", e); }
    if (!questions) questions = await window.IrisDB.fetchQuestionsByModule(mod.id);
  } catch (e) {
    if (stale) return stale;
    throw e;
  }
  cacheSet(key, { version, savedAt: Date.now(), questions });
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
  STATE.selectedModule = target || null;
  renderModulesGrid(); // perbarui highlight kartu terpilih

  const box = $("topicFilterBox");
  $("topicHint").textContent = t("loadingTopics");
  box.innerHTML = `<div class="py-4 text-center text-xs text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i> ${escapeHTML(t("loadingQuestions"))}</div>`;

  try {
    const questions = await loadQuestionsCached(STATE.selectedModule);
    if (token !== selectToken) return; // user keburu pindah modul
    STATE.allQuestions = questions;

    const topicMap = new Map();
    questions.filter(q => !q.archived).forEach(q => {
      const tp = (q.topic || "Umum").trim();
      topicMap.set(tp, (topicMap.get(tp) || 0) + 1);
    });

    STATE.selectedTopics = new Set(topicMap.keys());
    $("topicHint").textContent = t("topicsFound", { n: topicMap.size });
    renderSourceFilter(questions);

    if (topicMap.size === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic py-2">${escapeHTML(t("noQuestions"))}</p>`;
    } else {
      const tOrder = Array.isArray(STATE.selectedModule?.topicOrder) ? STATE.selectedModule.topicOrder : [];
      const rank = tp => { const i = tOrder.indexOf(tp); return i < 0 ? 9999 : i; };
      box.innerHTML = Array.from(topicMap.entries())
        .sort((a, b) => rank(a[0]) - rank(b[0])) // topik tanpa pengaturan tetap di belakang, urutan semula
        .map(
          ([topic, count]) => `
        <label class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400 transition">
          <span class="flex items-center gap-2 min-w-0">
            <input type="checkbox" class="topicCheckbox rounded text-brand-600 focus:ring-brand-500" value="${escapeHTML(topic)}" checked />
            <span class="text-xs font-medium truncate">${escapeHTML(topic)}</span>
          </span>
          <span data-topic-count class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">${count}</span>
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

// Daftar sumber dibuat otomatis dari soal modul. Filter hanya muncul bila ada ≥ 2 sumber.
function renderSourceFilter(questions) {
  const wrap = $("sourceFilterWrap");
  const box = $("sourceFilterBox");
  if (!wrap || !box) return;
  const map = new Map();
  questions.filter(q => !q.archived).forEach(q => {
    const k = sourceKey(q);
    map.set(k, (map.get(k) || 0) + 1);
  });
  STATE.selectedSources = new Set(map.keys());
  if (map.size < 2) {
    wrap.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  wrap.classList.remove("hidden");
  const entries = Array.from(map.entries()).sort((a, b) =>
    a[0] === NO_SOURCE ? 1 : b[0] === NO_SOURCE ? -1 : sourceLabel(a[0]).localeCompare(sourceLabel(b[0]), "id", { numeric: true })
  );
  box.innerHTML = entries
    .map(
      ([key, count]) => `
      <label class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-medi-400 transition" title="${escapeHTML(sourceLabel(key))}">
        <span class="flex items-center gap-2 min-w-0">
          <input type="checkbox" class="sourceCheckbox rounded text-medi-600 focus:ring-medi-500" value="${escapeHTML(key)}" checked />
          <span class="text-xs font-medium truncate ${key === NO_SOURCE ? "italic text-slate-500" : ""}">${escapeHTML(sourceLabel(key))}</span>
        </span>
        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">${count}</span>
      </label>`
    )
    .join("");
  box.querySelectorAll(".sourceCheckbox").forEach(cb =>
    cb.addEventListener("change", () => {
      if (cb.checked) STATE.selectedSources.add(cb.value);
      else STATE.selectedSources.delete(cb.value);
      updateSelectedCount();
    })
  );
}

function filteredQuestions() {
  const term = STATE.searchTerm.trim().toLowerCase();
  return STATE.allQuestions.filter(q => {
    if (q.archived) return false;
    if (!STATE.selectedSources.has(sourceKey(q))) return false;
    if (!STATE.selectedTopics.has((q.topic || "Umum").trim())) return false;
    return !term || `${getQuestionText(q)} ${q.topic || ""} ${q.source || ""}`.toLowerCase().includes(term);
  });
}

// Angka di samping tiap topik ikut menyesuaikan sumber yang dipilih
function updateTopicCounts() {
  const counts = new Map();
  STATE.allQuestions.forEach(q => {
    if (q.archived || !STATE.selectedSources.has(sourceKey(q))) return;
    const tp = (q.topic || "Umum").trim();
    counts.set(tp, (counts.get(tp) || 0) + 1);
  });
  document.querySelectorAll("#topicFilterBox label").forEach(lbl => {
    const cb = lbl.querySelector(".topicCheckbox");
    const badge = lbl.querySelector("[data-topic-count]");
    if (!cb || !badge) return;
    const n = counts.get(cb.value) || 0;
    badge.textContent = n;
    lbl.classList.toggle("opacity-50", n === 0);
  });
}

function updateSelectedCount() {
  updateTopicCounts();
  updateWeakButton();
  $("selectedCount").textContent = filteredQuestions().length;
  $("selectedCountLabel").textContent = t("selectedOf", { n: STATE.allQuestions.filter(q => !q.archived).length });
}

/* =========================================================
   PENGATURAN SESI & DAFTAR SESI TERSIMPAN
   ========================================================= */
function initCoverControls() {
  // tombol dirender ulang dari CMS, jadi pakai delegasi klik
  $("modeBtns")?.addEventListener("click", e => {
    const b = e.target.closest("[data-mode]");
    if (!b) return;
    STATE.mode = b.dataset.mode;
    STATE.touched.mode = true;
    renderSessionControls();
  });
  $("gamifBtns")?.addEventListener("click", e => {
    const b = e.target.closest("[data-gamif]");
    if (!b) return;
    STATE.gamification = b.dataset.gamif === "on";
    STATE.touched.gamif = true;
    renderSessionControls();
  });
  $("orderBtns")?.addEventListener("click", e => {
    const b = e.target.closest("[data-order]");
    if (!b) return;
    STATE.order = b.dataset.order;
    STATE.touched.order = true;
    renderSessionControls();
  });

  $("selectAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => {
      cb.checked = true;
      STATE.selectedTopics.add(cb.value);
    });
    updateSelectedCount();
  });

  $("selectAllSources")?.addEventListener("click", () => {
    document.querySelectorAll(".sourceCheckbox").forEach(cb => {
      cb.checked = true;
      STATE.selectedSources.add(cb.value);
    });
    updateSelectedCount();
  });
  $("clearAllSources")?.addEventListener("click", () => {
    document.querySelectorAll(".sourceCheckbox").forEach(cb => (cb.checked = false));
    STATE.selectedSources.clear();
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
      showToast("Pilih minimal 1 sumber dan 1 topik yang memiliki soal!", "warn");
      return;
    }
    startNewSession(filtered);
  });

  $("weakBtn")?.addEventListener("click", () => {
    if (isModuleLocked(STATE.selectedModule)) return showToast("Modul ini belum dibuka.", "warn");
    const list = weakQuestions();
    if (!list.length) return showToast("Tidak ada soal salah pada filter ini.", "info");
    // urutan "Urut" = dari yang paling sering salah; "Acak" tetap diacak
    startNewSession(list, { keepOrder: STATE.order !== "shuffle" });
    showToast(`Latihan ${list.length} soal yang sering kamu salahkan. Semangat!`, "info");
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

/* ---------- Sinkron sesi ke cloud (hemat penulisan Firestore) ----------
   Dulu: setiap jawaban, bookmark, dan tiap 30 detik di mode ujian = 1 penulisan ke Firestore.
   Sekarang: progres SELALU disimpan di perangkat seketika, tetapi dikirim ke cloud hanya bila
     - sudah ada CLOUD_EVERY jawaban baru sejak kiriman terakhir, atau
     - sudah CLOUD_MAX_DELAY sejak perubahan pertama yang belum terkirim, atau
     - pengguna menekan Simpan & Keluar / Selesai, atau tab disembunyikan/ditutup. */
const CLOUD_EVERY = 10;
const CLOUD_MAX_DELAY = 2 * 60 * 1000;
const cloudSync = { pending: new Map(), lastAnswered: {}, timer: null };
const liveUpdates = { active: false, unsub: null }; // listener realtime settings/public (lihat bagian bawah)
const isCloudUser = () => Boolean(STATE.user && STATE.authMode === "google");

async function flushCloudSessions() {
  clearTimeout(cloudSync.timer);
  cloudSync.timer = null;
  if (!isCloudUser() || cloudSync.pending.size === 0) return;
  if (lastKnownReach() === false && !(await isReachable())) {
    // Offline: sesi aman di perangkat dan sudah ditandai belum terkirim; dicoba lagi otomatis nanti.
    cloudSync.pending.forEach(p => markUnsynced(p.sessionId));
    cloudSync.pending.clear();
    return;
  }
  const uid = STATE.user.uid;
  const batch = [...cloudSync.pending.values()];
  cloudSync.pending.clear();
  for (const p of batch) {
    try {
      await window.IrisDB.saveUserSession(uid, p.sessionId, p);
      cloudSync.lastAnswered[p.sessionId] = p.answeredCount;
      clearUnsynced(p.sessionId);
      cacheCloudSession(p);
    } catch (err) {
      markUnsynced(p.sessionId);
      console.warn("Gagal sinkron sesi ke cloud:", err);
      if (!cloudSync.pending.has(p.sessionId)) cloudSync.pending.set(p.sessionId, p); // coba lagi nanti
    }
  }
}

/**
 * Simpan sesi aktif.
 *  cloud: "auto"  → ke cloud bila sudah waktunya (lihat aturan di atas)
 *         "now"   → langsung ke cloud (Simpan & Keluar, Selesai)
 *         "local" → hanya perangkat; ikut terkirim pada kiriman cloud berikutnya (dipakai pewaktu ujian)
 */
async function persistCurrentSession({ cloud = "auto" } = {}) {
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

  if (!isCloudUser()) return;
  cloudSync.pending.set(sessionId, payload);
  markUnsynced(sessionId); // dihapus setelah berhasil tersimpan di cloud; menjaga data bila tab ditutup saat offline
  const newAnswers = answeredCount - (cloudSync.lastAnswered[sessionId] ?? 0);
  if (cloud === "now" || (cloud === "auto" && newAnswers >= CLOUD_EVERY)) return flushCloudSessions();
  if (cloud === "auto" && !cloudSync.timer) cloudSync.timer = setTimeout(flushCloudSessions, CLOUD_MAX_DELAY);
}

// Tab disembunyikan / ditutup → kirim yang tertunda (best effort)
document.addEventListener("visibilitychange", () => { if (document.hidden) flushCloudSessions(); });
window.addEventListener("pagehide", () => flushCloudSessions());

/* ---------- Daftar sesi dari cloud: dibaca SEKALI per kunjungan, lalu disimpan di memori ----------
   Dulu daftar ini membaca SEMUA sesi pengguna setiap kali halaman awal tampil (login, pilih modul,
   kembali ke menu, simpan & keluar) → ratusan pembacaan per orang. */
const cloudList = { uid: null, map: null, loading: null };
const HISTORY_KEEP = 30; // riwayat selesai yang disimpan per orang; yang lebih lama dihapus otomatis
const PRUNE_PER_VISIT = 10; // hapus bertahap supaya tidak memakan kuota penghapusan sekaligus

async function getCloudSessions() {
  if (!isCloudUser()) return [];
  if (!cloudList.map && !(await isReachable())) return []; // offline: pakai sesi di perangkat saja
  const uid = STATE.user.uid;
  if (cloudList.uid !== uid) Object.assign(cloudList, { uid, map: null, loading: null });
  if (!cloudList.map) {
    if (!cloudList.loading) {
      cloudList.loading = window.IrisDB.fetchUserSessions(uid)
        .then(list => {
          if (cloudList.uid === uid) cloudList.map = new Map(list.map(s => [s.sessionId, s]));
          list.forEach(s => { if (cloudSync.lastAnswered[s.sessionId] === undefined) cloudSync.lastAnswered[s.sessionId] = s.answeredCount || 0; });
        })
        .finally(() => { cloudList.loading = null; });
    }
    await cloudList.loading;
  }
  return cloudList.map ? [...cloudList.map.values()] : [];
}
function cacheCloudSession(p) {
  if (cloudList.map && cloudList.uid === STATE.user?.uid) cloudList.map.set(p.sessionId, p);
}

// Hapus riwayat selesai yang melebihi HISTORY_KEEP (lokal + cloud)
function pruneOldHistory(sessions) {
  const finished = sessions.filter(s => s.finished).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const extra = finished.slice(HISTORY_KEEP).slice(0, PRUNE_PER_VISIT);
  if (!extra.length) return sessions;
  const local = getLocalSessions();
  const drop = new Set();
  extra.forEach(s => {
    drop.add(s.sessionId);
    delete local[s.sessionId];
    if (isCloudUser() && cloudList.map?.has(s.sessionId)) {
      cloudList.map.delete(s.sessionId);
      window.IrisDB.deleteUserSession(STATE.user.uid, s.sessionId).catch(() => {});
    }
  });
  saveLocalSessions(local);
  return sessions.filter(s => !drop.has(s.sessionId));
}

const SESSION_PREVIEW = 3; // jumlah sesi yang langsung terlihat per kelompok
const sessionListOpen = { active: false, history: false };

/* ---------- Bank soal salah lintas sesi ----------
   Dari semua riwayat pengerjaan modul yang sedang dipilih, kumpulkan soal yang:
     - jawaban TERAKHIRMU masih salah / sebagian, atau
     - sudah salah minimal WEAK_MIN_WRONG kali (walau terakhir benar, masih rawan).
   Diurutkan dari yang paling sering salah. Ikut filter sumber, topik, dan kata cari di beranda. */
const WEAK_MIN_WRONG = 2;

function refreshWeakBank(sessions) {
  STATE.lastSessions = sessions;
  const moduleId = STATE.selectedModuleId;
  const qMap = new Map((STATE.allQuestions || []).map(q => [q.id, q]));
  const stat = new Map(); // qid → { wrong, total, last }
  (sessions || [])
    .filter(s => s && s.moduleId === moduleId && s.answers)
    .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0)) // lama → baru, supaya "last" = percobaan terakhir
    .forEach(s => {
      Object.entries(s.answers).forEach(([qid, a]) => {
        if (!a || !a.submitted) return;
        // dinilai ulang dengan kunci terbaru bila soalnya ada di modul (kunci lama yang salah tidak lagi "menghukum")
        let status = a.status;
        const q = qMap.get(qid);
        if (q) { try { status = gradeAnswer(q, a).status; } catch (e) { /* pakai status lama */ } }
        const st = stat.get(qid) || { wrong: 0, total: 0, last: null };
        st.total++;
        if (status !== "correct") st.wrong++;
        st.last = status;
        stat.set(qid, st);
      });
    });
  STATE.weakStats = stat;
  STATE.weakModuleId = moduleId;
  updateWeakButton();
}

const isWeak = st => Boolean(st && st.wrong > 0 && (st.last !== "correct" || st.wrong >= WEAK_MIN_WRONG));

function weakQuestions() {
  if (STATE.weakModuleId !== STATE.selectedModuleId) return [];
  return filteredQuestions()
    .filter(q => isWeak(STATE.weakStats.get(q.id)))
    .sort((a, b) => STATE.weakStats.get(b.id).wrong - STATE.weakStats.get(a.id).wrong);
}

function updateWeakButton() {
  const btn = $("weakBtn");
  if (!btn) return;
  const anyInModule = STATE.weakModuleId === STATE.selectedModuleId && [...(STATE.weakStats?.values() || [])].some(isWeak);
  btn.classList.toggle("hidden", !anyInModule);
  $("weakHint")?.classList.toggle("hidden", !anyInModule);
  if (!anyInModule) return;
  const n = weakQuestions().length;
  $("weakCount").textContent = n;
  btn.disabled = n === 0;
  btn.classList.toggle("opacity-50", n === 0);
  if ($("weakHint"))
    $("weakHint").textContent = isCloudUser()
      ? "Dari riwayatmu di modul ini (semua perangkat) · mengikuti filter sumber & topik"
      : "Dari riwayat di perangkat ini · login Google agar riwayat dari semua perangkat ikut dihitung";
}

/** Semua sesi milik pengguna: perangkat ini + cloud (cloud dibaca sekali per kunjungan, lihat getCloudSessions) */
async function getAllSessions() {
  let sessions = Object.values(getLocalSessions());
  if (isCloudUser()) {
    try {
      const cloudSessions = await getCloudSessions();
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
  return pruneOldHistory(sessions);
}

async function renderSavedSessionsList() {
  const wrap = $("resumeSessionsWrap");
  if (!wrap) return;
  const sessions = await getAllSessions();
  refreshWeakBank(sessions); // bank soal salah memakai riwayat yang sama (tanpa pembacaan tambahan)
  if (!feat("resumeSessions")) {
    wrap.classList.add("hidden");
    return;
  }

  sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  // Semua sesi ditampilkan; yang lebih lama disembunyikan di balik tombol "Lihat lainnya"
  const activeSess = sessions.filter(x => !x.finished);
  const historySess = sessions.filter(x => x.finished);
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
                class="resumeBtn flex-1 min-w-0 text-left px-3.5 py-2.5 rounded-xl border transition ${tone}">
          <div class="flex items-center justify-between text-xs font-bold ${txt}">
            <span class="truncate min-w-0">${escapeHTML(s.moduleTitle)}</span>
            <span class="ml-2 shrink-0">${done ? (typeof s.scorePct === "number" ? s.scorePct + "%" : "Selesai") : (s.answeredCount || 0) + "/" + (s.totalCount || 0)}</span>
          </div>
          <p class="text-[10px] ${sub} mt-0.5">Mode ${escapeHTML(modeLabel(s.mode))} • ${done ? `Selesai ${fmt(s.finishedAt)} • ${s.answeredCount || 0}/${s.totalCount || 0} dijawab • Klik untuk lihat hasil` : `${fmt(s.updatedAt) ? `Terakhir ${fmt(s.updatedAt)} • ` : ""}Klik untuk lanjutkan`}</p>
        </button>
        <button type="button" data-del-sess="${escapeHTML(s.sessionId)}" title="Hapus"
                class="delSessBtn w-9 h-11 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-rose-100 hover:text-rose-600 text-slate-500 flex items-center justify-center transition shrink-0">
          <i class="fa-solid fa-trash-can text-xs"></i>
        </button>
      </div>`;
  };
  const head = (icon, t) => `<p class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 pt-1"><i class="fa-solid ${icon} mr-1"></i> ${t}</p>`;

  // Kelompok: tampilkan SESSION_PREVIEW teratas, sisanya bisa dibuka/tutup
  const group = (kind, list) => {
    const open = sessionListOpen[kind];
    const shown = open ? list : list.slice(0, SESSION_PREVIEW);
    const more = list.length - SESSION_PREVIEW;
    const toggle =
      more > 0
        ? `<button type="button" data-sess-more="${kind}"
                   class="w-full py-1.5 rounded-lg text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/30 transition flex items-center justify-center gap-1.5">
             ${open ? `<i class="fa-solid fa-chevron-up"></i> Sembunyikan` : `<i class="fa-solid fa-chevron-down"></i> Lihat ${more} lainnya`}
           </button>`
        : "";
    return shown.map(row).join("") + toggle;
  };

  wrap.classList.remove("hidden");
  wrap.innerHTML =
    (activeSess.length ? head("fa-clock-rotate-left", `${escapeHTML(t("resumeTitle"))} (${activeSess.length})`) + group("active", activeSess) : "") +
    (historySess.length ? head("fa-list-check", `${escapeHTML(t("historyTitle"))} (${historySess.length})`) + group("history", historySess) : "");

  wrap.querySelectorAll("[data-sess-more]").forEach(btn =>
    btn.addEventListener("click", () => {
      const k = btn.dataset.sessMore;
      sessionListOpen[k] = !sessionListOpen[k];
      renderSavedSessionsList();
    })
  );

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
      cloudSync.pending.delete(sid);
      if (isCloudUser()) {
        cloudList.map?.delete(sid);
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
    await syncLatestQuestions({ quiet: true }); // pastikan soal paling baru, walau modul sudah terpilih
    const qMap = new Map(STATE.allQuestions.map(q => [q.id, q]));
    const orderedQs = (sess.questionIds || []).map(id => qMap.get(id)).filter(Boolean);
    if (orderedQs.length === 0) {
      showToast("Soal pada sesi ini sudah tidak ditemukan di database.", "warn");
      return;
    }

    STATE.activeSessionId = sess.sessionId;
    if (cloudSync.lastAnswered[sess.sessionId] === undefined) cloudSync.lastAnswered[sess.sessionId] = sess.answeredCount || 0;
    STATE.mode = STATE.cms.session.modes.some(m => m.id === sess.mode) ? sess.mode : STATE.cms.session.defaultMode;
    STATE.gamification = sess.gamification !== false;
    STATE.order = sess.order || "seq";
    STATE.quizQuestions = orderedQs;
    STATE.updatedQIds = new Set();
    STATE.idx = Math.min(sess.idx || 0, orderedQs.length - 1);
    const rg = regradeAnswers(orderedQs, sess.answers || {});
    STATE.answers = rg.answers;
    STATE.bookmarks = new Set(sess.bookmarks || []);
    STATE.energy = typeof sess.energy === "number" ? sess.energy : G().maxEnergy;
    STATE.streak = sess.streak || 0;
    STATE.maxStreak = sess.maxStreak || 0;
    STATE.timerSec = typeof sess.timerSec === "number" ? sess.timerSec : orderedQs.length * STATE.cms.session.secondsPerQuestion;

    STATE.sessionMeta = sess.finished
      ? { finished: true, finishedAt: sess.finishedAt, scorePct: sess.scorePct, correct: sess.correct, wrong: sess.wrong, skip: sess.skip, gameOver: !!sess.gameOver }
      : null;
    STATE.gameOver = !!sess.gameOver;

    syncSettingButtons();
    if (opts.showResult && sess.finished) {
      STATE.activeSessionId = null; // hanya melihat hasil
      STATE.viewSessionId = sess.sessionId;
      await finishQuiz({ replay: true, saveRegrade: rg.changedIds.length > 0 });
      if (rg.changedIds.length) regradeToast(rg.changedIds.length);
      return;
    }
    STATE.viewSessionId = null;
    launchQuizUI(); // ikut menyimpan jawaban yang sudah dinilai ulang
    showToast("Sesi latihan dilanjutkan!", "success");
    if (rg.changedIds.length) regradeToast(rg.changedIds.length);
  } catch (err) {
    showToast("Gagal melanjutkan sesi: " + err.message, "error");
  }
}

/* ---------- Penilaian ulang jawaban lama ----------
   Jawaban yang sudah disubmit SELALU dinilai ulang dengan kunci & aturan penilaian terbaru:
   saat melanjutkan sesi, saat membuka hasil/riwayat, saat admin memperbaiki soal (realtime),
   dan saat menyusun bank soal salah. Hanya hitungan di perangkat (tanpa pembacaan Firestore). */
function gradeAnswer(q, a) {
  return isPrakQ(q) ? evaluatePraktikum(q, a.inputs || []) : evaluateCBT(q, a.selected || []);
}

function regradeAnswers(questions, answers) {
  const out = { ...(answers || {}) };
  const changedIds = [];
  questions.forEach(q => {
    const a = out[q.id];
    if (!q || !a || !a.submitted) return;
    try {
      const r = gradeAnswer(q, a);
      const differs = r.status !== a.status || Math.abs((r.score || 0) - (a.score || 0)) > 1e-9;
      out[q.id] = { ...a, status: r.status, score: r.score, slotResults: r.slotResults || null };
      if (differs) changedIds.push(q.id);
    } catch (e) { /* biarkan penilaian lama */ }
  });
  return { answers: out, changedIds };
}

// Simpan hasil penilaian ulang ke riwayat sesi yang SUDAH selesai (perangkat + cloud; 1 penulisan bila berubah)
async function saveHistoryPatch(sessionId, patch) {
  if (!sessionId) return;
  const local = getLocalSessions();
  const base = local[sessionId] || cloudList.map?.get(sessionId);
  if (!base) return;
  const merged = JSON.parse(JSON.stringify({ ...base, ...patch })); // updatedAt tidak diubah → urutan riwayat tetap
  local[sessionId] = merged;
  saveLocalSessions(local);
  if (isCloudUser()) {
    try {
      await window.IrisDB.saveUserSession(STATE.user.uid, sessionId, merged);
      cacheCloudSession(merged);
    } catch (err) {
      console.warn("Riwayat tidak tersinkron:", err.message);
    }
  }
}

const regradeToast = n => showToast(`🔄 ${n} jawabanmu dinilai ulang karena kunci/soal diperbarui admin.`, "info");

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

function startNewSession(questions, { keepOrder = false } = {}) {
  STATE.activeSessionId = `sess_${STATE.selectedModuleId}_${Date.now()}`;
  STATE.sessionMeta = null;
  STATE.viewSessionId = null;
  STATE.updatedQIds = new Set();
  STATE.quizQuestions = keepOrder ? [...questions] : STATE.order === "shuffle" ? shuffleArray(questions) : sortByTopicOrder(questions);
  STATE.idx = 0;
  STATE.answers = {};
  STATE.bookmarks = new Set();
  STATE.energy = G().maxEnergy;
  STATE.gameOver = false;
  STATE.streak = 0;
  STATE.maxStreak = 0;
  STATE.timerSec = STATE.quizQuestions.length * STATE.cms.session.secondsPerQuestion;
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
        persistCurrentSession({ cloud: "local" }); // pewaktu: cukup di perangkat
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

/* ---------- Bahasa soal (ID / EN) ---------- */
function refreshLangUI() {
  const btn = $("langToggle");
  if (!btn) return;
  const anyEn = STATE.quizQuestions.some(hasEnglish);
  btn.classList.toggle("hidden", !anyEn);
  btn.querySelectorAll("[data-lang]").forEach(b => {
    const on = b.dataset.lang === STATE.lang;
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.classList.toggle("bg-brand-600", on);
    b.classList.toggle("text-white", on);
  });
}

function setLang(lang) {
  STATE.lang = lang === "en" ? "en" : "id";
  saveLang(STATE.lang);
  refreshLangUI();
  if ($("resultReviewList")?.children.length) renderReviewList();
  if (STATE.quizQuestions.length) renderQuestion();
}

function renderQuestion() {
  const q = currentQ();
  if (!q) return;

  const ans = STATE.answers[q.id] || {};
  const submitted = Boolean(ans.submitted);
  const prak = isPrakQ(q);

  $("qNumberBadge").textContent = STATE.idx + 1;
  refreshLangUI();
  $("qTopicLabel").textContent = `${STATE.selectedModule?.title || "Modul"} • ${topicName(q)}`;
  const srcEl = $("qSourceLabel");
  if (srcEl) {
    const sk = sourceKey(q);
    srcEl.classList.toggle("hidden", sk === NO_SOURCE);
    srcEl.querySelector("span").textContent = sk === NO_SOURCE ? "" : `Sumber: ${sourceLabel(sk)}`;
    srcEl.title = sk === NO_SOURCE ? "" : String(q.source || "");
  }
  $("qUpdatedLabel")?.classList.toggle("hidden", !STATE.updatedQIds.has(q.id));
  refreshBookmarkUI();

  // Hint (disembunyikan di mode ujian)
  $("hintPanel").classList.add("hidden");
  const hintText = String(q.hint || "").trim();
  $("hintBtn").classList.toggle("hidden", !hintText || STATE.mode === "exam" || !feat("hints"));
  $("hintCostBadge").textContent = isGamifOn() && G().hintCost > 0 ? ` (−${G().hintCost})` : "";
  $("hintText").textContent = hintText;

  renderEngine();

  $("prevBtn").disabled = STATE.idx === 0;
  $("nextBtn").disabled = STATE.idx === STATE.quizQuestions.length - 1;
  $("submitBtn").disabled = submitted;
  $("submitBtn").innerHTML = submitted
    ? `<i class="fa-solid fa-check"></i> ${escapeHTML(t("answeredBtn"))}`
    : `<i class="fa-solid fa-paper-plane"></i> ${escapeHTML(t("submitBtn"))}`;

  const explainBox = $("instantExplain");
  if (submitted && STATE.mode === "instant") {
    explainBox.classList.remove("hidden");
    explainBox.innerHTML = buildExplanationHTML(q, ans, prak);
    bindImageFallbacks(explainBox);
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
      if (G().streakBonus > 0 && STATE.streak % G().streakSize === 0) {
        STATE.energy = Math.min(G().maxEnergy, STATE.energy + G().streakBonus);
        triggerEnergyPop();
      }
    } else {
      STATE.streak = 0;
      STATE.energy = Math.max(0, STATE.energy - (evalResult.status === "partial" ? G().partialPenalty : G().wrongPenalty));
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
      ${replyBlockHTML(q)}
    </div>`;
}

// Balasan admin atas laporan pengguna ini untuk soal tersebut (bila ada)
function replyBlockHTML(q) {
  const it = INBOX.byQ.get(q?.id);
  if (!it) return "";
  const st = REPLY_STATUS[it.status] || REPLY_STATUS.invalid;
  return `<div class="rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 p-3.5">
      <p class="font-display font-bold text-xs uppercase tracking-wider text-sky-800 dark:text-sky-300 flex items-center gap-1.5 mb-1.5">
        <i class="fa-solid fa-comment-dots text-sky-500"></i> Balasan admin untuk laporanmu
        <span class="normal-case tracking-normal px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}">${st.label}</span>
      </p>
      <p class="text-xs sm:text-sm text-sky-950 dark:text-sky-100 leading-relaxed whitespace-pre-line">${escapeHTML(it.message || "")}</p>
    </div>`;
}

function updateStatsAndPalette() {
  const total = STATE.quizQuestions.length;
  const answeredCount = Object.values(STATE.answers).filter(a => a && a.submitted).length;
  const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  const exam = STATE.mode === "exam";
  const hideColors = STATE.hidePaletteColors && !exam; // mode ujian memang sudah tanpa warna benar/salah
  refreshPaletteToggleUI();

  $("progText").textContent = `${answeredCount}/${total}`;
  $("progBar").style.width = `${pct}%`;
  $("answeredBadge").textContent = `${answeredCount}/${total}`;

  $("energyText").textContent = STATE.energy;
  const ePct = Math.max(0, Math.min(100, (STATE.energy / G().maxEnergy) * 100));
  $("energyBar").style.width = `${ePct}%`;
  $("energyBar").className = `energy-bar h-full ${ePct > 50 ? "bg-emerald-500" : ePct > 25 ? "bg-amber-500" : "bg-rose-500"}`;

  const legend = $("paletteLegend");
  if (legend) {
    legend.innerHTML = hideColors
      ? `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-slate-400 dark:bg-slate-500"></span> Sudah dijawab</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded border-2 border-amber-400"></span> Bookmark</div>`
      : exam
      ? `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-brand-500"></span> Sudah dijawab</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded border-2 border-amber-400"></span> Bookmark</div>`
      : `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-emerald-500"></span> Benar</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-amber-500"></span> Sebagian</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded bg-rose-500"></span> Salah</div>
         <div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded border-2 border-amber-400"></span> Bookmark</div>`;
    if (STATE.updatedQIds.size)
      legend.insertAdjacentHTML("beforeend", `<div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-sky-500"></span> Diperbarui admin</div>`);
  }

  const palette = $("navPalette");
  palette.innerHTML = STATE.quizQuestions
    .map((q, i) => {
      const a = STATE.answers[q.id];
      let bg = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300";
      if (a?.submitted) {
        if (hideColors) bg = "bg-slate-400 dark:bg-slate-600 text-white"; // warna disembunyikan pengguna (privasi)
        else if (exam) bg = "bg-brand-500 text-white"; // mode ujian: jangan bocorkan benar/salah
        else if (a.status === "correct") bg = "bg-emerald-500 text-white";
        else if (a.status === "partial") bg = "bg-amber-500 text-white";
        else bg = "bg-rose-500 text-white";
      }
      const ring = i === STATE.idx ? "ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-slate-900" : "";
      const bm = STATE.bookmarks.has(q.id) ? "border-2 border-amber-400" : "";
      const upd = STATE.updatedQIds.has(q.id) ? `<span class="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-sky-500 ring-2 ring-white dark:ring-slate-900" title="Baru diperbarui admin"></span>` : "";
      return `<button type="button" data-nav-idx="${i}" class="nav-pill relative h-8 rounded-lg font-display font-bold text-xs flex items-center justify-center ${bg} ${ring} ${bm}">${i + 1}${upd}</button>`;
    })
    .join("");

  palette.querySelectorAll(".nav-pill").forEach(btn =>
    btn.addEventListener("click", () => {
      STATE.idx = Number(btn.dataset.navIdx);
      renderQuestion();
    })
  );
}

/* ---------- Tombol mata: tampilkan / sembunyikan warna benar-salah di Navigasi Soal ---------- */
function refreshPaletteToggleUI() {
  const btn = $("paletteColorToggle");
  if (!btn) return;
  const exam = STATE.mode === "exam";
  btn.classList.toggle("hidden", exam); // di mode ujian warna memang tidak ditampilkan
  const hidden = STATE.hidePaletteColors;
  btn.setAttribute("aria-pressed", hidden ? "true" : "false");
  btn.dataset.tt = hidden ? "Tampilkan warna benar/salah (H)" : "Sembunyikan warna benar/salah (H)";
  if ($("paletteColorIcon")) $("paletteColorIcon").className = hidden ? "fa-solid fa-eye-slash text-xs" : "fa-solid fa-eye text-xs";
}

function togglePaletteColors() {
  STATE.hidePaletteColors = !STATE.hidePaletteColors;
  try { localStorage.setItem("cbt_iris_hide_palette_colors", STATE.hidePaletteColors ? "1" : "0"); } catch {}
  updateStatsAndPalette();
  showToast(STATE.hidePaletteColors ? "Warna benar/salah disembunyikan." : "Warna benar/salah ditampilkan.", "info");
}

function initQuizControls() {
  $("paletteColorToggle")?.addEventListener("click", togglePaletteColors);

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

  $("langToggle")?.addEventListener("click", e => {
    const b = e.target.closest("[data-lang]");
    if (b) setLang(b.dataset.lang);
  });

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
        STATE.energy = Math.max(0, STATE.energy - G().hintCost);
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
    await persistCurrentSession({ cloud: "now" });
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
      else if (!$("inboxModal").classList.contains("hidden")) closeModal("inboxModal");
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
    } else if (key === "H" && STATE.mode !== "exam") {
      togglePaletteColors();
    }
  });
}

/* =========================================================
   HASIL, ANALITIK, EKSPOR & PDF
   ========================================================= */
/* ---------- Sortir pembahasan (Semua / Benar / Salah / Kosong / Bookmark) ---------- */
const REVIEW_FILTERS = [
  { id: "all", label: "Semua", icon: "fa-list", on: "bg-brand-600 text-white border-brand-600" },
  { id: "correct", label: "Benar", icon: "fa-circle-check", on: "bg-emerald-600 text-white border-emerald-600" },
  { id: "wrong", label: "Salah / Sebagian", icon: "fa-circle-xmark", on: "bg-rose-600 text-white border-rose-600" },
  { id: "skip", label: "Kosong", icon: "fa-circle-minus", on: "bg-slate-600 text-white border-slate-600" },
  { id: "bookmark", label: "Bookmark", icon: "fa-flag", on: "bg-amber-500 text-white border-amber-500" }
];

function reviewCategory(q) {
  const a = STATE.answers[q.id];
  if (!a || !a.submitted) return "skip";
  return a.status === "correct" ? "correct" : "wrong";
}
function matchesReviewFilter(q, f) {
  if (f === "all") return true;
  if (f === "bookmark") return STATE.bookmarks.has(q.id);
  return reviewCategory(q) === f;
}

function renderReviewFilterBtns() {
  const box = $("reviewFilterBtns");
  if (!box) return;
  const count = f => STATE.quizQuestions.filter(q => matchesReviewFilter(q, f)).length;
  box.innerHTML = REVIEW_FILTERS.filter(f => f.id !== "bookmark" || STATE.bookmarks.size > 0)
    .map(f => {
      const active = STATE.reviewFilter === f.id;
      const cls = active ? f.on : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700";
      return `<button type="button" data-review-filter="${f.id}" aria-pressed="${active}" class="px-3 py-1.5 rounded-lg border text-xs font-semibold transition flex items-center gap-1.5 ${cls}">
        <i class="fa-solid ${f.icon}"></i> ${f.label} <span class="opacity-80">(${count(f.id)})</span></button>`;
    })
    .join("");
}

// Pilihan jawaban di pembahasan: kunci hijau, jawaban salah merah
function reviewOptionsHTML(q, a) {
  const opts = getOptions(q);
  const letters = Object.keys(opts);
  if (!letters.length) return "";
  const keys = getAnswerKeys(q);
  const picked = Array.isArray(a.selected) ? a.selected : a.selected ? [a.selected] : [];
  return `<div class="space-y-1.5">${letters
    .map(L => {
      const isK = keys.includes(L), isP = picked.includes(L);
      let card = "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900";
      let badge = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200";
      let tag = "";
      if (isK && isP) {
        card = "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40";
        badge = "bg-emerald-500 text-white";
        tag = `<span class="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0"><i class="fa-solid fa-circle-check"></i> Jawabanmu · Kunci</span>`;
      } else if (isK) {
        card = "border-emerald-500 border-dashed bg-emerald-50/50 dark:bg-emerald-950/20";
        badge = "bg-emerald-600 text-white";
        tag = `<span class="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">Kunci</span>`;
      } else if (isP) {
        card = "border-rose-500 bg-rose-50 dark:bg-rose-950/40";
        badge = "bg-rose-500 text-white";
        tag = `<span class="text-[10px] font-bold text-rose-600 dark:text-rose-300 shrink-0"><i class="fa-solid fa-circle-xmark"></i> Jawabanmu</span>`;
      }
      return `<div class="rounded-lg border-2 px-3 py-2 flex items-center gap-2.5 ${card}">
        <span class="w-6 h-6 rounded-md text-[11px] font-display font-bold flex items-center justify-center shrink-0 ${badge}">${L}</span>
        <span class="flex-1 text-xs sm:text-sm text-slate-800 dark:text-slate-100">${escapeHTML(opts[L])}</span>${tag}</div>`;
    })
    .join("")}</div>`;
}

function renderReviewList() {
  renderReviewFilterBtns();
  const f = STATE.reviewFilter;
  const html = STATE.quizQuestions
    .map((q0, idx) => {
      if (!matchesReviewFilter(q0, f)) return "";
      const q = LQ(q0);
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
            <span class="text-xs font-display font-bold text-brand-600 dark:text-brand-400">Soal #${idx + 1} • ${escapeHTML(topicName(q))}${sourceKey(q) !== NO_SOURCE ? `<span class="font-sans font-normal text-slate-500 dark:text-slate-400"> • ${escapeHTML(sourceLabel(sourceKey(q)))}</span>` : ""}</span>
            ${statusBadge}
          </div>
          <p class="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 whitespace-pre-line">${escapeHTML(getQuestionText(q))}</p>
          ${
            img
              ? `<div class="q-image-frame"><img data-q-img src="${escapeHTML(img)}" data-zoom-src="${escapeHTML(img)}" alt="Gambar soal" class="max-h-44 rounded-lg border border-slate-200 dark:border-slate-700 object-contain cursor-zoom-in" /></div>`
              : ""
          }
          ${isPrakQ(q) ? "" : reviewOptionsHTML(q, a)}
          <div class="pt-1 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">${buildExplanationHTML(q, a, isPrakQ(q))}</div>
        </div>`;
    })
    .join("");
  $("resultReviewList").innerHTML =
    html ||
    `<div class="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
       <i class="fa-solid fa-inbox text-2xl mb-2 block"></i>Tidak ada soal pada kategori ini.</div>`;
  bindImageFallbacks($("resultReviewList"), { report: false });
}

async function finishQuiz(opts = {}) {
  // opts.replay     : hanya menampilkan hasil sesi yang sudah selesai
  // opts.silent     : tampilkan ulang tanpa pindah/menggulir halaman (pembaruan realtime)
  // opts.saveRegrade: simpan skor hasil penilaian ulang ke riwayat sesi yang sedang dilihat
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
  const tier = tierFor(STATE.cms, finalPct);
  badge.className = `mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow ${TONE_CLASS[tier.tone] || TONE_CLASS.slate}`;
  badge.textContent = tier.label;

  $("gameOverBanner")?.classList.toggle("hidden", !STATE.gameOver);
  if ($("resultKicker")) $("resultKicker").textContent = STATE.gameOver ? t("gameOverKicker") : t("resultKicker");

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

  if (!opts.silent) STATE.reviewFilter = "all"; // tiap hasil baru dibuka dari "Semua"
  renderReviewList();

  if (opts.replay && opts.saveRegrade && STATE.viewSessionId) {
    if (STATE.sessionMeta) Object.assign(STATE.sessionMeta, { scorePct: finalPct, correct, wrong, skip });
    saveHistoryPatch(STATE.viewSessionId, { answers: STATE.answers, scorePct: finalPct, correct, wrong, skip });
  }

  // Sesi selesai → TIDAK dihapus: ditandai selesai dan tetap tersimpan sebagai riwayat pengerjaan
  if (!opts.replay && STATE.activeSessionId) {
    STATE.sessionMeta = { finished: true, finishedAt: Date.now(), scorePct: finalPct, correct, wrong, skip, gameOver: !!STATE.gameOver };
    await persistCurrentSession({ cloud: "now" });
    sendSessionStats(); // statistik per soal untuk admin (1 penulisan, tidak ditunggu)
    STATE.viewSessionId = STATE.activeSessionId; // supaya penilaian ulang realtime bisa memperbarui riwayatnya
    STATE.activeSessionId = null;
  }

  if (!opts.silent) switchPage("pageResult");
}

/* ---------- Statistik per soal untuk admin ----------
   Dikirim sekali saat sesi selesai: soal yang dijawab + benar/sebagian/salah + opsi yang dipilih.
   Data ini anonim (tanpa nama/email) dan membantu admin menemukan kunci yang mencurigakan. */
function sendSessionStats() {
  const entries = STATE.quizQuestions
    .map(q => {
      const a = STATE.answers[q.id];
      if (!a || !a.submitted) return null;
      return { id: q.id, status: a.status, selected: isPrakQ(q) ? [] : Array.isArray(a.selected) ? a.selected : [] };
    })
    .filter(Boolean);
  if (!entries.length || !STATE.selectedModuleId) return;
  const moduleId = STATE.selectedModuleId;
  isReachable()
    .then(ok => { if (!ok) throw new Error("offline"); return window.IrisDB.recordSessionStats(moduleId, entries); })
    .catch(err => {
      console.warn("Statistik tidak terkirim, diantrekan:", err.message);
      enqueue({ type: "stats", moduleId, entries }); // dikirim otomatis saat server terjangkau (lihat startOfflineSync)
    });
}

function answerKeyText(q) {
  return isPrakQ(q)
    ? getPraktikumSlots(q)
        .map(s => `${s.label}: ${s.acceptedAnswers.join(" / ")}`)
        .join(" | ")
    : getAnswerKeys(q).join(", ") || "-";
}

function initResultControls() {
  $("reviewFilterBtns")?.addEventListener("click", e => {
    const b = e.target.closest("[data-review-filter]");
    if (!b) return;
    STATE.reviewFilter = b.dataset.reviewFilter;
    renderReviewList();
  });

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
        (q0, i) => {
          const q = LQ(q0);
          const imgs = getExplanationImages(q).map(im => `\n   Gambar: ${im.url}${im.caption ? ` (${im.caption})` : ""}`).join("");
          return `${i + 1}. [${topicName(q)}] ${getQuestionText(q)}\n   Kunci: ${answerKeyText(q)}\n   Pembahasan: ${q.explanation || "-"}${imgs}`;
        }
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
  const qs = (STATE.quizQuestions || []).map(LQ);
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

    // Sumber soal + deteksi soal berulang: teks soal yang sama persis (abaikan huruf besar/kecil,
    // spasi & tanda baca) dicari di SELURUH soal modul, lalu dicatat sumber lain tempat soal itu muncul.
    const normText = q => getQuestionText(q).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const repeatMap = new Map(); // teks → Set kunci sumber
    STATE.allQuestions.forEach(q => {
      if (q.archived) return;
      const k = normText(q);
      if (k.length < 15) return; // teks terlalu pendek (mis. soal bergambar) tidak dibandingkan
      if (!repeatMap.has(k)) repeatMap.set(k, new Set());
      repeatMap.get(k).add(sourceKey(q));
    });
    const srcLine = i => {
      const q0 = STATE.quizQuestions[i]; // pakai teks asli (bukan terjemahan) untuk pencocokan
      const sk = sourceKey(q0);
      const others = [...(repeatMap.get(normText(q0)) || [])].filter(s => s !== sk && s !== NO_SOURCE).map(sourceLabel);
      const main = sk === NO_SOURCE ? "" : `<span class="src">Sumber: ${e(sourceLabel(sk))}</span>`;
      const rep = others.length ? `<span class="rep">&#8635; Juga muncul di: ${e(others.join("; "))}</span>` : "";
      return main || rep ? `<div class="srcl">${main}${rep}</div>` : "";
    };
    const repeatCount = qs.filter((q, i) => srcLine(i).includes('class="rep"')).length;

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
      return `<section class="q" id="s${i + 1}"><div class="qh"><b>Soal ${i + 1}</b> · ${e(topicName(q))}
        <a class="go" href="#p${i + 1}">Lihat pembahasan &rarr;</a></div>${srcLine(i)}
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
      const eImgs = getExplanationImages(q);
      const eImgHtml = eImgs.length
        ? `<div class="eimgs">${eImgs.map(im => `<figure><img src="${e(optimizeImageUrl(im.url, 900))}" alt="">${im.caption ? `<figcaption>${e(im.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`
        : "";
      const extra = [(q.explanation || eImgs.length) && `<div class="box"><b>Pembahasan</b><br>${nl(q.explanation || "")}${eImgHtml}</div>`,
        q.mnemonic && `<div class="box"><b>Mnemonic</b><br>${nl(q.mnemonic)}</div>`,
        getNote(q) && `<div class="box"><b>Catatan</b><br>${nl(getNote(q))}</div>`].filter(Boolean).join("");
      return `<section class="q pg" id="p${i + 1}"><div class="qh"><b>Pembahasan soal ${i + 1}</b> · ${e(topicName(q))} <span class="st ${cls}">${st}</span></div>${srcLine(i)}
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
      .srcl{font-size:10.5px;color:#555;margin:0 0 4px}.src{margin-right:10px}.rep{color:#b45309;font-weight:700}
      .toc{border:1px solid #ccc;border-radius:6px;padding:8px 10px;margin:0 0 12px}.tr{display:flex;gap:10px;padding:3px 0;border-bottom:1px dotted #ddd}.tn{flex:0 0 38%;font-weight:600}
      .tr a{display:inline-block;min-width:22px;text-align:center;margin:1px;padding:0 4px;border:1px solid #0f766e;border-radius:4px;color:#0f766e;text-decoration:none;font-size:11px}
      .qt{margin:2px 0 5px;font-weight:600}.q img{max-height:170px;max-width:100%;display:block;margin:4px 0;border:1px solid #ddd}
      .opt{padding:2px 6px;margin:1px 0;border-radius:4px}.key{background:#d1fae5}.pick{background:#ffe4e6}
      .box{background:#f1f5f9;border-radius:5px;padding:5px 8px;margin-top:5px}
      .eimgs{display:flex;flex-wrap:wrap;gap:6px;margin-top:5px}.eimgs figure{margin:0;flex:1 1 45%;break-inside:avoid}
      .eimgs img{max-height:190px;max-width:100%;display:block;border:1px solid #ddd;background:#fff}.eimgs figcaption{font-size:10px;color:#555;text-align:center}
      table{width:100%;border-collapse:collapse}td{padding:2px 4px;border-bottom:1px solid #eee;vertical-align:top}.lbl{width:20%;font-weight:700}.line{border-bottom:1px solid #777;height:20px}
    </style></head><body>
      <div class="hd"><img src="${e(logo)}" alt=""><div><h1>${e(title)}</h1><p>${qs.length} soal · ${new Date().toLocaleString("id-ID")} · tekan "Lihat pembahasan" di tiap soal${repeatCount ? ` · <b style="color:#b45309">&#8635; ${repeatCount} soal muncul di lebih dari 1 sumber</b>` : ""}</p></div></div>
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
  reportFiles = [];
  renderReportAttachments();
  $("reportWantsReply").checked = false;
  refreshReportReplyUI();
  if (STATE.user?.displayName && !$("reportName").value) $("reportName").value = STATE.user.displayName;
  if (preset) {
    // kategori dari CMS bisa berbeda tulisan: cocokkan lewat kata pertama (mis. "Gambar")
    const word = String(preset).toLowerCase().split(/\s+/)[0];
    const hit = [...$("reportType").options].find(o => o.value.toLowerCase().includes(word));
    if (hit) $("reportType").value = hit.value;
  }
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
    const wantsReply = $("reportWantsReply").checked;
    if (wantsReply && !isCloudUser()) {
      refreshReportReplyUI();
      showToast("Login Google dulu supaya admin bisa membalas, atau hapus centang balasan.", "warn");
      return;
    }

    const btn = $("submitReportBtn");
    const orig = btn.innerHTML;
    btn.disabled = true;
    try {
      // Lampiran diunggah saat dikirim (bukan saat dipilih), supaya laporan yang batal tidak memakan kuota
      const attachments = [];
      for (let i = 0; i < reportFiles.length; i++) {
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengunggah gambar ${i + 1}/${reportFiles.length}…`;
        attachments.push(await window.IrisDB.uploadPreparatImage(reportFiles[i].blob, `laporan_${Date.now()}_${i}.jpg`, "laporan"));
      }
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengirim…`;
      await window.IrisDB.submitQuestionReport({
        moduleId: STATE.selectedModuleId,
        moduleTitle: STATE.selectedModule?.title || "Modul",
        questionId: q.id,
        questionPreview: getQuestionText(q).slice(0, 140),
        category: $("reportType").value,
        reporterName: $("reportName").value.trim() || STATE.user?.displayName || "Anonim",
        reporterEmail: STATE.user?.email || "",
        description: desc.slice(0, 1500),
        ...(attachments.length ? { attachments } : {}),
        ...(wantsReply ? { wantsReply: true, reporterUid: STATE.user.uid } : {})
      });
      closeModal("reportModal");
      reportFiles = [];
      showToast(
        wantsReply
          ? "Laporan terkirim. Balasan admin akan dikirim ke Gmail-mu dan muncul di ikon 🔔. Terima kasih!"
          : "Laporan terkirim ke Admin. Terima kasih!",
        "success"
      );
    } catch (err) {
      showToast("Gagal mengirim laporan: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  });

  // ----- lampiran gambar -----
  $("reportAttachInput")?.addEventListener("change", async e => {
    const files = [...(e.target.files || [])].filter(f => /^image\//.test(f.type));
    e.target.value = "";
    for (const f of files) {
      if (reportFiles.length >= REPORT_MAX_FILES) {
        showToast(`Maksimal ${REPORT_MAX_FILES} gambar per laporan.`, "warn");
        break;
      }
      try {
        const blob = await compressImage(f);
        reportFiles.push({ blob, preview: URL.createObjectURL(blob) });
      } catch {
        showToast(`"${f.name}" tidak bisa dibaca sebagai gambar.`, "error");
      }
    }
    renderReportAttachments();
  });
  $("reportAttachList")?.addEventListener("click", e => {
    const b = e.target.closest("[data-attach-del]");
    if (!b) return;
    const [rm] = reportFiles.splice(Number(b.dataset.attachDel), 1);
    if (rm) URL.revokeObjectURL(rm.preview);
    renderReportAttachments();
  });

  // ----- minta balasan → wajib login -----
  $("reportWantsReply")?.addEventListener("change", refreshReportReplyUI);
  $("reportLoginBtn")?.addEventListener("click", async () => {
    try {
      const { auth, sdk } = window.IrisFirebase;
      await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
      showToast("Berhasil login. Sekarang laporanmu bisa dibalas admin.", "success");
    } catch (err) {
      showToast("Login dibatalkan atau gagal: " + (err.message || ""), "error");
    }
  });

  // ----- kotak masuk -----
  $("inboxBtn")?.addEventListener("click", openInbox);
  $("closeInboxBtn")?.addEventListener("click", () => closeModal("inboxModal"));
}

/* ---------- Lampiran laporan: dikecilkan di browser sebelum diunggah ---------- */
const REPORT_MAX_FILES = 2;
let reportFiles = []; // [{ blob, preview }]

async function compressImage(file, maxSide = 1280, quality = 0.8) {
  let src;
  try {
    src = await createImageBitmap(file);
  } catch {
    src = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // PNG transparan → latar putih (JPEG tidak punya transparansi)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error("kompres gagal"))), "image/jpeg", quality));
}

function renderReportAttachments() {
  const list = $("reportAttachList");
  if (!list) return;
  list.innerHTML = reportFiles
    .map((f, i) => `<div class="relative">
        <img src="${f.preview}" alt="" class="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
        <button type="button" data-attach-del="${i}" title="Hapus" class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center"><i class="fa-solid fa-xmark"></i></button>
      </div>`)
    .join("");
  $("reportAttachBtn")?.classList.toggle("hidden", reportFiles.length >= REPORT_MAX_FILES);
}

function refreshReportReplyUI() {
  const want = $("reportWantsReply")?.checked;
  $("reportLoginHint")?.classList.toggle("hidden", !want || isCloudUser());
  $("reportLoginHint")?.classList.toggle("flex", Boolean(want && !isCloudUser()));
}

/* ---------- Kotak masuk balasan laporan (🔔) ----------
   Admin membalas dari panel → tersimpan di inbox/{uid}. Dibaca SEKALI per kunjungan (1 pembacaan).
   Balasan juga muncul di bawah pembahasan soal yang dilaporkan. */
const INBOX = { items: [], byQ: new Map() };
const REPLY_STATUS = {
  fixed: { label: "✅ Sudah diperbaiki", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  correct: { label: "💡 Kunci sudah benar", cls: "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300" },
  invalid: { label: "↩️ Tidak dapat diproses", cls: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200" }
};
const inboxSeenKey = () => `cbt_iris_inbox_seen_${STATE.user?.uid || ""}`;

async function loadInbox() {
  INBOX.items = [];
  INBOX.byQ = new Map();
  if (isCloudUser() && (await isReachable())) {
    try {
      const r = await window.IrisDB.fetchInbox(STATE.user.uid);
      INBOX.items = Object.entries(r).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.repliedAtMs || 0) - (a.repliedAtMs || 0));
      INBOX.items.slice().reverse().forEach(it => { if (it.questionId) INBOX.byQ.set(it.questionId, it); }); // terbaru menang
    } catch (err) {
      console.warn("Kotak masuk tidak termuat:", err.message);
    }
  }
  renderInboxBadge();
  if ($("pageQuiz") && !$("pageQuiz").classList.contains("hidden") && STATE.quizQuestions.length) renderQuestion();
}

function renderInboxBadge() {
  const btn = $("inboxBtn");
  if (!btn) return;
  btn.classList.toggle("hidden", !isCloudUser());
  let seen = 0;
  try { seen = Number(localStorage.getItem(inboxSeenKey()) || 0); } catch {}
  const unread = INBOX.items.filter(it => (it.repliedAtMs || 0) > seen).length;
  $("inboxBadge").textContent = unread;
  $("inboxBadge").classList.toggle("hidden", unread === 0);
  $("inboxBadge").classList.toggle("flex", unread > 0);
}

function openInbox() {
  const fmt = ms => (ms ? new Date(ms).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "");
  $("inboxList").innerHTML = INBOX.items.length
    ? INBOX.items
        .map(it => {
          const st = REPLY_STATUS[it.status] || REPLY_STATUS.invalid;
          return `<div class="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}">${st.label}</span>
              <span class="text-[10px] text-slate-500">${escapeHTML(fmt(it.repliedAtMs))}</span>
            </div>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHTML(it.moduleTitle || "")}${it.category ? " · " + escapeHTML(it.category) : ""}</p>
            <p class="text-xs font-semibold text-slate-700 dark:text-slate-200 line-clamp-2">"${escapeHTML(it.questionPreview || "")}"</p>
            <p class="text-xs sm:text-sm text-slate-800 dark:text-slate-100 whitespace-pre-line leading-relaxed">${escapeHTML(it.message || "")}</p>
          </div>`;
        })
        .join("")
    : `<div class="py-8 text-center text-xs text-slate-500"><i class="fa-regular fa-bell-slash text-2xl mb-2 block"></i>Belum ada balasan. Centang "Saya ingin mendapat balasan" saat melaporkan soal.</div>`;
  openModal("inboxModal");
  const newest = INBOX.items[0]?.repliedAtMs || 0;
  try { if (newest) localStorage.setItem(inboxSeenKey(), String(newest)); } catch {}
  renderInboxBadge();
}

/* =========================================================
   BOOTSTRAP
   ========================================================= */
/* ---------- Pratinjau langsung dari Panel → Tampilan (iframe ?preview=1) ---------- */
function initPreviewBridge() {
  if (!new URLSearchParams(location.search).has("preview")) return;
  document.documentElement.classList.add("is-preview");
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || !e.data || e.data.type !== "iris-cms") return;
    STATE.previewLock = true;
    applyCms(mergeCms(e.data.cms));
    const bar = $("announcementBar");
    const ann = e.data.announcement;
    if (bar && ann) {
      bar.classList.toggle("hidden", !(ann.enabled && ann.text));
      bar.innerHTML = mdLite(ann.text || "");
    }
  });
  window.parent?.postMessage({ type: "iris-preview-ready" }, location.origin);
}

/* =========================================================
   MODE OFFLINE (service worker + antrean kirim) — lihat js/offline.js
   ========================================================= */
async function resyncUnsyncedSessions() {
  if (!isCloudUser()) return;
  const ids = [...getUnsynced()];
  if (!ids.length) return;
  const local = getLocalSessions();
  const uid = STATE.user.uid;
  for (const id of ids) {
    const p = local[id];
    if (!p) { clearUnsynced(id); continue; }
    if (cloudSync.pending.has(id)) continue; // sedang antre di jalur biasa
    try {
      await window.IrisDB.saveUserSession(uid, id, p);
      cloudSync.lastAnswered[id] = p.answeredCount;
      cacheCloudSession(p);
      clearUnsynced(id);
    } catch (e) {
      console.warn("Sesi belum bisa dikirim:", e.message);
      return; // server belum siap; coba lagi di putaran berikutnya
    }
  }
}

function startOfflineSync() {
  registerSW({ onUpdate: () => showToast("Versi baru CBT Iris sudah siap. Muat ulang halaman untuk memakainya.", "info") });
  const ui = initOfflineUI({
    el: $("offlineBar"),
    getModules: () => STATE.modules,
    loadQuestions: loadQuestionsCached,
    variants: u => [u, optimizeImageUrl(u), optimizeImageUrl(u, 900)],
    toast: showToast,
    pendingCount: async () => (await queueSize()) + getUnsynced().size
  });
  const run = async () => {
    if (!(await isReachable())) return;
    await flushQueue({ stats: item => window.IrisDB.recordSessionStats(item.moduleId, item.entries) });
    await resyncUnsyncedSessions();
    ui.refresh();
  };
  startAutoSync(run);
  onReachChange(ok => {
    if (ok && STATE.catalogFromCache) loadModulesFromFirestore(); // sudah tersambung lagi → ambil daftar terbaru
  });
}

function boot() {
  // Terapkan konfigurasi CMS terakhir dari cache perangkat agar tampilan langsung benar (tanpa menunggu Firestore)
  const cached = window.IrisTheme?.readCache();
  if (cached?.cms) STATE.cms = mergeCms(cached.cms);
  initTheme();
  applyCms(STATE.cms);
  initPreviewBridge();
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
  startOfflineSync();
  ensureModules().then(startLiveUpdates);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();

/* ---------- Sinkron soal terbaru secara REALTIME ----------
   Halaman "mendengarkan" dokumen settings/public (katalog modul + CMS). Begitu admin menerbitkan
   perbaikan soal (versi modul naik), semua yang sedang membuka web langsung diberi tahu:
   - soal yang sedang dikerjakan diganti versi terbaru (opsi, kunci, pembahasan)
   - jawaban yang sudah disubmit dinilai ulang dengan kunci terbaru
   - soal yang berubah ditandai di navigasi + label "baru diperbarui admin"
   - riwayat paket yang sudah selesai tidak diubah
   Biaya Firestore: 1 pembacaan saat halaman dibuka + 1 pembacaan per perubahan (+ 1–3 untuk bundel soal),
   jauh lebih hemat daripada cara lama (cek berkala tiap beberapa menit per orang). */
let _syncBusy = false;
let _syncAgain = null;
async function syncLatestQuestions({ force = false, quiet = false, pub = null } = {}) {
  const id = STATE.selectedModuleId;
  if (!id) return false;
  if (_syncBusy) { _syncAgain = { force, quiet }; return false; } // ada perubahan saat sedang sinkron → ulangi setelahnya
  _syncBusy = true;
  try {
    // Pakai data dari listener bila ada (tanpa pembacaan tambahan); selain itu 1 pembacaan.
    if (!pub) pub = liveUpdates.active && STATE.publicSettings?.catalog ? STATE.publicSettings : (await window.IrisDB.getPublicSettings()) || {};
    if (pub.cms && pub.cmsAtMs !== STATE.publicSettings?.cmsAtMs) {
      STATE.publicSettings = { ...STATE.publicSettings, ...pub };
      applyPublicSettings();
    }
    const fresh = Array.isArray(pub.catalog) ? pub.catalog.find(m => m.id === id) : await window.IrisDB.fetchModule(id);
    if (!fresh) return false;
    const cur = STATE.selectedModule?.version ?? null;
    if (!force && fresh.version != null && cur != null && fresh.version === cur) return false;

    const questions = await loadQuestionsCached({ ...STATE.selectedModule, ...fresh });
    const mi = STATE.modules.findIndex(m => m.id === id);
    if (mi >= 0) STATE.modules[mi] = { ...STATE.modules[mi], ...fresh };
    STATE.selectedModule = STATE.modules[mi] || { ...STATE.selectedModule, ...fresh };
    STATE.allQuestions = questions;
    if (!$("pageCover")?.classList.contains("hidden")) updateSelectedCount();

    // Bank soal salah ikut memakai kunci terbaru
    if (STATE.lastSessions) refreshWeakBank(STATE.lastSessions);

    // Sesi yang sedang dibuka (sedang dikerjakan ATAU halaman hasil sesi yang sudah selesai) ikut diperbarui
    if (!STATE.quizQuestions?.length) return true;
    const latest = new Map(questions.map(q => [q.id, q]));
    const contentChanged = [];
    STATE.quizQuestions = STATE.quizQuestions.map(old => {
      const nu = latest.get(old.id);
      if (!nu) return old; // soal dihapus admin: tampilan lama dipertahankan
      if (JSON.stringify(nu) !== JSON.stringify(old)) contentChanged.push(old.id);
      return nu;
    });
    if (!contentChanged.length) return true;
    contentChanged.forEach(qid => STATE.updatedQIds.add(qid));
    const rg = regradeAnswers(STATE.quizQuestions, STATE.answers);
    STATE.answers = rg.answers;

    const onResult = !$("pageResult")?.classList.contains("hidden");
    if (STATE.sessionMeta?.finished) {
      // Halaman hasil: skor, analisis topik & pembahasan dihitung ulang, riwayat ikut diperbarui
      // (finishQuiz silent juga menghitung ulang skor walau halaman hasil sedang tidak dibuka)
      await finishQuiz({ replay: true, silent: true, saveRegrade: rg.changedIds.length > 0 });
    } else {
      if (!$("pageQuiz")?.classList.contains("hidden")) renderQuestion();
      persistCurrentSession();
    }
    if (!quiet) {
      const n = contentChanged.length;
      const graded = rg.changedIds.length;
      showToast(
        STATE.mode === "exam" && !STATE.sessionMeta?.finished
          ? `🔄 ${n} soal diperbarui admin. Soal sudah memakai versi terbaru.`
          : `🔄 ${n} soal diperbarui admin. Opsi, kunci & pembahasan sudah versi terbaru${graded ? `; ${graded} jawabanmu dinilai ulang` : ""}.`,
        "info"
      );
    }
    return true;
  } catch (e) {
    return false; // offline: abaikan
  } finally {
    _syncBusy = false;
    if (_syncAgain) { const again = _syncAgain; _syncAgain = null; syncLatestQuestions(again); }
  }
}
window.syncLatestQuestions = syncLatestQuestions;

function onLivePublicSettings(pub) {
  liveUpdates.active = true;
  const prev = STATE.publicSettings || {};
  STATE.publicSettings = { ...prev, ...pub };

  // Tampilan / pengumuman berubah
  if ((pub.cms && pub.cmsAtMs !== prev.cmsAtMs) || JSON.stringify(pub.announcement || null) !== JSON.stringify(prev.announcement || null)) {
    applyPublicSettings();
  }

  if (!Array.isArray(pub.catalog)) return;
  // Daftar modul berubah (modul baru, status, jumlah soal) → perbarui kartu di beranda
  const mods = pub.catalog.filter(m => ["active", "upcoming"].includes(m.status || "active")).sort(byModuleOrder);
  const sig = list => JSON.stringify(list.map(m => [m.id, m.status, m.version, m.questionCount, m.title, m.order]));
  if (STATE.modules.length && sig(mods) !== sig(STATE.modules)) {
    const keepSelected = STATE.selectedModule; // versi lama dipertahankan sampai soalnya selesai disinkron
    STATE.modules = mods.map(m => (keepSelected && m.id === keepSelected.id ? { ...m, version: keepSelected.version } : m));
    if (!$("pageCover")?.classList.contains("hidden")) renderModulesGrid();
  }
  // Modul yang sedang dipilih punya versi baru → ambil soal terbarunya
  const fresh = mods.find(m => m.id === STATE.selectedModuleId);
  const cur = STATE.selectedModule?.version ?? null;
  if (fresh && fresh.version != null && cur != null && fresh.version !== cur) syncLatestQuestions({ pub });
}

function startLiveUpdates() {
  if (liveUpdates.unsub || new URLSearchParams(location.search).has("preview")) return;
  try {
    liveUpdates.unsub = window.IrisDB.watchPublicSettings(onLivePublicSettings);
  } catch (e) {
    console.warn("Listener realtime tidak aktif:", e);
  }
}
