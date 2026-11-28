/* =========================================================
   CBT IRIS — FIREBASE & CLOUDINARY CONFIGURATION (js/firebase-config.js)
   ========================================================= */

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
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
  orderBy,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDummyReplaceWithYourExistingApiKeyIfNeeded", // <-- GANTI dengan API key asli project Anda
  authDomain: "cbt-iris.firebaseapp.com",
  projectId: "cbt-iris",
  storageBucket: "cbt-iris.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:000000000000"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const sdk = {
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
  orderBy,
  writeBatch,
  serverTimestamp
};

window.IrisFirebase = { app, auth, db, sdk };

/* Firestore menolak nilai `undefined`. Helper ini membuangnya dengan aman. */
const clean = obj => JSON.parse(JSON.stringify(obj ?? {}));

const BATCH_CHUNK = 400; // batas Firestore 500 operasi/batch

window.IrisDB = {
  /* ---------------- MODULES ---------------- */
  async fetchModules() {
    const snap = await sdk.getDocs(sdk.collection(db, "modules"));
    const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "id"));
    return list;
  },

  async saveModule(mod) {
    if (!mod || !mod.id) throw new Error("ID modul wajib diisi.");
    const modRef = sdk.doc(db, "modules", mod.id);
    const existing = await sdk.getDoc(modRef);

    const data = {
      title: mod.title || mod.id,
      type: mod.type === "praktikum" ? "praktikum" : "cbt",
      description: mod.description || "",
      updatedAt: sdk.serverTimestamp()
    };
    if (!existing.exists()) {
      data.createdAt = sdk.serverTimestamp();
      data.questionCount = typeof mod.questionCount === "number" ? mod.questionCount : 0;
    } else if (typeof mod.questionCount === "number") {
      data.questionCount = mod.questionCount;
    }
    await sdk.setDoc(modRef, data, { merge: true });
  },

  async updateModule(moduleId, updates) {
    const modRef = sdk.doc(db, "modules", moduleId);
    await sdk.updateDoc(modRef, { ...clean(updates), updatedAt: sdk.serverTimestamp() });
  },

  async deleteModule(moduleId) {
    const colRef = sdk.collection(db, "modules", moduleId, "questions");
    const snap = await sdk.getDocs(colRef);
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += BATCH_CHUNK) {
      const batch = sdk.writeBatch(db);
      docs.slice(i, i + BATCH_CHUNK).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    await sdk.deleteDoc(sdk.doc(db, "modules", moduleId));
  },

  /* ---------------- QUESTIONS ---------------- */
  async fetchQuestionsByModule(moduleId) {
    const colRef = sdk.collection(db, "modules", moduleId, "questions");
    const snap = await sdk.getDocs(colRef);
    // id dokumen SELALU menang atas field "id" di dalam data soal
    const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    list.sort((a, b) => (a.orderIndex ?? 99999) - (b.orderIndex ?? 99999));
    return list;
  },

  async saveQuestionsBatch(moduleId, questionsArray) {
    const arr = Array.isArray(questionsArray) ? questionsArray : [];
    if (arr.length === 0) return;

    const colRef = sdk.collection(db, "modules", moduleId, "questions");
    const existingSnap = await sdk.getDocs(colRef);
    const startIdx = existingSnap.size;

    for (let i = 0; i < arr.length; i += BATCH_CHUNK) {
      const batch = sdk.writeBatch(db);
      arr.slice(i, i + BATCH_CHUNK).forEach((q, j) => {
        const qRef = sdk.doc(colRef);
        const { id: _ignored, ...payload } = clean(q);
        batch.set(qRef, {
          ...payload,
          orderIndex: startIdx + i + j,
          createdAt: sdk.serverTimestamp(),
          updatedAt: sdk.serverTimestamp()
        });
      });
      await batch.commit();
    }

    // set+merge (bukan update) agar tidak error bila dokumen modul belum ada
    await sdk.setDoc(
      sdk.doc(db, "modules", moduleId),
      { questionCount: startIdx + arr.length, updatedAt: sdk.serverTimestamp() },
      { merge: true }
    );
  },

  async updateQuestion(moduleId, questionId, updates) {
    const qRef = sdk.doc(db, "modules", moduleId, "questions", questionId);
    const { id: _ignored, ...payload } = clean(updates);
    await sdk.updateDoc(qRef, {
      ...payload,
      updatedAt: sdk.serverTimestamp()
    });
  },

  async deleteQuestion(moduleId, questionId) {
    const qRef = sdk.doc(db, "modules", moduleId, "questions", questionId);
    await sdk.deleteDoc(qRef);

    const qSnap = await sdk.getDocs(sdk.collection(db, "modules", moduleId, "questions"));
    await sdk.setDoc(
      sdk.doc(db, "modules", moduleId),
      { questionCount: qSnap.size, updatedAt: sdk.serverTimestamp() },
      { merge: true }
    ).catch(() => {});
  },

  /* ---------------- IMAGE UPLOAD (CLOUDINARY) ---------------- */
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
  },

  /* ---------------- USER SESSIONS ---------------- */
  async saveUserSession(uid, sessionId, payload) {
    const sessRef = sdk.doc(db, "users", uid, "sessions", sessionId);
    // tanpa merge: sesi cloud selalu persis sama dengan sesi terbaru di aplikasi
    await sdk.setDoc(sessRef, clean(payload));
  },

  async fetchUserSessions(uid) {
    const colRef = sdk.collection(db, "users", uid, "sessions");
    const snap = await sdk.getDocs(colRef);
    return snap.docs.map(d => ({ ...d.data(), sessionId: d.id }));
  },

  async deleteUserSession(uid, sessionId) {
    const sessRef = sdk.doc(db, "users", uid, "sessions", sessionId);
    await sdk.deleteDoc(sessRef);
  },

  /* ---------------- QUESTION REPORTS ---------------- */
  async submitQuestionReport(reportPayload) {
    await sdk.addDoc(sdk.collection(db, "question_reports"), {
      ...clean(reportPayload),
      status: "open",
      createdAt: sdk.serverTimestamp()
    });
  },

  async fetchQuestionReports() {
    const q = sdk.query(sdk.collection(db, "question_reports"), sdk.orderBy("createdAt", "desc"));
    const snap = await sdk.getDocs(q);
    return snap.docs.map(d => ({ ...d.data(), id: d.id }));
  },

  async resolveQuestionReport(reportId) {
    const repRef = sdk.doc(db, "question_reports", reportId);
    await sdk.updateDoc(repRef, {
      status: "resolved",
      resolvedAt: sdk.serverTimestamp()
    });
  }
};

console.info("[CBT Iris] Firebase SDK terhubung ke project:", firebaseConfig.projectId);
