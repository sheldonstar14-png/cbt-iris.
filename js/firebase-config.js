// ============================================================================
// CBT IRIS — FIREBASE CONFIGURATION & SERVICE WRAPPER (SDK v13.4.0)
// ============================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyD7ODaDCHNj8ve1pjorU3r4mjV3eAm_voA",
  authDomain: "cbt-iris.firebaseapp.com",
  projectId: "cbt-iris",
  storageBucket: "cbt-iris.firebasestorage.app",
  messagingSenderId: "303489545196",
  appId: "1:303489545196:web:6b5a811622b636ea0206c9",
  measurementId: "G-4NYZ7HJBFR"
};

const app = initializeApp(firebaseConfig);
let analytics = null;
try {
  analytics = getAnalytics(app);
} catch (e) {
  console.warn("Analytics dilewati:", e.message);
}

const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

window.IrisFirebase = {
  app,
  analytics,
  auth,
  db,
  googleProvider,
  sdk: {
    GoogleAuthProvider,
    signInWithPopup,
    signOut,
    onAuthStateChanged,
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    writeBatch,
    increment,
    serverTimestamp
  }
};

// ============================================================================
// HELPER LAYANAN DATABASE TERPADU (MODULES, QUESTIONS, SESSIONS, REPORTS)
// ============================================================================

export const IrisDB = {
  // 1. Ambil semua modul
  async fetchModules() {
    const snap = await getDocs(collection(db, "modules"));
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  },

  // 2. Simpan / Buat modul baru
  async saveModule(modData) {
    const modId = modData.id || `mod_${Date.now().toString(36)}`;
    const payload = {
      id: modId,
      title: modData.title || "Modul Tanpa Judul",
      type: modData.type || "cbt",
      description: modData.description || "",
      questionCount: Number(modData.questionCount || 0),
      createdAtMs: modData.createdAtMs || Date.now(),
      updated_at: serverTimestamp()
    };
    await setDoc(doc(db, "modules", modId), payload, { merge: true });
    return payload;
  },

  // 3. Ambil semua soal pada modul tertentu (kompatibel moduleId & module_id)
  async fetchQuestionsByModule(moduleId) {
    const colRef = collection(db, "questions");
    // Semua soal baru menyimpan moduleId & module_id. Query kedua (data lama) hanya
    // dijalankan bila yang pertama kosong, supaya jumlah pembacaan Firestore tidak dobel.
    let snap = await getDocs(query(colRef, where("moduleId", "==", moduleId)));
    if (snap.empty) snap = await getDocs(query(colRef, where("module_id", "==", moduleId)));

    const map = new Map();
    snap.docs.forEach(d => map.set(d.id, { id: d.id, ...d.data() }));

    return Array.from(map.values()).sort(
      (a, b) => (a.order ?? a.createdAtMs ?? 999999) - (b.order ?? b.createdAtMs ?? 999999)
    );
  },

  // 4. Simpan batch soal ke Firestore & perbarui questionCount modul
  async saveQuestionsBatch(moduleId, questionsArray) {
    if (!moduleId || !Array.isArray(questionsArray) || questionsArray.length === 0) return;

    const existing = await this.fetchQuestionsByModule(moduleId);
    // Pakai nomor urut tertinggi (bukan jumlah soal) agar tidak bentrok setelah ada soal yang dihapus
    const baseOrder = existing.reduce((mx, q) => Math.max(mx, Number(q.order) || 0), 0);

    // Firestore writeBatch maksimal 500 operasi per batch
    const chunkSize = 400;
    for (let i = 0; i < questionsArray.length; i += chunkSize) {
      const chunk = questionsArray.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      chunk.forEach((q, idx) => {
        const qRef = doc(collection(db, "questions"));
        batch.set(qRef, {
          ...q,
          moduleId,
          module_id: moduleId,
          order: baseOrder + i + idx + 1,
          createdAtMs: Date.now() + i + idx,
          updated_at: serverTimestamp()
        });
      });

      await batch.commit();
    }

    const totalNow = existing.length + questionsArray.length;
    await setDoc(
      doc(db, "modules", moduleId),
      { questionCount: totalNow, updated_at: serverTimestamp() },
      { merge: true }
    );
  },

  // 5. Edit / Perbarui 1 soal
  async updateQuestion(moduleId, questionId, updates) {
    const qRef = doc(db, "questions", questionId);
    await updateDoc(qRef, {
      ...updates,
      moduleId,
      module_id: moduleId,
      updated_at: serverTimestamp()
    });
  },

  // 6. Hapus 1 soal & sinkronkan jumlah soal modul
  async deleteQuestion(moduleId, questionId) {
    await deleteDoc(doc(db, "questions", questionId));
    if (moduleId) {
      const remaining = await this.fetchQuestionsByModule(moduleId);
      await setDoc(
        doc(db, "modules", moduleId),
        { questionCount: remaining.length, updated_at: serverTimestamp() },
        { merge: true }
      );
    }
  },

  // 7. Kirim laporan pengaduan soal
  async submitQuestionReport(reportPayload) {
    const docRef = await addDoc(collection(db, "reports"), {
      ...reportPayload,
      status: "open",
      createdAtMs: Date.now(),
      created_at: serverTimestamp()
    });
    return docRef.id;
  },

  // 8. Ambil semua laporan pengaduan soal (untuk Admin)
  async fetchQuestionReports() {
    const snap = await getDocs(collection(db, "reports"));
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAtMs || b.created_at?.seconds * 1000 || 0) - (a.createdAtMs || a.created_at?.seconds * 1000 || 0));
  },

  // 9. Tandai laporan selesai
  async resolveQuestionReport(reportId) {
    await updateDoc(doc(db, "reports", reportId), {
      status: "resolved",
      resolved_at: serverTimestamp()
    });
  },

  // 10. Simpan sesi latihan user ke Cloud Firestore
  async saveUserSession(uid, sessionId, payload) {
    if (!uid || !sessionId) return;
    await setDoc(doc(db, "users", uid, "sessions", sessionId), {
      ...payload,
      updated_at: serverTimestamp()
    }, { merge: true });
  },

  // 11. Ambil daftar sesi latihan user
  async fetchUserSessions(uid) {
    if (!uid) return [];
    const snap = await getDocs(collection(db, "users", uid, "sessions"));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // 12. Hapus sesi latihan user
  async deleteUserSession(uid, sessionId) {
    if (!uid || !sessionId) return;
    await deleteDoc(doc(db, "users", uid, "sessions", sessionId));
  },

  // 13. Upload gambar ke Cloudinary (Gratis & cepat)
  async uploadPreparatImage(fileOrBlob, fileName, folder = "preparat") {
    const CLOUD_NAME = "sjmtyk3d";
    const UPLOAD_PRESET = "cbt_iris_preset";

    const formData = new FormData();
    formData.append("file", fileOrBlob, fileName);
    formData.append("upload_preset", UPLOAD_PRESET);
    formData.append("folder", `cbt-iris/${folder}`);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, {
      method: "POST",
      body: formData
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error?.message || "Gagal upload foto ke Cloudinary");
    }
    const data = await res.json();
    return data.secure_url;
  }
};

window.IrisDB = IrisDB;
export const IrisFirebase = window.IrisFirebase;
export { app, auth, db };
export default IrisDB;

console.info("[CBT Iris] Firebase SDK v13.4.0 & IrisDB siap digunakan:", firebaseConfig.projectId);