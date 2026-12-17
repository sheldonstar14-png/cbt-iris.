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
  serverTimestamp,
  onSnapshot,
  deleteField
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import { SITE_CONFIG } from "./site-config.js";
import { chunkQuestions, joinParts, catalogEntry, byModuleOrder, planPublish, sameCatalog, partId } from "./bundle.js";

const app = initializeApp(SITE_CONFIG.firebase);

// App Check (opsional): hanya web asli yang boleh memakai Firestore → skrip iseng tidak bisa menghabiskan kuota.
// Aktif bila SITE_CONFIG.appCheckSiteKey diisi (kunci reCAPTCHA v3). Penegakan diatur di Firebase Console.
if (SITE_CONFIG.appCheckSiteKey) {
  try {
    initializeAppCheck(app, { provider: new ReCaptchaV3Provider(SITE_CONFIG.appCheckSiteKey), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    console.warn("App Check dilewati:", e.message);
  }
}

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
    return snap.docs.map(toData).sort(byModuleOrder);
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
      ...(m.order !== undefined ? { order: Number(m.order) } : {}),
      updated_at: serverTimestamp()
    };
    await setDoc(doc(db, "modules", id), payload, { merge: true });
    return payload;
  },

  async updateModule(id, patch) {
    await setDoc(doc(db, "modules", id), { ...plain(patch), version: increment(1), updated_at: serverTimestamp() }, { merge: true });
  },

  /** Ubah data modul yang TIDAK memengaruhi isi soal (judul, status, mata kuliah, ikon…): tanpa menaikkan versi,
   *  jadi cache soal di perangkat mahasiswa tidak dibuang dan bundel tidak dibuat ulang. */
  async updateModuleMeta(id, patch) {
    await setDoc(doc(db, "modules", id), { ...plain(patch), updated_at: serverTimestamp() }, { merge: true });
  },

  /** Simpan urutan tampil modul (array id berurutan) */
  async setModuleOrder(orderedIds) {
    for (let i = 0; i < orderedIds.length; i += CHUNK) {
      const batch = writeBatch(db);
      orderedIds.slice(i, i + CHUNK).forEach((id, k) => batch.set(doc(db, "modules", id), { order: i + k + 1 }, { merge: true }));
      await batch.commit();
    }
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

  /**
   * Admin membalas laporan dari pelapor yang mencentang "ingin dapat balasan".
   * 2 penulisan: catatan balasan di laporan (+ ditandai selesai) dan kotak masuk pelapor inbox/{uid}.
   * status: "fixed" (sudah diperbaiki) | "correct" (kunci sudah benar) | "invalid" (tidak dapat diproses)
   */
  async replyToReport(report, { status, message }, user) {
    const now = Date.now();
    const by = lc(user?.email);
    const batch = writeBatch(db);
    batch.update(doc(db, "reports", report.id), {
      replyStatus: status, replyMessage: message, repliedAtMs: now, repliedBy: by,
      status: "resolved", resolvedAtMs: now, resolvedBy: by, resolved_at: serverTimestamp()
    });
    if (report.reporterUid) {
      batch.set(doc(db, "inbox", report.reporterUid), {
        r: { [report.id]: {
          status, message,
          questionId: report.questionId || "", moduleTitle: report.moduleTitle || "",
          questionPreview: String(report.questionPreview || "").slice(0, 200), category: report.category || "",
          repliedAtMs: now
        } },
        updatedAtMs: now
      }, { merge: true });
    }
    await batch.commit();
  },

  /** Kotak masuk balasan milik pengguna: 1 pembacaan */
  async fetchInbox(uid) {
    if (!uid) return {};
    const s = await getDoc(doc(db, "inbox", uid));
    return s.exists() ? s.data().r || {} : {};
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

  /** 1 pembacaan: nama situs, pengumuman, konfigurasi CMS (cms) dan katalog modul (catalog) */
  async getPublicSettings() {
    try {
      const s = await getDoc(doc(db, "settings", "public"));
      if (!s.exists()) return {};
      const { updated_at, ...rest } = s.data();
      return rest;
    } catch {
      return {};
    }
  },

  /**
   * Dengarkan perubahan settings/public secara realtime (katalog modul + CMS).
   * Biaya: 1 pembacaan saat mulai + 1 pembacaan setiap kali dokumen berubah (mis. admin menerbitkan perbaikan soal).
   * Jauh lebih hemat daripada mengecek berkala. Mengembalikan fungsi untuk berhenti mendengarkan.
   */
  watchPublicSettings(onData) {
    return onSnapshot(
      doc(db, "settings", "public"),
      snap => {
        if (!snap.exists()) return;
        const { updated_at, ...rest } = snap.data();
        onData(rest);
      },
      err => console.warn("Listener pengaturan terputus:", err.message)
    );
  },

  /** Simpan konfigurasi CMS (tampilan + isi halaman). siteName & announcement ikut disinkronkan untuk kompatibilitas. */
  async saveCms(cms, announcement) {
    const patch = { cms: plain(cms), cmsAtMs: Date.now(), siteName: cms?.brand?.siteName || SITE_CONFIG.defaultSiteName };
    if (announcement) patch.announcement = plain(announcement);
    await setDoc(doc(db, "settings", "public"), { ...patch, updated_at: serverTimestamp() }, { merge: true });
    return patch.cmsAtMs;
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

  /* ===================== KATALOG & BUNDEL (hemat pembacaan Firestore) ===================== */
  /** Mahasiswa: ambil soal 1 modul dari bundel (1–3 pembacaan). Mengembalikan { version, questions } atau null. */
  async fetchBundle(entry) {
    const n = Number(entry?.bundleParts || 0);
    if (!n) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const snaps = await Promise.all(Array.from({ length: n }, (_, i) => getDoc(doc(db, "bundles", partId(entry.id, i)))));
      const joined = joinParts(snaps.map(s => (s.exists() ? s.data() : null)), n);
      if (joined) return joined;
    }
    return null; // bagian hilang / sedang diterbitkan → pemanggil jatuh ke jalur lama
  },

  async _writeBundle(moduleId, version, questions, oldParts) {
    const jsons = chunkQuestions(questions);
    for (let i = 0; i < jsons.length; i++) {
      await setDoc(doc(db, "bundles", partId(moduleId, i)), { moduleId, i, n: jsons.length, version: version ?? null, count: questions.length, json: jsons[i], updatedAtMs: Date.now() });
    }
    await this._deleteBundleParts(moduleId, oldParts, jsons.length);
    return jsons.length;
  },

  async _deleteBundleParts(moduleId, oldParts, fromIndex = 0) {
    for (let i = fromIndex; i < (oldParts || 0); i++) {
      try { await deleteDoc(doc(db, "bundles", partId(moduleId, i))); } catch { /* sudah tidak ada */ }
    }
  },

  /**
   * Admin: terbitkan katalog modul + bundel soal. Hanya modul yang versinya berubah yang dibundel ulang.
   * @param {{ force?: boolean, modules?: object[] }} opts  modules = daftar modul yang sudah dibaca (hemat pembacaan)
   */
  async publishCatalog({ force = false, modules } = {}) {
    const mods = modules || (await this.fetchModules());
    const pubSnap = await getDoc(doc(db, "settings", "public"));
    const pub = pubSnap.exists() ? pubSnap.data() : {};
    const oldCatalog = Array.isArray(pub.catalog) ? pub.catalog : [];
    const plan = planPublish(mods, oldCatalog, { force });
    const prevById = new Map(oldCatalog.map(e => [e.id, e]));
    const entries = [];
    let rebuilt = 0;
    for (const m of mods.filter(x => ["active", "upcoming"].includes(x.status || "active")).sort(byModuleOrder)) {
      let parts = prevById.get(m.id)?.bundleParts || 0;
      if (plan.rebuild.includes(m.id)) {
        const qs = (await this.fetchQuestionsByModule(m.id)).filter(q => !q.archived);
        parts = await this._writeBundle(m.id, m.version ?? null, qs, parts);
        rebuilt++;
      }
      entries.push(catalogEntry(m, parts));
    }
    for (const id of plan.drop) await this._deleteBundleParts(id, prevById.get(id)?.bundleParts || 0);
    const changed = force || rebuilt > 0 || plan.drop.length > 0 || !sameCatalog(entries, oldCatalog);
    if (changed) await setDoc(doc(db, "settings", "public"), { catalog: entries, catalogAtMs: Date.now(), updated_at: serverTimestamp() }, { merge: true });
    return { rebuilt, total: entries.length, changed };
  },

  /* ===================== STATISTIK PER SOAL ===================== */
  // stats/{moduleId} = { q: { [questionId]: { n, c, p, A, B, C, D, E } }, updatedAtMs }
  //   n = jumlah jawaban, c = benar, p = sebagian benar, A..E = berapa kali opsi itu dipilih.
  // Dikirim SEKALI saat sesi selesai (1 penulisan untuk semua soal di sesi itu), memakai increment
  // sehingga banyak mahasiswa bisa mengirim bersamaan tanpa saling menimpa.
  async recordSessionStats(moduleId, entries) {
    if (!moduleId || !entries || !entries.length) return;
    const q = {};
    entries.forEach(({ id, status, selected }) => {
      if (!id) return;
      const row = { n: increment(1) };
      if (status === "correct") row.c = increment(1);
      else if (status === "partial") row.p = increment(1);
      (selected || []).forEach(L => { if (/^[A-E]$/.test(L)) row[L] = increment(1); });
      q[id] = row;
    });
    await setDoc(doc(db, "stats", moduleId), { q, updatedAtMs: Date.now() }, { merge: true });
  },

  /** Panel admin: 1 pembacaan per modul */
  async fetchModuleStats(moduleId) {
    if (!moduleId) return {};
    const s = await getDoc(doc(db, "stats", moduleId));
    return s.exists() ? s.data().q || {} : {};
  },

  /** Hapus statistik satu soal (dipakai saat kunci/opsi diubah supaya angka lama tidak menyesatkan) */
  async resetQuestionStats(moduleId, questionId) {
    if (!moduleId || !questionId) return;
    await setDoc(doc(db, "stats", moduleId), { q: { [questionId]: deleteField() }, updatedAtMs: Date.now() }, { merge: true });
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

// ---------------------------------------------------------------------------
// PENERBITAN OTOMATIS (hanya aktif di panel admin: IrisDB.autoPublish = true)
// Setiap perubahan modul/soal menjadwalkan publishCatalog() 3,5 detik kemudian (digabung bila beruntun).
// ---------------------------------------------------------------------------
const MUTATORS = [
  "saveModule", "updateModule", "updateModuleMeta", "setModuleOrder", "setTopicOrder", "deleteModule", "recountModule",
  "saveQuestionsBatch", "updateQuestion", "setQuestionArchived", "deleteQuestion", "reorderQuestions", "bulkUpdateQuestions",
  "bulkDeleteQuestions", "moveQuestions", "mergeModules", "renameTopic", "duplicateQuestion", "approveProposal"
];
let publishTimer = null;
let publishRunning = null;
let publishAgain = false;
const emitPublish = (state, info = {}) => window.dispatchEvent(new CustomEvent("iris-publish", { detail: { state, ...info } }));

function explainPublishError(err) {
  const c = String(err?.code || ""), m = String(err?.message || "");
  if (/permission-denied/.test(c) || /permission/i.test(m)) return "Ditolak aturan Firestore. Deploy firestore.rules terbaru (aturan koleksi bundles): firebase deploy --only firestore:rules, lalu muat ulang panel.";
  if (/resource-exhausted/.test(c) || /quota/i.test(m)) return "Kuota Firestore harian habis (Spark: 50.000 baca/hari). Tunggu reset (sekitar pukul 14.00 WIB) atau upgrade ke Blaze, lalu klik Terbitkan ulang.";
  if (/unavailable|network|offline/i.test(c + m)) return "Koneksi ke Firestore terputus. Cek internet lalu coba lagi.";
  if (/unauthenticated/.test(c)) return "Sesi login berakhir. Muat ulang halaman dan login lagi.";
  if (/invalid-argument|too large|exceeds/i.test(c + m)) return "Dokumen bundel terlalu besar atau ada data tak valid: " + m;
  return "Penyebab tidak dikenali: " + (c ? c + " — " : "") + m;
}

async function runPublish(opts = {}) {
  if (publishRunning) { publishAgain = true; return publishRunning; }
  emitPublish("publishing");
  publishRunning = (async () => {
    try {
      const r = await IrisDB.publishCatalog(opts);
      emitPublish("ok", r);
      return r;
    } catch (err) {
      console.error("Gagal menerbitkan katalog:", err);
      emitPublish("error", { message: err.message, code: err.code || "", reason: explainPublishError(err) });
      throw err;
    } finally {
      publishRunning = null;
      if (publishAgain) { publishAgain = false; scheduleAutoPublish(); }
    }
  })();
  return publishRunning;
}
function scheduleAutoPublish() {
  if (!IrisDB.autoPublish) return;
  emitPublish("dirty");
  clearTimeout(publishTimer);
  publishTimer = setTimeout(() => { publishTimer = null; runPublish().catch(() => {}); }, 3500);
}
IrisDB.autoPublish = false;
IrisDB.publishNow = (opts = {}) => { clearTimeout(publishTimer); publishTimer = null; return runPublish(opts); };
IrisDB.isPublishPending = () => Boolean(publishTimer && !publishRunning) || Boolean(publishRunning);
for (const name of MUTATORS) {
  const orig = IrisDB[name];
  IrisDB[name] = async function (...args) {
    const result = await orig.apply(IrisDB, args);
    scheduleAutoPublish();
    return result;
  };
}

window.IrisDB = IrisDB;
export const IrisFirebase = window.IrisFirebase;
export { app, auth, db, SITE_CONFIG };
export default IrisDB;

console.info("[CBT Iris] Firebase & IrisDB siap:", SITE_CONFIG.firebase.projectId);
