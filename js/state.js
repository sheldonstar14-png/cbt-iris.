// ============================================================================
// CBT IRIS — GLOBAL STATE, LOCALSTORAGE & CLOUD SYNC MANAGER
// ============================================================================

import { IrisDB } from "./firebase-config.js";

export const CONFIG = {
  ENERGI_AWAL: 100,
  ENERGI_SALAH: -10,
  ENERGI_HINT: -5,
  ENERGI_STREAK_BONUS: 10,
  STREAK_TARGET: 5,
  TIMER_PER_SOAL_DETIK: 60,
  STORAGE_KEY: "cbt_iris_state_v1",
  AUTH_MODE_KEY: "cbt_iris_auth_mode"
};

// State utama aplikasi (mendukung CBT & Praktikum secara dinamis)
export const STATE = {
  // Akun & Sinkronisasi
  user: null,               // Objek Firebase User jika login Google
  authMode: "guest",        // "guest" | "google"

  // Data Master dari Firestore
  modules: [],              // Daftar modul/mata kuliah
  activeModule: null,       // Objek modul terpilih { id, title, engine_type, topics }
  allModuleQuestions: [],   // Semua soal milik modul aktif
  cheatsheets: [],          // Data ringkasan kilat modul aktif

  // Konfigurasi Sesi Latihan
  sessionId: null,
  startTime: null,
  engineType: "cbt",        // "cbt" | "praktikum" (otomatis ikut activeModule.engine_type)
  mode: "instant",          // "instant" | "exam"
  order: "seq",             // "seq" | "shuffle"
  gamifEnabled: true,
  timerEnabled: false,
  selectedTopics: [],

  // Progres Sesi Berjalan
  questions: [],            // Soal yang sedang dikerjakan (setelah filter topik & urutan)
  currentIndex: 0,
  answers: {},              // { [questionId]: { selected/fields, confidence, grade, graded, hintUsed, timestamp } }
  bookmarks: [],            // Array questionId yang ditandai
  energi: CONFIG.ENERGI_AWAL,
  streak: 0,
  maxStreak: 0,
  timerRemaining: 0,
  timerInterval: null,

  // Riwayat Sesi Tersimpan per Modul (untuk tombol "Lanjutkan Progres")
  savedSessions: {}         // { [moduleId]: { ...snapshotSesi } }
};

export function generateUUID() {
  return "iris-xxxx-xxxx-xxxx".replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16)
  );
}

// ============================================================================
// PERSISTENSI LOCALSTORAGE & CLOUD FIRESTORE
// ============================================================================

export function buildSessionSnapshot() {
  if (!STATE.activeModule || !STATE.questions.length) return null;
  return {
    sessionId: STATE.sessionId,
    startTime: STATE.startTime,
    moduleId: STATE.activeModule.id,
    moduleTitle: STATE.activeModule.title,
    engineType: STATE.engineType,
    mode: STATE.mode,
    order: STATE.order,
    gamifEnabled: STATE.gamifEnabled,
    timerEnabled: STATE.timerEnabled,
    selectedTopics: STATE.selectedTopics,
    questionIds: STATE.questions.map(q => q.id),
    currentIndex: STATE.currentIndex,
    answers: STATE.answers,
    bookmarks: STATE.bookmarks,
    energi: STATE.energi,
    streak: STATE.streak,
    maxStreak: STATE.maxStreak,
    timerRemaining: STATE.timerRemaining,
    updatedAt: Date.now()
  };
}

export function saveAllProgress(syncCloud = true) {
  try {
    const snapshot = buildSessionSnapshot();
    if (snapshot && STATE.activeModule) {
      STATE.savedSessions[STATE.activeModule.id] = snapshot;
    }

    const payload = {
      savedSessions: STATE.savedSessions,
      lastActiveModuleId: STATE.activeModule?.id || null,
      updatedAt: Date.now()
    };

    localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(payload));

    if (syncCloud && STATE.user && STATE.authMode === "google") {
      IrisDB.saveUserProgress(STATE.user.uid, payload).catch(err =>
        console.warn("⚠️ Gagal sinkronisasi ke Firestore:", err.message)
      );
    }
  } catch (err) {
    console.warn("⚠️ Gagal menyimpan progres lokal:", err);
  }
}

export function loadLocalProgress() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.savedSessions) {
      STATE.savedSessions = parsed.savedSessions;
    }
    return parsed;
  } catch (err) {
    console.warn("⚠️ Gagal membaca progres lokal:", err);
    return null;
  }
}

export function clearModuleSession(moduleId) {
  if (!moduleId) return;
  delete STATE.savedSessions[moduleId];
  saveAllProgress(true);
}

export function clearAllLocalProgress() {
  STATE.savedSessions = {};
  localStorage.removeItem(CONFIG.STORAGE_KEY);
  if (STATE.user && STATE.authMode === "google") {
    IrisDB.saveUserProgress(STATE.user.uid, { savedSessions: {}, updatedAt: Date.now() }).catch(() => {});
  }
}

// ============================================================================
// PENGGABUNGAN CERDAS (AUTO-MERGE GUEST <-> CLOUD)
// ============================================================================

export function mergeSavedSessions(localSessions = {}, cloudSessions = {}) {
  const merged = { ...cloudSessions };

  Object.entries(localSessions).forEach(([modId, localSnap]) => {
    const cloudSnap = merged[modId];
    if (!cloudSnap) {
      merged[modId] = localSnap;
      return;
    }

    // Gabungkan jawaban per soal dengan mempertahankan yang timestamp-nya paling baru
    const mergedAnswers = { ...(cloudSnap.answers || {}) };
    Object.entries(localSnap.answers || {}).forEach(([qId, localAns]) => {
      const cloudAns = mergedAnswers[qId];
      if (!cloudAns || (localAns.timestamp || 0) > (cloudAns.timestamp || 0)) {
        mergedAnswers[qId] = localAns;
      }
    });

    const mergedBookmarks = [...new Set([
      ...(cloudSnap.bookmarks || []),
      ...(localSnap.bookmarks || [])
    ])];

    const newerSnap = (localSnap.updatedAt || 0) >= (cloudSnap.updatedAt || 0)
      ? localSnap
      : cloudSnap;

    merged[modId] = {
      ...newerSnap,
      answers: mergedAnswers,
      bookmarks: mergedBookmarks,
      updatedAt: Date.now()
    };
  });

  return merged;
}

export async function syncWithCloudOnLogin(uid) {
  loadLocalProgress();
  const cloudData = await IrisDB.loadUserProgress(uid);
  if (!cloudData || !cloudData.savedSessions) {
    // Cloud masih kosong -> unggah progres lokal yang sudah ada
    saveAllProgress(true);
    return false;
  }

  const localCount = Object.keys(STATE.savedSessions).length;
  const cloudCount = Object.keys(cloudData.savedSessions).length;

  if (localCount > 0 && cloudCount > 0) {
    STATE.savedSessions = mergeSavedSessions(STATE.savedSessions, cloudData.savedSessions);
  } else if (cloudCount > 0) {
    STATE.savedSessions = cloudData.savedSessions;
  }

  saveAllProgress(true);
  return true;
}

window.IrisState = STATE;