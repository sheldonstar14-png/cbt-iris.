// ============================================================================
// CBT IRIS — FIREBASE INIT & LAYANAN DATABASE (IrisDB)
// Konfigurasi ada di js/site-config.js. Tidak ada email/admin yang ditulis di kode.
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
import { SITE_CONFIG } from "./site-config.js";

const app = initializeApp(SITE_CONFIG.firebase);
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
  sdk: { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged }
};

// ---------------------------------------------------------------------------
// HELPER INTERNAL
// ---------------------------------------------------------------------------
const CHUNK = 400; // writeBatch maksimal 500 operasi
const lc = s => String(s || "").trim().toLowerCase();
const plain = obj => JSON.parse(JSON.stringify(obj ?? {})); // buang undefined (ditolak Firestore)
const stripPrivate = obj => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !k.startsWith("_")));
const toData = d => {
  const { updated_at, created_at, resolved_at, ...rest } = d.data(); // buang Timestamp agar aman di-cache
  return { id: d.id, ...rest };
};
const byOrder = (a, b) => (a.order ?? a.createdAtMs ?? 999999) - (b.order ?? b.createdAtMs ?? 999999);

export const IrisDB = {
  /* ===================== MODUL ===================== */
  async fetchModules() {
    const snap = await getDocs(collection(db, "modules"));
    return snap.docs.map(toData).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  },

  // Baca satu dokumen modul saja (1 pembacaan) untuk cek versi terbaru sebelum memakai cache soal
  async fetchModule(id) {
    const snap = await getDoc(doc(db, "modules", id));
    return snap.exists() ? toData(snap) : null;
  },

  async saveModule(m) {
    const id = m.id || `mod_${Date.now().toString(36)}`;
    const payload = {
      id,
      title: m.title || "Modul Tanpa Judul",
      type: m.type || "cbt",
      description: m.description || "",
      status: m.status || "active", // active | archived | draft
      questionCount: Number(m.questionCount || 0),
      version: 1,
      createdAtMs: m.createdAtMs || Date.now(),
      updated_at: serverTimestamp()
    };
    await setDoc(doc(db, "modules", id), payload, { merge: true });
    return payload;
  },

  async updateModule(id, patch) {
    await setDoc(doc(db, "modules", id), { ...plain(patch), version: increment(1), updated_at: serverTimestamp() }, { merge: true });
  },

  /** Urutan tampil topik di halaman mahasiswa (tidak mengubah soal, tidak menaikkan versi/cache). */
  async setTopicOrder(id, topicOrder) {
    await setDoc(doc(db, "modules", id), { topicOrder: plain(topicOrder) }, { merge: true });
  },

  async deleteModule(id) {
    const qs = await this.fetchQuestionsByModule(id);
    for (let i = 0; i < qs.length; i += CHUNK) {
      const batch = writeBatch(db);
      qs.slice(i, i + CHUNK).forEach(q => batch.delete(doc(db, "questions", q.id)));
      await batch.commit();
    }
    await deleteDoc(doc(db, "modules", id));
  },

  // Naikkan versi modul → cache di perangkat pengguna otomatis kedaluwarsa
  async recountModule(id) {
    const qs = await this.fetchQuestionsByModule(id);
    const count = qs.filter(q => !q.archived).length;
    await setDoc(doc(db, "modules", id), { questionCount: count, version: increment(1), updated_at: serverTimestamp() }, { merge: true });
    return count;
  },

  /* ===================== SOAL ===================== */
  async fetchQuestionsByModule(moduleId) {
    const colRef = collection(db, "questions");
    // Soal baru menyimpan moduleId & module_id. Query data lama hanya jika yang pertama kosong.
    let snap = await getDocs(query(colRef, where("moduleId", "==", moduleId)));
    if (snap.empty) snap = await getDocs(query(colRef, where("module_id", "==", moduleId)));
    return snap.docs.map(toData).sort(byOrder);
  },

  async saveQuestionsBatch(moduleId, questions, user) {
    if (!moduleId || !Array.isArray(questions) || questions.length === 0) return 0;
    const existing = await this.fetchQuestionsByModule(moduleId);
    const baseOrder = existing.reduce((mx, q) => Math.max(mx, Number(q.order) || 0), 0);

    for (let i = 0; i < questions.length; i += CHUNK) {
      const batch = writeBatch(db);
      questions.slice(i, i + CHUNK).forEach((q, idx) => {
        batch.set(doc(collection(db, "questions")), {
          ...plain(stripPrivate(q)),
          moduleId,
          module_id: moduleId,
          archived: false,
          order: baseOrder + i + idx + 1,
          createdAtMs: Date.now() + i + idx,
          createdBy: lc(user?.email),
          updated_at: serverTimestamp()
        });
      });
      await batch.commit();
    }
    await this.recountModule(moduleId);
    return questions.length;
  },

  // Simpan perubahan + catat riwayat (siapa, kapan, field apa, nilai sebelumnya)
  async updateQuestion(moduleId, questionId, updates, { user, before } = {}) {
    const changed = Object.keys(updates).filter(k => JSON.stringify(updates[k] ?? "") !== JSON.stringify(before?.[k] ?? ""));
    const batch = writeBatch(db);
    batch.update(doc(db, "questions", questionId), {
      ...plain(updates),
      moduleId,
      module_id: moduleId,
      updatedBy: lc(user?.email),
      updatedAtMs: Date.now(),
      updated_at: serverTimestamp()
    });
    if (changed.length > 0) {
      const snapshot = {};
      changed.forEach(k => (snapshot[k] = before?.[k] ?? null));
      batch.set(doc(collection(db, "questions", questionId, "history")), {
        by: lc(user?.email),
        atMs: Date.now(),
        changed,
        before: plain(snapshot)
      });
    }
    await batch.commit();
    await setDoc(doc(db, "modules", moduleId), { version: increment(1), updated_at: serverTimestamp() }, { merge: true });
  },

  async fetchQuestionHistory(questionId) {
    const snap = await getDocs(collection(db, "questions", questionId, "history"));
    return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
  },

  // Soft-delete: soal disembunyikan dari pengguna tapi tetap tersimpan
  async setQuestionArchived(moduleId, questionId, archived, user) {
    await updateDoc(doc(db, "questions", questionId), {
      archived: Boolean(archived),
      updatedBy: lc(user?.email),
      updatedAtMs: Date.now(),
      updated_at: serverTimestamp()
    });
    await this.recountModule(moduleId);
  },

  async deleteQuestion(moduleId, questionId) {
    await deleteDoc(doc(db, "questions", questionId));
    if (moduleId) await this.recountModule(moduleId);
  },

  async exportModule(moduleId) {
    const [modSnap, questions] = await Promise.all([getDoc(doc(db, "modules", moduleId)), this.fetchQuestionsByModule(moduleId)]);
    return { module: modSnap.exists() ? toData(modSnap) : { id: moduleId }, questions };
  },

  /* ===================== PENGELOLAAN MASSAL ===================== */
  // Simpan urutan baru (array id soal berurutan). Hanya menulis dokumen yang nomornya berubah.
  async reorderQuestions(moduleId, orderedIds, currentList) {
    const before = new Map((currentList || []).map(q => [q.id, q.order]));
    const changed = orderedIds.map((id, i) => ({ id, order: i + 1 })).filter(x => before.get(x.id) !== x.order);
    for (let i = 0; i < changed.length; i += CHUNK) {
      const batch = writeBatch(db);
      changed.slice(i, i + CHUNK).forEach(x => batch.update(doc(db, "questions", x.id), { order: x.order }));
      await batch.commit();
    }
    if (changed.length) await setDoc(doc(db, "modules", moduleId), { version: increment(1), updated_at: serverTimestamp() }, { merge: true });
    return changed.length;
  },

  // Ubah beberapa field sekaligus pada banyak soal (mis. topik, arsip)
  async bulkUpdateQuestions(moduleId, ids, patch, user) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const batch = writeBatch(db);
      ids.slice(i, i + CHUNK).forEach(id =>
        batch.update(doc(db, "questions", id), { ...plain(patch), updatedBy: lc(user?.email), updatedAtMs: Date.now(), updated_at: serverTimestamp() })
      );
      await batch.commit();
    }
    await this.recountModule(moduleId);
  },

  async bulkDeleteQuestions(moduleId, ids) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const batch = writeBatch(db);
      ids.slice(i, i + CHUNK).forEach(id => batch.delete(doc(db, "questions", id)));
      await batch.commit();
    }
    await this.recountModule(moduleId);
  },

  // Pindahkan soal ke modul lain (ditaruh di akhir urutan modul tujuan)
  async moveQuestions(fromModuleId, toModuleId, ids, user) {
    if (!toModuleId || fromModuleId === toModuleId) return 0;
    const target = await this.fetchQuestionsByModule(toModuleId);
    let order = target.reduce((mx, q) => Math.max(mx, Number(q.order) || 0), 0);
    for (let i = 0; i < ids.length; i += CHUNK) {
      const batch = writeBatch(db);
      ids.slice(i, i + CHUNK).forEach(id =>
        batch.update(doc(db, "questions", id), {
          moduleId: toModuleId,
          module_id: toModuleId,
          order: ++order,
          updatedBy: lc(user?.email),
          updatedAtMs: Date.now(),
          updated_at: serverTimestamp()
        })
      );
      await batch.commit();
    }
    await this.recountModule(fromModuleId);
    await this.recountModule(toModuleId);
    return ids.length;
  },

  // Gabungkan seluruh soal (termasuk yang diarsipkan) satu modul ke modul lain.
  // Urutan soal asal dipertahankan dan ditaruh di akhir modul tujuan; urutan topik asal ikut ditambahkan.
  async mergeModules(fromId, toId, user, { deleteSource = false } = {}) {
    if (!fromId || !toId || fromId === toId) throw new Error("Pilih dua modul yang berbeda.");
    const [from, to] = await Promise.all([getDoc(doc(db, "modules", fromId)), getDoc(doc(db, "modules", toId))]);
    if (!from.exists() || !to.exists()) throw new Error("Modul tidak ditemukan.");
    const fm = toData(from), tm = toData(to);
    const qs = await this.fetchQuestionsByModule(fromId); // sudah terurut
    const moved = qs.length ? await this.moveQuestions(fromId, toId, qs.map(q => q.id), user) : 0;
    // gabungkan urutan topik: urutan modul tujuan dulu, topik baru dari modul asal menyusul
    const order = [...(tm.topicOrder || [])];
    const seen = new Set(order);
    const add = t => { if (t && !seen.has(t)) { seen.add(t); order.push(t); } };
    (fm.topicOrder || []).forEach(add);
    qs.forEach(q => add((q.topic || "Umum").trim()));
    const all = await this.fetchQuestionsByModule(toId);
    const existing = new Set(all.map(q => (q.topic || "Umum").trim()));
    await this.setTopicOrder(toId, order.filter(t => existing.has(t)));
    let deleted = false;
    if (deleteSource) {
      const left = await this.fetchQuestionsByModule(fromId);
      if (left.length === 0) { await deleteDoc(doc(db, "modules", fromId)); deleted = true; }
    }
    return { moved, deleted };
  },

  // Ganti nama / gabungkan topik (submodul) untuk seluruh soal di satu modul
  async renameTopic(moduleId, fromTopic, toTopic, user) {
    const qs = (await this.fetchQuestionsByModule(moduleId)).filter(q => (q.topic || "Umum").trim() === fromTopic);
    await this.bulkUpdateQuestions(moduleId, qs.map(q => q.id), { topic: toTopic }, user);
    return qs.length;
  },

  // Gandakan satu soal (salinan ditaruh tepat setelah aslinya)
  async duplicateQuestion(moduleId, q, user) {
    const { id, updated_at, created_at, ...rest } = q;
    const ref = doc(collection(db, "questions"));
    await setDoc(ref, {
      ...plain(rest),
      moduleId,
      module_id: moduleId,
      archived: false,
      order: (Number(q.order) || 0) + 0.5,
      createdAtMs: Date.now(),
      createdBy: lc(user?.email),
      updated_at: serverTimestamp()
    });
    await this.recountModule(moduleId);
    return ref.id;
  },

  /* ===================== USULAN KONTRIBUTOR ===================== */
  async submitProposals(moduleId, moduleTitle, questions, user) {
    for (let i = 0; i < questions.length; i += CHUNK) {
      const batch = writeBatch(db);
      questions.slice(i, i + CHUNK).forEach(q => {
        batch.set(doc(collection(db, "proposals")), {
          ...plain(stripPrivate(q)),
          moduleId,
          moduleTitle: moduleTitle || "",
          proposedBy: lc(user?.email),
          proposedByName: user?.displayName || "",
          status: "pending",
          createdAtMs: Date.now()
        });
      });
      await batch.commit();
    }
    return questions.length;
  },

  async fetchProposals() {
    const snap = await getDocs(collection(db, "proposals"));
    return snap.docs.map(toData).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  },

  async fetchMyProposals(email) {
    const snap = await getDocs(query(collection(db, "proposals"), where("proposedBy", "==", lc(email))));
    return snap.docs.map(toData).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  },

  async approveProposal(p, user) {
    const { id, moduleTitle, proposedBy, proposedByName, status, createdAtMs, reason, reviewedBy, ...q } = p;
    const batch = writeBatch(db);
    batch.set(doc(collection(db, "questions")), {
      ...plain(q),
      moduleId: p.moduleId,
      module_id: p.moduleId,
      archived: false,
      order: Date.now(),
      createdAtMs: Date.now(),
      createdBy: proposedBy || "",
      approvedBy: lc(user?.email),
      updated_at: serverTimestamp()
    });
    batch.delete(doc(db, "proposals", id));
    await batch.commit();
    await this.recountModule(p.moduleId);
  },

  async rejectProposal(id, reason, user) {
    await updateDoc(doc(db, "proposals", id), { status: "rejected", reason: String(reason || ""), reviewedBy: lc(user?.email) });
  },

  async deleteProposal(id) {
    await deleteDoc(doc(db, "proposals", id));
  },

  /* ===================== PENGADUAN ===================== */
  async submitQuestionReport(payload) {
    const ref = await addDoc(collection(db, "reports"), {
      ...plain(payload),
      status: "open",
      notified: false, // dibaca oleh Apps Script notifikasi
      createdAtMs: Date.now(),
      created_at: serverTimestamp()
    });
    return ref.id;
  },

  async fetchQuestionReports() {
    const snap = await getDocs(collection(db, "reports"));
    return snap.docs.map(toData).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  },

  // Selesai: laporan TIDAK dihapus, hanya ditandai (riwayat tetap ada di tab "Selesai"). Siapa yang menyelesaikan dicatat untuk admin.
  async resolveReports(ids, user) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const batch = writeBatch(db);
      ids.slice(i, i + CHUNK).forEach(id =>
        batch.update(doc(db, "reports", id), { status: "resolved", resolved_at: serverTimestamp(), resolvedAtMs: Date.now(), resolvedBy: lc(user?.email) }));
      await batch.commit();
    }
  },

  async reopenReports(ids) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const batch = writeBatch(db);
      ids.slice(i, i + CHUNK).forEach(id => batch.update(doc(db, "reports", id), { status: "open", reopenedAtMs: Date.now() }));
      await batch.commit();
    }
  },

  /* ===================== PERAN (roles/{email}) ===================== */
  async getRole(email) {
    if (!email) return null;
    try {
      const snap = await getDoc(doc(db, "roles", lc(email)));
      return snap.exists() ? { email: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  },

  async listRoles() {
    const snap = await getDocs(collection(db, "roles"));
    return snap.docs.map(d => ({ email: d.id, ...d.data() })).sort((a, b) => String(a.role).localeCompare(String(b.role)) || a.email.localeCompare(b.email));
  },

  async setRole(email, { role, name }, by) {
    await setDoc(doc(db, "roles", lc(email)), { role, name: name || "", addedBy: lc(by?.email), addedAtMs: Date.now() }, { merge: true });
  },

  async removeRole(email) {
    await deleteDoc(doc(db, "roles", lc(email)));
  },

  /* ===================== PENGATURAN ===================== */
  async isInitialized() {
    try {
      return (await getDoc(doc(db, "settings", "public"))).exists();
    } catch {
      return false;
    }
  },

  async getPublicSettings() {
    try {
      const s = await getDoc(doc(db, "settings", "public"));
      return s.exists() ? s.data() : {};
    } catch {
      return {};
    }
  },

  async savePublicSettings(patch) {
    await setDoc(doc(db, "settings", "public"), { ...plain(patch), updated_at: serverTimestamp() }, { merge: true });
  },

  async getPrivateSettings() {
    try {
      const s = await getDoc(doc(db, "settings", "private"));
      return s.exists() ? s.data() : {};
    } catch {
      return {};
    }
  },

  async savePrivateSettings(patch) {
    await setDoc(doc(db, "settings", "private"), { ...plain(patch), updated_at: serverTimestamp() }, { merge: true });
  },

  // Dipakai setup.html: pengguna pertama menjadi owner (hanya diizinkan bila belum diinisialisasi)
  async claimOwnership(user) {
    const email = lc(user?.email);
    const batch = writeBatch(db);
    batch.set(doc(db, "roles", email), { role: "owner", name: user?.displayName || "", addedAtMs: Date.now() });
    batch.set(doc(db, "settings", "public"), {
      initialized: true,
      siteName: SITE_CONFIG.defaultSiteName,
      announcement: { enabled: false, text: "" },
      createdBy: email
    });
    await batch.commit();
  },

  /* ===================== SESI LATIHAN PENGGUNA ===================== */
  async saveUserSession(uid, sessionId, payload) {
    if (!uid || !sessionId) return;
    await setDoc(doc(db, "users", uid, "sessions", sessionId), { ...payload, updated_at: serverTimestamp() }, { merge: true });
  },

  async fetchUserSessions(uid) {
    if (!uid) return [];
    const snap = await getDocs(collection(db, "users", uid, "sessions"));
    return snap.docs.map(toData);
  },

  async deleteUserSession(uid, sessionId) {
    if (!uid || !sessionId) return;
    await deleteDoc(doc(db, "users", uid, "sessions", sessionId));
  },

  /* ===================== UPLOAD GAMBAR (CLOUDINARY) ===================== */
  async uploadPreparatImage(fileOrBlob, fileName, folder = "preparat") {
    const { cloudName, uploadPreset, baseFolder } = SITE_CONFIG.cloudinary;
    const formData = new FormData();
    formData.append("file", fileOrBlob, fileName);
    formData.append("upload_preset", uploadPreset);
    formData.append("folder", `${baseFolder || "cbt-iris"}/${folder}`);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, { method: "POST", body: formData });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || "Gagal upload foto ke Cloudinary");
    }
    return (await res.json()).secure_url;
  }
};

window.IrisDB = IrisDB;
export const IrisFirebase = window.IrisFirebase;
export { app, auth, db, SITE_CONFIG };
export default IrisDB;

console.info("[CBT Iris] Firebase & IrisDB siap:", SITE_CONFIG.firebase.projectId);
