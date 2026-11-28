// ============================================================================
// CBT IRIS — FIREBASE CONFIGURATION & SERVICE WRAPPER (SDK v13.4.0)
// ============================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
<<<<<<< HEAD
=======
import { getAnalytics } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";
>>>>>>> parent of 53f2ba4 (Update firebase-config.js)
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
  orderBy,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
<<<<<<< HEAD
=======
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
>>>>>>> parent of 53f2ba4 (Update firebase-config.js)

// Konfigurasi Project Firebase: cbt-iris
const firebaseConfig = {
  apiKey: "AIzaSyD7ODaDCHNj8ve1pjorU3r4mjV3eAm_voA",
  authDomain: "cbt-iris.firebaseapp.com",
  projectId: "cbt-iris",
  storageBucket: "cbt-iris.firebasestorage.app",
  messagingSenderId: "303489545196",
  appId: "1:303489545196:web:6b5a811622b636ea0206c9",
  measurementId: "G-4NYZ7HJBFR"
};

// Inisialisasi Firebase Core & Layanan Utama
const app = initializeApp(firebaseConfig);
let analytics = null;
try {
  analytics = getAnalytics(app);
} catch (e) {
  console.warn("Analytics dilewati:", e.message);
}

const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Ekspos ke window agar dapat diakses lintas modul dengan mudah
window.IrisFirebase = {
  app,
  analytics,
  auth,
  db,
  storage,
  googleProvider,
  sdk: {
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
    orderBy,
    writeBatch,
    serverTimestamp,
    ref,
    uploadBytes,
    getDownloadURL,
    deleteObject
  }
};

<<<<<<< HEAD
export const IrisFirebase = window.IrisFirebase;
export const IrisDB = window.IrisDB;
export { app, auth, db, sdk };
export default window.IrisDB;

console.info("[CBT Iris] Firebase SDK v13.4.0 terhubung ke project:", firebaseConfig.projectId);
=======
// ============================================================================
// HELPER LAYANAN DATABASE (MODULES, QUESTIONS, CHEATSHEETS, REPORTS, PROGRESS)
// ============================================================================

export const IrisDB = {
  // 1. Ambil semua modul mata kuliah/blok yang tersedia
  async fetchModules() {
    const snap = await getDocs(collection(db, "modules"));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // 2. Ambil semua soal berdasarkan moduleId
  async fetchQuestionsByModule(moduleId) {
    const q = query(collection(db, "questions"), where("module_id", "==", moduleId));
    const snap = await getDocs(q);
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    // Urutkan berdasarkan nomor urut (order) jika ada, lalu id
    return list.sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));
  },

  // 3. Ambil Cheat Sheet per modul (atau semua modul)
  async fetchCheatsheets(moduleId = null) {
    const colRef = collection(db, "cheatsheets");
    const snap = moduleId
      ? await getDocs(query(colRef, where("module_id", "==", moduleId)))
      : await getDocs(colRef);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // 4. Kirim Laporan Pengaduan Soal (Gambar hilang, kunci salah, dll.)
  async submitQuestionReport(reportPayload) {
    const docRef = await addDoc(collection(db, "reports"), {
      ...reportPayload,
      status: "open",
      created_at: serverTimestamp()
    });
    return docRef.id;
  },

  // 5. Ambil Semua Laporan Pengaduan (untuk Panel Admin)
  async fetchReports(statusFilter = "all") {
    const colRef = collection(db, "reports");
    const snap = statusFilter !== "all"
      ? await getDocs(query(colRef, where("status", "==", statusFilter)))
      : await getDocs(colRef);
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0));
  },

  // 6. Simpan Progres Latihan User ke Cloud Firestore
  async saveUserProgress(uid, progressData) {
    if (!uid) return;
    const refDoc = doc(db, "users", uid, "progress", "main");
    await setDoc(refDoc, {
      ...progressData,
      updated_at: serverTimestamp()
    }, { merge: true });
  },

  // 7. Muat Progres Latihan User dari Cloud Firestore
  async loadUserProgress(uid) {
    if (!uid) return null;
    const refDoc = doc(db, "users", uid, "progress", "main");
    const snap = await getDoc(refDoc);
    return snap.exists() ? snap.data() : null;
  },

  // 8. Upload Gambar Preparat ke Firebase Storage & Dapatkan URL Publik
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
console.log("✅ [CBT Iris] Firebase SDK v13.4.0 terhubung ke project:", firebaseConfig.projectId);
>>>>>>> parent of 53f2ba4 (Update firebase-config.js)// ============================================================================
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
  orderBy,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";

// Konfigurasi Project Firebase: cbt-iris
const firebaseConfig = {
  apiKey: "AIzaSyD7ODaDCHNj8ve1pjorU3r4mjV3eAm_voA",
  authDomain: "cbt-iris.firebaseapp.com",
  projectId: "cbt-iris",
  storageBucket: "cbt-iris.firebasestorage.app",
  messagingSenderId: "303489545196",
  appId: "1:303489545196:web:6b5a811622b636ea0206c9",
  measurementId: "G-4NYZ7HJBFR"
};

// Inisialisasi Firebase Core & Layanan Utama
const app = initializeApp(firebaseConfig);
let analytics = null;
try {
  analytics = getAnalytics(app);
} catch (e) {
  console.warn("Analytics dilewati:", e.message);
}

const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Ekspos ke window agar dapat diakses lintas modul dengan mudah
window.IrisFirebase = {
  app,
  analytics,
  auth,
  db,
  storage,
  googleProvider,
  sdk: {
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
    orderBy,
    writeBatch,
    serverTimestamp,
    ref,
    uploadBytes,
    getDownloadURL,
    deleteObject
  }
};

// ============================================================================
// HELPER LAYANAN DATABASE (MODULES, QUESTIONS, CHEATSHEETS, REPORTS, PROGRESS)
// ============================================================================

export const IrisDB = {
  // 1. Ambil semua modul mata kuliah/blok yang tersedia
  async fetchModules() {
    const snap = await getDocs(collection(db, "modules"));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // 2. Ambil semua soal berdasarkan moduleId
  async fetchQuestionsByModule(moduleId) {
    const q = query(collection(db, "questions"), where("module_id", "==", moduleId));
    const snap = await getDocs(q);
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    // Urutkan berdasarkan nomor urut (order) jika ada, lalu id
    return list.sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));
  },

  // 3. Ambil Cheat Sheet per modul (atau semua modul)
  async fetchCheatsheets(moduleId = null) {
    const colRef = collection(db, "cheatsheets");
    const snap = moduleId
      ? await getDocs(query(colRef, where("module_id", "==", moduleId)))
      : await getDocs(colRef);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // 4. Kirim Laporan Pengaduan Soal (Gambar hilang, kunci salah, dll.)
  async submitQuestionReport(reportPayload) {
    const docRef = await addDoc(collection(db, "reports"), {
      ...reportPayload,
      status: "open",
      created_at: serverTimestamp()
    });
    return docRef.id;
  },

  // 5. Ambil Semua Laporan Pengaduan (untuk Panel Admin)
  async fetchReports(statusFilter = "all") {
    const colRef = collection(db, "reports");
    const snap = statusFilter !== "all"
      ? await getDocs(query(colRef, where("status", "==", statusFilter)))
      : await getDocs(colRef);
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0));
  },

  // 6. Simpan Progres Latihan User ke Cloud Firestore
  async saveUserProgress(uid, progressData) {
    if (!uid) return;
    const refDoc = doc(db, "users", uid, "progress", "main");
    await setDoc(refDoc, {
      ...progressData,
      updated_at: serverTimestamp()
    }, { merge: true });
  },

  // 7. Muat Progres Latihan User dari Cloud Firestore
  async loadUserProgress(uid) {
    if (!uid) return null;
    const refDoc = doc(db, "users", uid, "progress", "main");
    const snap = await getDoc(refDoc);
    return snap.exists() ? snap.data() : null;
  },

  // 8. Upload Gambar Preparat ke Firebase Storage & Dapatkan URL Publik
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
console.log("✅ [CBT Iris] Firebase SDK v13.4.0 terhubung ke project:", firebaseConfig.projectId);