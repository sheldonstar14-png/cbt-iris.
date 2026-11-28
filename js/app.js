// ============================================================================
// CBT IRIS — MAIN APPLICATION CONTROLLER (DUAL ENGINE: CBT & PRAKTIKUM)
// ============================================================================

import { IrisDB } from "./firebase-config.js";
import {
  CONFIG,
  STATE,
  generateUUID,
  saveAllProgress,
  loadLocalProgress,
  clearModuleSession,
  clearAllLocalProgress,
  syncWithCloudOnLogin
} from "./state.js";
import { evaluateQuestion } from "./grader.js";
import {
  renderCBTQuestion,
  renderCBTFeedback,
  buildStructuredExplanationHTML,
  escapeHTML
} from "./engine-cbt.js";
import {
  renderPraktikumQuestion,
  renderPraktikumFeedback,
  collectPraktikumValues
} from "./engine-praktikum.js";

// ============================================================================
// 1. UTILITAS UI, TOAST, DARK MODE & AUDIO
// ============================================================================

let audioCtx = null;

function playTone(freq, duration = 0.14, type = "sine") {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch (_) {}
}

function playFeedbackSound(isCorrect, isPartial = false) {
  if (isCorrect) {
    setTimeout(() => playTone(523.25, 0.1), 0);
    setTimeout(() => playTone(659.25, 0.1), 90);
    setTimeout(() => playTone(783.99, 0.18), 180);
  } else if (isPartial) {
    playTone(587.33, 0.15);
  } else {
    setTimeout(() => playTone(329.63, 0.18), 0);
    setTimeout(() => playTone(261.63, 0.25), 160);
  }
}

export function showToast(message, type = "info") {
  const box = document.getElementById("toastBox");
  if (!box) return;

  const styles = {
    info: "bg-slate-800 text-white border-slate-700",
    success: "bg-emerald-600 text-white border-emerald-500",
    warning: "bg-amber-500 text-white border-amber-400",
    error: "bg-rose-600 text-white border-rose-500"
  };
  const icons = {
    info: "fa-circle-info",
    success: "fa-circle-check",
    warning: "fa-triangle-exclamation",
    error: "fa-circle-xmark"
  };

  const el = document.createElement("div");
  el.className = `pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl border text-xs sm:text-sm font-semibold transition-all duration-300 translate-x-8 opacity-0 ${styles[type] || styles.info}`;
  el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHTML(message)}</span>`;
  box.appendChild(el);

  requestAnimationFrame(() => {
    el.classList.remove("translate-x-8", "opacity-0");
  });

  setTimeout(() => {
    el.classList.add("translate-x-8", "opacity-0");
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

function initDarkMode() {
  const saved = localStorage.getItem("cbt_iris_dark");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = saved === "1" || (saved === null && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
  updateDarkIcon(isDark);
}

function toggleDarkMode() {
  const isDark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("cbt_iris_dark", isDark ? "1" : "0");
  updateDarkIcon(isDark);
}

function updateDarkIcon(isDark) {
  const icon = document.getElementById("themeIcon");
  if (icon) icon.className = isDark ? "fa-solid fa-sun text-amber-400 text-sm" : "fa-solid fa-moon text-sm";
}

function switchPage(pageId) {
  ["pageCover", "pageQuiz", "pageResult"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", id !== pageId);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.remove("hidden");
  m.classList.add("flex");
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.add("hidden");
  m.classList.remove("flex");
}

function showConfirmDialog(title, message, onConfirm) {
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmMsg").textContent = message;
  const yesBtn = document.getElementById("confirmYes");
  yesBtn.onclick = () => {
    closeModal("confirmModal");
    onConfirm();
  };
  openModal("confirmModal");
}

// ============================================================================
// 2. AUTHENTICATION (GOOGLE SIGN-IN & GUEST MODE)
// ============================================================================

function initAuth() {
  const { auth, googleProvider, sdk } = window.IrisFirebase;

  sdk.onAuthStateChanged(auth, async user => {
    if (user) {
      STATE.user = user;
      STATE.authMode = "google";
      localStorage.setItem(CONFIG.AUTH_MODE_KEY, "google");
      renderAuthUI();
      await syncWithCloudOnLogin(user.uid);
      renderResumeButtons();
    } else {
      STATE.user = null;
      STATE.authMode = "guest";
      loadLocalProgress();
      renderAuthUI();
      renderResumeButtons();
    }
  });

  document.getElementById("googleLoginBtn")?.addEventListener("click", async () => {
    try {
      await sdk.signInWithPopup(auth, googleProvider);
      showToast("Berhasil login dengan Google. Progres tersinkron!", "success");
    } catch (err) {
      if (err.code !== "auth/popup-closed-by-user") {
        showToast("Gagal login Google: " + err.message, "error");
      }
    }
  });

  document.getElementById("guestModeBtn")?.addEventListener("click", () => {
    STATE.authMode = "guest";
    localStorage.setItem(CONFIG.AUTH_MODE_KEY, "guest");
    renderAuthUI();
    showToast("Mode Guest aktif (tersimpan di perangkat ini)", "info");
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    try {
      await sdk.signOut(auth);
      showToast("Berhasil keluar akun", "info");
    } catch (err) {
      showToast("Gagal logout: " + err.message, "error");
    }
  });
}

function renderAuthUI() {
  const guestBox = document.getElementById("authGuestBox");
  const userBox = document.getElementById("authUserBox");
  if (!guestBox || !userBox) return;

  if (STATE.user && STATE.authMode === "google") {
    guestBox.classList.add("hidden");
    userBox.classList.remove("hidden");
    document.getElementById("userAvatar").src = STATE.user.photoURL || "https://ui-avatars.com/api/?name=Iris";
    document.getElementById("userDisplayName").textContent = STATE.user.displayName || "Mahasiswa";
    document.getElementById("userEmailLabel").textContent = STATE.user.email || "Tersinkron ke Cloud";
  } else {
    guestBox.classList.remove("hidden");
    userBox.classList.add("hidden");
  }
}

// ============================================================================
// 3. PEMUATAN MODUL & FILTER TOPIK DINAMIS DARI FIRESTORE
// ============================================================================

async function loadModulesFromFirestore() {
  const grid = document.getElementById("moduleGrid");
  if (!grid) return;

  grid.innerHTML = `
    <div class="col-span-full py-8 text-center text-slate-500 dark:text-slate-400">
      <i class="fa-solid fa-spinner fa-spin text-2xl text-brand-500 mb-2"></i>
      <p class="text-sm font-medium">Memuat modul CBT & Praktikum dari Firestore...</p>
    </div>
  `;

  try {
    const modules = await IrisDB.fetchModules();
    STATE.modules = modules;

    if (modules.length === 0) {
      grid.innerHTML = `
        <div class="col-span-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
          <i class="fa-solid fa-folder-open text-3xl text-slate-400 mb-2"></i>
          <p class="font-display font-bold text-base">Belum Ada Modul Soal di Database</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-3">Silakan buka halaman Admin untuk membuat modul dan mengunggah soal pertama Anda.</p>
          <a href="admin.html" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition">
            <i class="fa-solid fa-plus"></i> Buka Halaman Admin Importer
          </a>
        </div>
      `;
      return;
    }

    grid.innerHTML = modules
      .map(mod => {
        const isPrak = (mod.engine_type || "cbt").toLowerCase() === "praktikum";
        const badge = isPrak
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300"><i class="fa-solid fa-microscope mr-1"></i>Praktikum</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300"><i class="fa-solid fa-list-check mr-1"></i>CBT</span>`;

        const icon = isPrak ? "fa-microscope text-teal-500" : "fa-laptop-medical text-brand-500";

        return `
          <button type="button" data-module-id="${escapeHTML(mod.id)}"
                  class="moduleCardBtn text-left rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 transition-all hover:border-brand-400">
            <div class="flex items-start justify-between gap-2 mb-2">
              <div class="flex items-center gap-2.5">
                <div class="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                  <i class="fa-solid ${icon} text-lg"></i>
                </div>
                <div>
                  <p class="font-display font-bold text-sm sm:text-base text-slate-800 dark:text-slate-100">${escapeHTML(mod.title)}</p>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHTML(mod.subtitle || "Bank Soal Terintegrasi")}</p>
                </div>
              </div>
              ${badge}
            </div>
            <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span>${(mod.topics || []).length} Topik</span>
              <span class="font-bold text-slate-700 dark:text-slate-300">${mod.question_count ?? 0} soal</span>
            </div>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll(".moduleCardBtn").forEach(btn => {
      btn.addEventListener("click", () => selectModule(btn.dataset.moduleId));
    });

    // Otomatis pilih modul pertama
    await selectModule(modules[0].id);
    renderResumeButtons();
  } catch (err) {
    console.error("Gagal memuat modul:", err);
    grid.innerHTML = `<p class="col-span-full text-sm text-rose-500">Gagal memuat modul dari Firestore: ${escapeHTML(err.message)}</p>`;
  }
}

async function selectModule(moduleId) {
  const mod = STATE.modules.find(m => m.id === moduleId);
  if (!mod) return;

  STATE.activeModule = mod;
  STATE.engineType = (mod.engine_type || "cbt").toLowerCase();

  // Sorot kartu modul aktif
  document.querySelectorAll(".moduleCardBtn").forEach(btn => {
    const active = btn.dataset.moduleId === moduleId;
    btn.classList.toggle("border-brand-500", active);
    btn.classList.toggle("bg-brand-50/40", active);
    btn.classList.toggle("dark:bg-brand-950/20", active);
  });

  const topicBox = document.getElementById("topicFilterBox");
  const topicHint = document.getElementById("topicHint");
  topicHint.textContent = "Memuat daftar soal modul...";
  topicBox.innerHTML = "";

  try {
    const [questions, cheatsheets] = await Promise.all([
      IrisDB.fetchQuestionsByModule(moduleId),
      IrisDB.fetchCheatsheets(moduleId)
    ]);

    STATE.allModuleQuestions = questions;
    STATE.cheatsheets = cheatsheets;

    // Kumpulkan topik yang benar-benar memiliki soal
    const countPerTopic = {};
    questions.forEach(q => {
      const t = q.topic || "Umum";
      countPerTopic[t] = (countPerTopic[t] || 0) + 1;
    });

    const topicList = Object.keys(countPerTopic);
    STATE.selectedTopics = [...topicList];

    if (topicList.length === 0) {
      topicHint.textContent = "Modul ini belum memiliki soal.";
      updateSelectedQuestionCounter();
      return;
    }

    topicHint.textContent = `${topicList.length} topik tersedia (${questions.length} total soal)`;
    topicBox.innerHTML = topicList
      .map(
        topic => `
        <label class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400 transition">
          <div class="flex items-center gap-2.5 min-w-0">
            <input type="checkbox" class="topicCheckbox w-4 h-4 accent-brand-600 rounded" value="${escapeHTML(topic)}" checked>
            <span class="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">${escapeHTML(topic)}</span>
          </div>
          <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
            ${countPerTopic[topic]}
          </span>
        </label>
      `
      )
      .join("");

    topicBox.querySelectorAll(".topicCheckbox").forEach(cb => {
      cb.addEventListener("change", () => {
        STATE.selectedTopics = Array.from(topicBox.querySelectorAll(".topicCheckbox:checked")).map(c => c.value);
        updateSelectedQuestionCounter();
      });
    });

    updateSelectedQuestionCounter();
    renderResumeButtons();
  } catch (err) {
    topicHint.textContent = "Gagal memuat soal: " + err.message;
  }
}

function updateSelectedQuestionCounter() {
  const filtered = STATE.allModuleQuestions.filter(q =>
    STATE.selectedTopics.includes(q.topic || "Umum")
  );
  const countEl = document.getElementById("selectedCount");
  const labelEl = document.getElementById("selectedCountLabel");
  if (countEl) countEl.textContent = filtered.length;
  if (labelEl) labelEl.textContent = `dari ${STATE.allModuleQuestions.length} soal tersedia di modul ini`;
}

// Render tombol "Lanjutkan Progres" per modul yang memiliki sesi tersimpan
function renderResumeButtons() {
  const wrap = document.getElementById("resumeSessionsWrap");
  if (!wrap) return;

  const sessions = Object.values(STATE.savedSessions || {}).filter(
    s => s && Array.isArray(s.questionIds) && s.questionIds.length > 0
  );

  if (sessions.length === 0) {
    wrap.classList.add("hidden");
    wrap.innerHTML = "";
    return;
  }

  wrap.classList.remove("hidden");
  wrap.innerHTML = sessions
    .map(snap => {
      const answeredCount = Object.keys(snap.answers || {}).length;
      const total = snap.questionIds.length;
      return `
        <button type="button" data-resume-mod="${escapeHTML(snap.moduleId)}"
                class="resumeSessionBtn w-full bg-gradient-to-r from-brand-500 to-medi-600 hover:from-brand-600 hover:to-medi-700 text-white font-display font-bold text-xs sm:text-sm py-3 px-4 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-between gap-2">
          <span class="flex items-center gap-2 truncate">
            <i class="fa-solid fa-clock-rotate-left"></i>
            <span class="truncate">Lanjutkan: ${escapeHTML(snap.moduleTitle || snap.moduleId)}</span>
          </span>
          <span class="px-2.5 py-0.5 rounded-full bg-white/20 text-xs shrink-0">${answeredCount}/${total} soal</span>
        </button>
      `;
    })
    .join("");

  wrap.querySelectorAll(".resumeSessionBtn").forEach(btn => {
    btn.addEventListener("click", () => resumeSavedModuleSession(btn.dataset.resumeMod));
  });
}

// ============================================================================
// 4. MEMULAI & MELANJUTKAN SESI LATIHAN
// ============================================================================

function startNewQuizSession() {
  if (!STATE.activeModule) {
    showToast("Pilih modul latihan terlebih dahulu", "warning");
    return;
  }

  let pool = STATE.allModuleQuestions.filter(q =>
    STATE.selectedTopics.includes(q.topic || "Umum")
  );

  if (pool.length === 0) {
    showToast("Pilih minimal 1 topik yang memiliki soal", "warning");
    return;
  }

  if (STATE.order === "shuffle") {
    pool = [...pool].sort(() => Math.random() - 0.5);
  }

  STATE.sessionId = generateUUID();
  STATE.startTime = Date.now();
  STATE.engineType = (STATE.activeModule.engine_type || "cbt").toLowerCase();
  STATE.questions = pool;
  STATE.currentIndex = 0;
  STATE.answers = {};
  STATE.bookmarks = [];
  STATE.energi = CONFIG.ENERGI_AWAL;
  STATE.streak = 0;
  STATE.maxStreak = 0;
  STATE.timerEnabled = STATE.mode === "exam";
  STATE.timerRemaining = STATE.timerEnabled ? pool.length * CONFIG.TIMER_PER_SOAL_DETIK : 0;

  launchQuizScreen();
  saveAllProgress(true);
  showToast(`Mulai ${STATE.activeModule.title} (${pool.length} soal)`, "success");
}

async function resumeSavedModuleSession(moduleId) {
  const snap = STATE.savedSessions[moduleId];
  if (!snap) return;

  if (!STATE.activeModule || STATE.activeModule.id !== moduleId) {
    await selectModule(moduleId);
  }

  const questionMap = new Map(STATE.allModuleQuestions.map(q => [q.id, q]));
  const restoredQuestions = snap.questionIds.map(id => questionMap.get(id)).filter(Boolean);

  if (restoredQuestions.length === 0) {
    showToast("Soal pada sesi tersimpan tidak ditemukan lagi di database", "error");
    clearModuleSession(moduleId);
    renderResumeButtons();
    return;
  }

  STATE.sessionId = snap.sessionId || generateUUID();
  STATE.startTime = snap.startTime || Date.now();
  STATE.engineType = snap.engineType || (STATE.activeModule?.engine_type || "cbt").toLowerCase();
  STATE.mode = snap.mode || "instant";
  STATE.order = snap.order || "seq";
  STATE.gamifEnabled = snap.gamifEnabled ?? true;
  STATE.timerEnabled = snap.timerEnabled ?? false;
  STATE.selectedTopics = snap.selectedTopics || [];
  STATE.questions = restoredQuestions;
  STATE.currentIndex = Math.min(snap.currentIndex || 0, restoredQuestions.length - 1);
  STATE.answers = snap.answers || {};
  STATE.bookmarks = snap.bookmarks || [];
  STATE.energi = snap.energi ?? CONFIG.ENERGI_AWAL;
  STATE.streak = snap.streak || 0;
  STATE.maxStreak = snap.maxStreak || 0;
  STATE.timerRemaining = snap.timerRemaining || 0;

  launchQuizScreen();
  showToast(`Melanjutkan sesi ${STATE.activeModule.title}`, "info");
}

function launchQuizScreen() {
  switchPage("pageQuiz");

  const timerCard = document.getElementById("timerCard");
  const energyCard = document.getElementById("energyCard");

  if (timerCard) timerCard.classList.toggle("hidden", !STATE.timerEnabled);
  if (energyCard) energyCard.classList.toggle("hidden", !STATE.gamifEnabled || STATE.mode === "exam");

  if (STATE.timerEnabled) startCountdownTimer();
  else stopCountdownTimer();

  renderCurrentQuestion();
  renderNavigationPalette();
  updateTopMetrics();
}

// ============================================================================
// 5. RENDER SOAL AKTIF (ROUTER KE ENGINE CBT ATAU ENGINE PRAKTIKUM)
// ============================================================================

function renderCurrentQuestion() {
  const q = STATE.questions[STATE.currentIndex];
  if (!q) return;

  const existing = STATE.answers[q.id] || null;
  const qEngine = (q.engine_type || STATE.engineType || "cbt").toLowerCase();

  // Header kartu soal
  document.getElementById("qNumberBadge").textContent = STATE.currentIndex + 1;
  document.getElementById("qTopicLabel").textContent = `${STATE.activeModule?.title || ""} · ${q.topic || "Umum"}`;

  // Hint panel reset
  const hintPanel = document.getElementById("hintPanel");
  hintPanel.classList.add("hidden");

  // Sembunyikan/tampilkan penjelasan instan
  const explainBox = document.getElementById("instantExplain");
  explainBox.classList.add("hidden");
  explainBox.innerHTML = "";

  // Render sesuai Engine Type
  if (qEngine === "praktikum") {
    renderPraktikumQuestion(q, existing, {
      onClearFields: () => {}
    });
    if (existing?.graded && STATE.mode === "instant") {
      renderPraktikumFeedback(q, existing);
    }
  } else {
    renderCBTQuestion(q, existing, {
      onToggleOption: (optLetter, isMulti) => handleCBTOptionClick(q, optLetter, isMulti)
    });
    if (existing?.graded && STATE.mode === "instant") {
      renderCBTFeedback(q, existing);
    }
  }

  // Tingkat keyakinan
  setConfidenceUI(existing?.confidence || null);

  // Status bookmark
  const isBookmarked = STATE.bookmarks.includes(q.id);
  const bmIcon = document.getElementById("bookmarkIcon");
  if (bmIcon) {
    bmIcon.className = isBookmarked
      ? "fa-solid fa-flag text-amber-500 text-sm"
      : "fa-regular fa-flag text-sm";
  }

  // Tombol navigasi & submit
  document.getElementById("prevBtn").disabled = STATE.currentIndex === 0;
  document.getElementById("nextBtn").disabled = STATE.currentIndex === STATE.questions.length - 1;

  const submitBtn = document.getElementById("submitBtn");
  const isLocked = Boolean(existing?.graded && STATE.mode === "instant");
  submitBtn.disabled = isLocked;
  submitBtn.innerHTML = isLocked
    ? `<i class="fa-solid fa-check"></i> Sudah Disubmit`
    : `<i class="fa-solid fa-paper-plane"></i> Submit Jawaban`;
}

function handleCBTOptionClick(question, optLetter, isMulti) {
  const existing = STATE.answers[question.id] || {
    selected: [],
    confidence: getSelectedConfidence(),
    graded: false
  };

  let nextSelected = [...(existing.selected || [])];
  if (isMulti) {
    if (nextSelected.includes(optLetter)) {
      nextSelected = nextSelected.filter(x => x !== optLetter);
    } else {
      nextSelected.push(optLetter);
    }
  } else {
    nextSelected = [optLetter];
  }

  STATE.answers[question.id] = {
    ...existing,
    selected: nextSelected
  };

  renderCurrentQuestion();
}

// ============================================================================
// 6. SUBMIT JAWABAN, PENILAIAN, ENERGI & STREAK
// ============================================================================

function submitCurrentAnswer() {
  const q = STATE.questions[STATE.currentIndex];
  if (!q) return;

  const qEngine = (q.engine_type || STATE.engineType || "cbt").toLowerCase();
  const confidence = getSelectedConfidence();

  if (!confidence) {
    showToast("Pilih tingkat keyakinan (Yakin / Ragu / Tebak) dulu", "warning");
    return;
  }

  let userInput;
  if (qEngine === "praktikum") {
    userInput = collectPraktikumValues();
    const hasAnyText = Object.values(userInput).some(v => v.trim() !== "");
    if (!hasAnyText) {
      showToast("Isi minimal satu kolom jawaban praktikum terlebih dahulu", "warning");
      return;
    }
  } else {
    userInput = STATE.answers[q.id]?.selected || [];
    if (userInput.length === 0) {
      showToast("Pilih minimal satu opsi jawaban terlebih dahulu", "warning");
      return;
    }
  }

  const grade = evaluateQuestion(q, userInput);

  const record = {
    ...(STATE.answers[q.id] || {}),
    ...(qEngine === "praktikum" ? { fieldValues: userInput } : { selected: userInput }),
    confidence,
    grade,
    graded: true,
    timestamp: Date.now()
  };

  STATE.answers[q.id] = record;

  // Efek suara & gamifikasi energi
  playFeedbackSound(grade.isFullyCorrect, grade.isPartiallyCorrect);

  if (STATE.gamifEnabled && STATE.mode === "instant") {
    if (grade.isFullyCorrect) {
      STATE.streak += 1;
      STATE.maxStreak = Math.max(STATE.maxStreak, STATE.streak);
      if (STATE.streak % CONFIG.STREAK_TARGET === 0) {
        STATE.energi = Math.min(100, STATE.energi + CONFIG.ENERGI_STREAK_BONUS);
        triggerEnergyStreakPopup();
      }
    } else {
      STATE.streak = 0;
      STATE.energi = Math.max(0, STATE.energi + CONFIG.ENERGI_SALAH);
    }
  }

  renderCurrentQuestion();
  renderNavigationPalette();
  updateTopMetrics();
  saveAllProgress(true);

  if (STATE.mode === "exam") {
    if (STATE.currentIndex < STATE.questions.length - 1) {
      setTimeout(() => goToQuestion(STATE.currentIndex + 1), 250);
    } else {
      showToast("Semua soal telah dijawab. Klik Selesai & Lihat Hasil.", "info");
    }
  } else if (STATE.gamifEnabled && STATE.energi <= 0) {
    showToast("Energi habis! Sesi latihan berakhir.", "error");
    setTimeout(() => finishQuizSession(), 1200);
  }
}

function triggerEnergyStreakPopup() {
  const pop = document.getElementById("energyPop");
  if (!pop) return;
  pop.classList.remove("hidden");
  pop.classList.add("flex");
  setTimeout(() => {
    pop.classList.add("hidden");
    pop.classList.remove("flex");
  }, 1500);
}

// ============================================================================
// 7. HINT, CONFIDENCE, BOOKMARK, TIMER & PALET NAVIGASI
// ============================================================================

function useQuestionHint() {
  const q = STATE.questions[STATE.currentIndex];
  if (!q) return;

  const panel = document.getElementById("hintPanel");
  const textEl = document.getElementById("hintText");

  const buzzwordHint = Array.isArray(q.buzzwords) && q.buzzwords.length
    ? `Perhatikan kata kunci berikut: ${q.buzzwords.slice(0, 2).join(" · ")}`
    : null;

  textEl.textContent =
    q.hint ||
    buzzwordHint ||
    q.mnemonic ||
    "Fokus pada temuan klinis/morfologi utama pada soal ini.";

  panel.classList.remove("hidden");

  if (STATE.gamifEnabled && STATE.mode === "instant" && !STATE.answers[q.id]?.hintUsed) {
    STATE.answers[q.id] = { ...(STATE.answers[q.id] || {}), hintUsed: true };
    STATE.energi = Math.max(0, STATE.energi + CONFIG.ENERGI_HINT);
    updateTopMetrics();
    showToast("Hint dibuka (−5 energi)", "warning");
  }
}

function setConfidenceUI(level) {
  document.querySelectorAll(".confBtn").forEach(btn => {
    const active = btn.dataset.conf === level;
    btn.classList.toggle("border-brand-500", active);
    btn.classList.toggle("bg-brand-50", active);
    btn.classList.toggle("dark:bg-brand-900/30", active);
    btn.classList.toggle("text-brand-700", active);
    btn.classList.toggle("dark:text-brand-300", active);
  });
}

function getSelectedConfidence() {
  const activeBtn = document.querySelector(".confBtn.border-brand-500");
  return activeBtn ? activeBtn.dataset.conf : null;
}

function toggleQuestionBookmark() {
  const q = STATE.questions[STATE.currentIndex];
  if (!q) return;

  const idx = STATE.bookmarks.indexOf(q.id);
  if (idx === -1) {
    STATE.bookmarks.push(q.id);
    showToast("Soal ditandai (Bookmark)", "info");
  } else {
    STATE.bookmarks.splice(idx, 1);
    showToast("Bookmark dilepas", "info");
  }

  renderCurrentQuestion();
  renderNavigationPalette();
  saveAllProgress(true);
}

function goToQuestion(idx) {
  if (idx < 0 || idx >= STATE.questions.length) return;
  STATE.currentIndex = idx;
  renderCurrentQuestion();
  renderNavigationPalette();
  saveAllProgress(false);
}

function renderNavigationPalette() {
  const palette = document.getElementById("navPalette");
  const badge = document.getElementById("answeredBadge");
  if (!palette) return;

  const answeredCount = STATE.questions.filter(q => STATE.answers[q.id]?.graded).length;
  if (badge) badge.textContent = `${answeredCount}/${STATE.questions.length}`;

  palette.innerHTML = STATE.questions
    .map((q, idx) => {
      const ans = STATE.answers[q.id];
      const isActive = idx === STATE.currentIndex;
      const isBookmarked = STATE.bookmarks.includes(q.id);
      const isMulti = Array.isArray(q.answer_key) && q.answer_key.length > 1;
      const hasImg = Boolean(q.image_url);

      let colorClass = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300";
      if (ans?.graded) {
        if (STATE.mode === "exam") {
          colorClass = "bg-brand-600 text-white";
        } else if (ans.grade.isFullyCorrect) {
          colorClass = "bg-emerald-500 text-white";
        } else if (ans.grade.isPartiallyCorrect) {
          colorClass = "bg-amber-500 text-white";
        } else {
          colorClass = "bg-rose-500 text-white";
        }
      }

      const ringClass = isActive
        ? "ring-2 ring-brand-500 ring-offset-2 dark:ring-offset-slate-900"
        : isBookmarked
          ? "ring-2 ring-amber-400"
          : "";

      const dotIndicator = isMulti
        ? `<span class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-fuchsia-500"></span>`
        : hasImg
          ? `<span class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-medi-500"></span>`
          : "";

      return `
        <button type="button" data-nav-idx="${idx}"
                class="relative h-8 rounded-lg font-display font-bold text-xs transition hover:scale-105 ${colorClass} ${ringClass}">
          ${idx + 1}
          ${dotIndicator}
        </button>
      `;
    })
    .join("");

  palette.querySelectorAll("button[data-nav-idx]").forEach(btn => {
    btn.addEventListener("click", () => goToQuestion(Number(btn.dataset.navIdx)));
  });
}

function updateTopMetrics() {
  const total = STATE.questions.length;
  const answered = STATE.questions.filter(q => STATE.answers[q.id]?.graded).length;
  const pct = total ? Math.round((answered / total) * 100) : 0;

  document.getElementById("progText").textContent = `${answered}/${total}`;
  document.getElementById("progBar").style.width = `${pct}%`;

  document.getElementById("energyText").textContent = STATE.energi;
  const eBar = document.getElementById("energyBar");
  eBar.style.width = `${STATE.energi}%`;
  eBar.className =
    "energy-bar h-full transition-all duration-300 " +
    (STATE.energi > 50 ? "bg-emerald-500" : STATE.energi > 25 ? "bg-amber-500" : "bg-rose-500");
}

function startCountdownTimer() {
  stopCountdownTimer();
  renderTimerLabel();
  STATE.timerInterval = setInterval(() => {
    STATE.timerRemaining -= 1;
    renderTimerLabel();
    if (STATE.timerRemaining <= 0) {
      stopCountdownTimer();
      showToast("Waktu habis! Ujian otomatis diselesaikan.", "warning");
      finishQuizSession();
    }
  }, 1000);
}

function stopCountdownTimer() {
  if (STATE.timerInterval) {
    clearInterval(STATE.timerInterval);
    STATE.timerInterval = null;
  }
}

function renderTimerLabel() {
  const el = document.getElementById("timerText");
  if (!el) return;
  const mins = Math.floor(Math.max(0, STATE.timerRemaining) / 60)
    .toString()
    .padStart(2, "0");
  const secs = (Math.max(0, STATE.timerRemaining) % 60).toString().padStart(2, "0");
  el.textContent = `${mins}:${secs}`;
}

// ============================================================================
// 8. FITUR PENGADUAN SOAL (GAMBAR HILANG, JAWABAN SALAH, TYPO, DLL.)
// ============================================================================

window.openReportModalWithPreset = function (presetType = "Kunci Jawaban Salah") {
  const q = STATE.questions[STATE.currentIndex];
  if (!q) return;

  document.getElementById("reportQuestionId").value = q.id;
  document.getElementById("reportQuestionPreview").textContent =
    `[${STATE.activeModule?.title || "Modul"} · Soal #${STATE.currentIndex + 1}] ${(q.vignette || "").slice(0, 120)}...`;

  const typeSelect = document.getElementById("reportType");
  if (typeSelect) typeSelect.value = presetType;
  document.getElementById("reportDesc").value = "";

  openModal("reportModal");
};

async function handleSubmitQuestionReport() {
  const q = STATE.questions[STATE.currentIndex];
  const reportType = document.getElementById("reportType").value;
  const reporterName = document.getElementById("reportName").value.trim() || STATE.user?.displayName || "Anonim";
  const desc = document.getElementById("reportDesc").value.trim();

  if (!desc) {
    showToast("Mohon tuliskan detail kendala pada kolom keterangan", "warning");
    return;
  }

  const btn = document.getElementById("submitReportBtn");
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Mengirim...`;

  try {
    await IrisDB.submitQuestionReport({
      question_id: q?.id || document.getElementById("reportQuestionId").value,
      module_id: STATE.activeModule?.id || "unknown",
      module_title: STATE.activeModule?.title || "Unknown",
      engine_type: q?.engine_type || STATE.engineType || "cbt",
      topic: q?.topic || "Umum",
      question_snippet: (q?.vignette || "").slice(0, 180),
      image_url: q?.image_url || "",
      reporter_name: reporterName,
      reporter_email: STATE.user?.email || "",
      issue_type: reportType,
      description: desc
    });

    closeModal("reportModal");
    showToast("Laporan soal terkirim ke Admin. Terima kasih!", "success");
  } catch (err) {
    showToast("Gagal mengirim laporan: " + err.message, "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Kirim Laporan`;
  }
}

// ============================================================================
// 9. HALAMAN HASIL, ANALITIK METAKOGNITIF, EKSPOR PDF & SOAL SALAH
// ============================================================================

function finishQuizSession() {
  stopCountdownTimer();
  if (STATE.activeModule) {
    clearModuleSession(STATE.activeModule.id);
    renderResumeButtons();
  }

  switchPage("pageResult");

  const total = STATE.questions.length;
  let scoreSum = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let skipCount = 0;

  const perTopic = {};

  STATE.questions.forEach(q => {
    const topic = q.topic || "Umum";
    if (!perTopic[topic]) perTopic[topic] = { total: 0, correct: 0, scoreSum: 0 };
    perTopic[topic].total += 1;

    const ans = STATE.answers[q.id];
    if (!ans || !ans.graded) {
      skipCount += 1;
    } else {
      scoreSum += ans.grade.score;
      perTopic[topic].scoreSum += ans.grade.score;
      if (ans.grade.isFullyCorrect) {
        correctCount += 1;
        perTopic[topic].correct += 1;
      } else {
        wrongCount += 1;
      }
    }
  });

  const finalPct = total ? Math.round(scoreSum / total) : 0;

  // Animasi Lingkaran Skor
  const ring = document.getElementById("ringProgress");
  const circumference = 326.7;
  ring.style.strokeDashoffset = circumference - (finalPct / 100) * circumference;
  document.getElementById("scoreBig").textContent = `${finalPct}%`;

  const passBadge = document.getElementById("passBadge");
  if (finalPct >= 80) {
    passBadge.textContent = "Sangat Menguasai (Target Nilai A)";
    passBadge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300";
  } else if (finalPct >= 65) {
    passBadge.textContent = "Cukup Baik · Perkuat Topik Lemah";
    passBadge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300";
  } else {
    passBadge.textContent = "Perlu Review Konsep Mendalam";
    passBadge.className = "mt-4 px-5 py-2 rounded-full font-display font-bold text-sm shadow bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300";
  }

  document.getElementById("statCorrect").textContent = correctCount;
  document.getElementById("statWrong").textContent = wrongCount;
  document.getElementById("statSkip").textContent = skipCount;
  document.getElementById("statStreak").textContent = STATE.maxStreak;

  // Analisis Per Topik
  document.getElementById("topicAnalysis").innerHTML = Object.entries(perTopic)
    .map(([topic, d]) => {
      const avg = Math.round(d.scoreSum / d.total);
      const barCol = avg >= 80 ? "bg-emerald-500" : avg >= 60 ? "bg-amber-500" : "bg-rose-500";
      return `
        <div class="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <div class="flex items-center justify-between text-xs font-semibold mb-1">
            <span class="truncate pr-2">${escapeHTML(topic)}</span>
            <span>${avg}% (${d.correct}/${d.total})</span>
          </div>
          <div class="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
            <div class="h-full ${barCol}" style="width:${avg}%"></div>
          </div>
        </div>
      `;
    })
    .join("");

  // Analitik Metakognitif
  const gradedAnswers = Object.values(STATE.answers).filter(a => a.graded);
  const yakinList = gradedAnswers.filter(a => a.confidence === "yakin");
  const tebakList = gradedAnswers.filter(a => a.confidence === "tebak");
  const overconf = yakinList.length
    ? Math.round((yakinList.filter(a => !a.grade.isFullyCorrect).length / yakinList.length) * 100)
    : 0;
  const lucky = tebakList.length
    ? Math.round((tebakList.filter(a => a.grade.isFullyCorrect).length / tebakList.length) * 100)
    : 0;

  document.getElementById("confidenceAnalysis").innerHTML = `
    <div class="grid sm:grid-cols-2 gap-2.5 text-xs">
      <div class="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
        <p class="font-bold text-amber-800 dark:text-amber-300">Overconfidence Bias: ${overconf}%</p>
        <p class="text-slate-600 dark:text-slate-400 mt-0.5">Persentase soal yang dijawab "Yakin" namun ternyata masih keliru.</p>
      </div>
      <div class="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
        <p class="font-bold text-sky-800 dark:text-sky-300">Lucky Guess Rate: ${lucky}%</p>
        <p class="text-slate-600 dark:text-slate-400 mt-0.5">Persentase soal yang dijawab "Tebak" namun berhasil tepat.</p>
      </div>
    </div>
  `;

  // Pembahasan Lengkap Semua Soal
  renderFullResultReview();
}

function renderFullResultReview() {
  const reviewBox = document.getElementById("resultReviewList");
  if (!reviewBox) return;

  reviewBox.innerHTML = STATE.questions
    .map((q, idx) => {
      const ans = STATE.answers[q.id];
      const badge = !ans?.graded
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">Kosong</span>`
        : ans.grade.isFullyCorrect
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">Benar (100%)</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300">Perlu Review (${ans.grade.score}%)</span>`;

      const keySummary =
        (q.engine_type || STATE.engineType) === "praktikum"
          ? (q.fields || []).map(f => `${f.label}: ${(f.accepted_answers || [])[0] || "-"}`).join(" | ")
          : `Kunci: ${(Array.isArray(q.answer_key) ? q.answer_key : [q.answer_key]).join(", ")}`;

      return `
        <details class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
          <summary class="cursor-pointer p-4 flex items-center justify-between gap-2 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800/60">
            <span class="truncate">Soal #${idx + 1} · ${escapeHTML(q.topic || "Umum")} — ${escapeHTML(keySummary)}</span>
            ${badge}
          </summary>
          <div class="p-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
            <p class="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line">${escapeHTML(q.vignette || "")}</p>
            ${buildStructuredExplanationHTML(q)}
          </div>
        </details>
      `;
    })
    .join("");
}

function retryWrongQuestionsOnly() {
  const wrongPool = STATE.questions.filter(q => {
    const ans = STATE.answers[q.id];
    return !ans?.graded || !ans.grade.isFullyCorrect;
  });

  if (wrongPool.length === 0) {
    showToast("Luar biasa! Tidak ada soal yang salah.", "success");
    return;
  }

  STATE.sessionId = generateUUID();
  STATE.questions = wrongPool;
  STATE.currentIndex = 0;
  STATE.answers = {};
  STATE.bookmarks = [];
  STATE.energi = CONFIG.ENERGI_AWAL;
  STATE.streak = 0;
  STATE.maxStreak = 0;
  STATE.timerRemaining = STATE.timerEnabled ? wrongPool.length * CONFIG.TIMER_PER_SOAL_DETIK : 0;

  launchQuizScreen();
  showToast(`Mengulang ${wrongPool.length} soal yang belum tepat`, "info");
}

function exportWrongQuestionsText() {
  const wrongs = STATE.questions
    .map((q, idx) => ({ q, idx, ans: STATE.answers[q.id] }))
    .filter(({ ans }) => !ans?.graded || !ans.grade.isFullyCorrect);

  if (wrongs.length === 0) {
    showToast("Tidak ada soal salah untuk diekspor", "info");
    return;
  }

  let output = `BANK REVIEW SOAL SALAH — ${STATE.activeModule?.title || "CBT Iris"}\n`;
  output += `Tanggal: ${new Date().toLocaleString("id-ID")} | Total: ${wrongs.length} soal\n`;
  output += `${"=".repeat(60)}\n\n`;

  wrongs.forEach(({ q, idx }) => {
    output += `SOAL #${idx + 1} [${q.topic || "Umum"}]\n`;
    output += `${q.vignette || ""}\n`;
    if ((q.engine_type || STATE.engineType) === "praktikum") {
      (q.fields || []).forEach(f => {
        output += `- Kunci ${f.label}: ${(f.accepted_answers || []).join(" / ")}\n`;
      });
    } else {
      output += `- Kunci Jawaban: ${(Array.isArray(q.answer_key) ? q.answer_key : [q.answer_key]).join(", ")}\n`;
    }
    if (q.explanation) output += `- Pembahasan: ${q.explanation}\n`;
    if (q.mnemonic) output += `- Mnemonic: ${q.mnemonic}\n`;
    output += `\n${"-".repeat(45)}\n\n`;
  });

  navigator.clipboard?.writeText(output).catch(() => {});
  const blob = new Blob([output], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `review_salah_${STATE.activeModule?.id || "iris"}.txt`;
  link.click();
  showToast("File ringkasan soal salah diunduh & disalin ke clipboard!", "success");
}

function printResultPDF() {
  window.print();
}

// ============================================================================
// 10. CHEAT SHEET MODAL & ZOOM GAMBAR
// ============================================================================

function openCheatSheetModal() {
  const content = document.getElementById("cheatContent");
  const title = document.getElementById("cheatTitle");
  title.innerHTML = `<i class="fa-solid fa-bolt"></i> Cheat Sheet — ${escapeHTML(STATE.activeModule?.title || "Semua Modul")}`;

  // Gabungkan dari koleksi cheatsheets + buzzwords/mnemonic soal modul aktif
  const items = [
    ...STATE.cheatsheets.map(c => ({
      title: c.title || c.topic || "Ringkasan",
      subtitle: c.topic || "",
      body: c.content || "",
      mnemonic: c.mnemonic || ""
    })),
    ...STATE.allModuleQuestions
      .filter(q => q.mnemonic || (q.buzzwords && q.buzzwords.length))
      .map((q, i) => ({
        title: `${q.topic || "Topik"} — Poin Kunci #${i + 1}`,
        subtitle: (q.buzzwords || []).join(" · "),
        body: q.explanation || "",
        mnemonic: q.mnemonic || ""
      }))
  ];

  if (items.length === 0) {
    content.innerHTML = `<p class="text-sm text-slate-500 text-center py-8">Belum ada data Cheat Sheet atau Mnemonic untuk modul ini.</p>`;
  } else {
    content.innerHTML = items
      .map(
        it => `
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1.5">
          <p class="font-display font-bold text-sm text-brand-700 dark:text-brand-300">${escapeHTML(it.title)}</p>
          ${it.subtitle ? `<p class="text-xs font-semibold text-indigo-600 dark:text-indigo-400">${escapeHTML(it.subtitle)}</p>` : ""}
          ${it.mnemonic ? `<p class="text-xs bg-amber-100/70 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200 px-2.5 py-1.5 rounded-lg"><b>Mnemonic:</b> ${escapeHTML(it.mnemonic)}</p>` : ""}
          <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">${escapeHTML(it.body)}</p>
        </div>
      `
      )
      .join("");
  }

  openModal("cheatModal");
}

window.openZoomModal = function (imgUrl) {
  const zoomImg = document.getElementById("zoomImageTarget");
  if (zoomImg) zoomImg.src = imgUrl;
  openModal("zoomModal");
};

// ============================================================================
// 11. EVENT LISTENERS & INITIALIZATION
// ============================================================================

document.addEventListener("DOMContentLoaded", () => {
  initDarkMode();
  initAuth();
  loadModulesFromFirestore();

  // Header controls
  document.getElementById("themeToggle")?.addEventListener("click", toggleDarkMode);
  document.getElementById("cheatSheetBtn")?.addEventListener("click", openCheatSheetModal);
  document.getElementById("closeCheatBtn")?.addEventListener("click", () => closeModal("cheatModal"));
  document.getElementById("closeZoomBtn")?.addEventListener("click", () => closeModal("zoomModal"));

  document.getElementById("resetAllBtn")?.addEventListener("click", () => {
    showConfirmDialog(
      "Reset Semua Progres Lokal?",
      "Seluruh riwayat sesi yang tersimpan di browser ini akan dihapus.",
      () => {
        clearAllLocalProgress();
        renderResumeButtons();
        showToast("Semua progres lokal telah direset", "info");
      }
    );
  });

  // Pengaturan Cover (Mode, Gamifikasi, Urutan)
  document.querySelectorAll(".modeBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.mode = btn.dataset.mode;
      document.querySelectorAll(".modeBtn").forEach(b => {
        const active = b.dataset.mode === STATE.mode;
        b.classList.toggle("border-brand-500", active);
        b.classList.toggle("bg-brand-50", active);
        b.classList.toggle("dark:bg-brand-900/30", active);
      });
    });
  });

  document.querySelectorAll(".gamifBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.gamifEnabled = btn.dataset.gamif === "on";
      document.querySelectorAll(".gamifBtn").forEach(b => {
        const active = (b.dataset.gamif === "on") === STATE.gamifEnabled;
        b.classList.toggle("border-emerald-500", active);
        b.classList.toggle("bg-emerald-50", active);
        b.classList.toggle("dark:bg-emerald-900/30", active);
      });
    });
  });

  document.querySelectorAll(".orderBtn").forEach(btn => {
    btn.addEventListener("click", () => {
      STATE.order = btn.dataset.order;
      document.querySelectorAll(".orderBtn").forEach(b => {
        const active = b.dataset.order === STATE.order;
        b.classList.toggle("border-brand-500", active);
        b.classList.toggle("bg-brand-50", active);
        b.classList.toggle("dark:bg-brand-900/30", active);
      });
    });
  });

  // Filter topik Pilih Semua / Kosongkan
  document.getElementById("selectAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => (cb.checked = true));
    STATE.selectedTopics = Array.from(document.querySelectorAll(".topicCheckbox")).map(c => c.value);
    updateSelectedQuestionCounter();
  });

  document.getElementById("clearAllTopics")?.addEventListener("click", () => {
    document.querySelectorAll(".topicCheckbox").forEach(cb => (cb.checked = false));
    STATE.selectedTopics = [];
    updateSelectedQuestionCounter();
  });

  document.getElementById("startBtn")?.addEventListener("click", startNewQuizSession);

  // Navigasi & Aksi Quiz
  document.getElementById("prevBtn")?.addEventListener("click", () => goToQuestion(STATE.currentIndex - 1));
  document.getElementById("nextBtn")?.addEventListener("click", () => goToQuestion(STATE.currentIndex + 1));
  document.getElementById("submitBtn")?.addEventListener("click", submitCurrentAnswer);
  document.getElementById("hintBtn")?.addEventListener("click", useQuestionHint);
  document.getElementById("bookmarkBtn")?.addEventListener("click", toggleQuestionBookmark);

  document.getElementById("vignetteZoomBtn")?.addEventListener("click", () => {
    const v = document.getElementById("vignetteText");
    if (v) v.classList.toggle("text-lg");
  });

  document.querySelectorAll(".confBtn").forEach(btn => {
    btn.addEventListener("click", () => setConfidenceUI(btn.dataset.conf));
  });

  // Pengaduan Soal
  document.getElementById("reportBtn")?.addEventListener("click", () => window.openReportModalWithPreset());
  document.getElementById("closeReportBtn")?.addEventListener("click", () => closeModal("reportModal"));
  document.getElementById("submitReportBtn")?.addEventListener("click", handleSubmitQuestionReport);

  // Selesai & Simpan Keluar
  document.getElementById("finishBtn")?.addEventListener("click", () => {
    const unanswered = STATE.questions.filter(q => !STATE.answers[q.id]?.graded).length;
    const msg = unanswered > 0
      ? `Masih ada ${unanswered} soal belum disubmit. Yakin ingin mengakhiri latihan dan melihat hasil?`
      : "Semua soal sudah dijawab. Lihat hasil akhir sekarang?";
    showConfirmDialog("Selesaikan Latihan?", msg, finishQuizSession);
  });

  document.getElementById("pauseSaveBtn")?.addEventListener("click", () => {
    stopCountdownTimer();
    saveAllProgress(true);
    renderResumeButtons();
    switchPage("pageCover");
    showToast("Progres sesi disimpan!", "success");
  });

  // Tombol Halaman Hasil
  document.getElementById("retryAllBtn")?.addEventListener("click", startNewQuizSession);
  document.getElementById("retryWrongBtn")?.addEventListener("click", retryWrongQuestionsOnly);
  document.getElementById("exportWrongBtn")?.addEventListener("click", exportWrongQuestionsText);
  document.getElementById("downloadPdfBtn")?.addEventListener("click", printResultPDF);
  document.getElementById("backToCoverBtn")?.addEventListener("click", () => {
    renderResumeButtons();
    switchPage("pageCover");
  });

  document.getElementById("confirmNo")?.addEventListener("click", () => closeModal("confirmModal"));

  // Keyboard Shortcuts
  document.addEventListener("keydown", e => {
    const quizPage = document.getElementById("pageQuiz");
    if (!quizPage || quizPage.classList.contains("hidden")) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;

    const key = e.key.toUpperCase();
    if (["A", "B", "C", "D", "E"].includes(key) && STATE.engineType === "cbt") {
      const btn = document.querySelector(`.cbt-opt-btn[data-option="${key}"]`);
      if (btn && !btn.disabled) btn.click();
    } else if (e.key === "ArrowLeft") {
      goToQuestion(STATE.currentIndex - 1);
    } else if (e.key === "ArrowRight") {
      goToQuestion(STATE.currentIndex + 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      submitCurrentAnswer();
    } else if (key === "H") {
      useQuestionHint();
    } else if (key === "M") {
      toggleQuestionBookmark();
    } else if (e.key === "Escape") {
      ["reportModal", "cheatModal", "zoomModal", "confirmModal"].forEach(closeModal);
    }
  });
});