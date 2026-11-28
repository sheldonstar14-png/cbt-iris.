/* =========================================================
   CBT IRIS — FIREBASE & CLOUDINARY CONFIGURATION (js/firebase-config.js)
   ========================================================= */

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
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
  orderBy,
  writeBatch,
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

window.IrisDB = {
  /* ---------------- MODULES ---------------- */
  async fetchModules() {
    const q = sdk.query(sdk.collection(db, "modules"), sdk.orderBy("title", "asc"));
    const snap = await sdk.getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  async saveModule(mod) {
    const modRef = sdk.doc(db, "modules", mod.id);
    await sdk.setDoc(
      modRef,
      {
        title: mod.title,
        type: mod.type || "cbt",
        description: mod.description || "",
        questionCount: mod.questionCount || 0,
        createdAt: sdk.serverTimestamp(),
        updatedAt: sdk.serverTimestamp()
      },
      { merge: true }
    );
  },

  /* ---------------- QUESTIONS ---------------- */
  async fetchQuestionsByModule(moduleId) {
    const colRef = sdk.collection(db, "modules", moduleId, "questions");
    const snap = await sdk.getDocs(colRef);
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    list.sort((a, b) => (a.orderIndex ?? 99999) - (b.orderIndex ?? 99999));
    return list;
  },

  async saveQuestionsBatch(moduleId, questionsArray) {
    const existingSnap = await sdk.getDocs(sdk.collection(db, "modules", moduleId, "questions"));
    let startIdx = existingSnap.size;

    const batch = sdk.writeBatch(db);
    questionsArray.forEach((q, idx) => {
      const qRef = sdk.doc(sdk.collection(db, "modules", moduleId, "questions"));
      batch.set(qRef, {
        ...q,
        orderIndex: startIdx + idx,
        createdAt: sdk.serverTimestamp(),
        updatedAt: sdk.serverTimestamp()
      });
    });

    const modRef = sdk.doc(db, "modules", moduleId);
    batch.update(modRef, {
      questionCount: startIdx + questionsArray.length,
      updatedAt: sdk.serverTimestamp()
    });

    await batch.commit();
  },

  async updateQuestion(moduleId, questionId, updates) {
    const qRef = sdk.doc(db, "modules", moduleId, "questions", questionId);
    await sdk.updateDoc(qRef, {
      ...updates,
      updatedAt: sdk.serverTimestamp()
    });
  },

  async deleteQuestion(moduleId, questionId) {
    const qRef = sdk.doc(db, "modules", moduleId, "questions", questionId);
    await sdk.deleteDoc(qRef);

    const qSnap = await sdk.getDocs(sdk.collection(db, "modules", moduleId, "questions"));
    const modRef = sdk.doc(db, "modules", moduleId);
    await sdk.updateDoc(modRef, {
      questionCount: qSnap.size,
      updatedAt: sdk.serverTimestamp()
    }).catch(() => {});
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
    await sdk.setDoc(sessRef, payload, { merge: true });
  },

  async fetchUserSessions(uid) {
    const colRef = sdk.collection(db, "users", uid, "sessions");
    const snap = await sdk.getDocs(colRef);
    return snap.docs.map(d => ({ sessionId: d.id, ...d.data() }));
  },

  async deleteUserSession(uid, sessionId) {
    const sessRef = sdk.doc(db, "users", uid, "sessions", sessionId);
    await sdk.deleteDoc(sessRef);
  },

  /* ---------------- QUESTION REPORTS ---------------- */
  async submitQuestionReport(reportPayload) {
    await sdk.addDoc(sdk.collection(db, "question_reports"), {
      ...reportPayload,
      status: "open",
      createdAt: sdk.serverTimestamp()
    });
  },

  async fetchQuestionReports() {
    const q = sdk.query(sdk.collection(db, "question_reports"), sdk.orderBy("createdAt", "desc"));
    const snap = await sdk.getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  async resolveQuestionReport(reportId) {
    const repRef = sdk.doc(db, "question_reports", reportId);
    await sdk.updateDoc(repRef, {
      status: "resolved",
      resolvedAt: sdk.serverTimestamp()
    });
  }
};

export const IrisFirebase = window.IrisFirebase;
export const IrisDB = window.IrisDB;
export { app, auth, db, sdk };
export default window.IrisDB;

console.info("[CBT Iris] Firebase SDK v13.4.0 terhubung ke project:", firebaseConfig.projectId);