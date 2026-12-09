// ============================================================================
// CBT IRIS — BUNDEL SOAL & KATALOG (js/bundle.js)
// Fungsi murni (tanpa Firebase) supaya bisa dites di Node.
//
// MASALAH: satu dokumen Firestore per soal → membuka modul 150 soal = 150 pembacaan,
//          dan tiap admin mengedit, SEMUA mahasiswa yang sedang mengerjakan membaca ulang 150 soal.
// SOLUSI:  soal tiap modul dikemas menjadi 1–3 dokumen "bundel" (JSON), dan daftar modul (katalog)
//          disimpan di settings/public. Mahasiswa: 1 pembacaan untuk halaman utama + 1–3 untuk soal.
// ============================================================================

export const MAX_PART_BYTES = 700_000; // batas dokumen Firestore ±1 MiB; sisakan ruang

const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
export const byteLen = s => (enc ? enc.encode(s).length : String(s).length);

export const partId = (moduleId, i) => `${moduleId}__${i}`;

/** Buang field internal & hal yang tidak perlu dibaca mahasiswa */
export function slimQuestion(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) {
    if (k.startsWith("_")) continue;
    if (["created_at", "updated_at", "resolved_at", "module_id", "updatedBy", "updatedAtMs", "createdBy"].includes(k)) continue;
    out[k] = v;
  }
  return out;
}

/** Pecah daftar soal menjadi beberapa bagian JSON, masing-masing ≤ maxBytes. Selalu minimal 1 bagian. */
export function chunkQuestions(questions, maxBytes = MAX_PART_BYTES) {
  const parts = [];
  let cur = [];
  let size = 2; // "[]"
  for (const q of questions.map(slimQuestion)) {
    const s = JSON.stringify(q);
    const b = byteLen(s) + 1;
    if (cur.length && size + b > maxBytes) {
      parts.push(cur);
      cur = [];
      size = 2;
    }
    cur.push(q);
    size += b;
  }
  parts.push(cur);
  return parts.map(list => JSON.stringify(list));
}

/** Gabungkan bagian bundel menjadi daftar soal; null bila bagian hilang / versinya tidak seragam */
export function joinParts(docs, expectedParts) {
  if (!Array.isArray(docs) || docs.length !== expectedParts) return null;
  if (docs.some(d => !d || typeof d.json !== "string")) return null;
  const v0 = docs[0].version ?? null;
  if (docs.some(d => (d.version ?? null) !== v0)) return null;
  const ordered = [...docs].sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
  try {
    const questions = ordered.flatMap(d => JSON.parse(d.json));
    return { version: v0, questions };
  } catch {
    return null;
  }
}

/** Ringkasan modul untuk katalog (yang dibaca halaman mahasiswa) */
export function catalogEntry(m, bundleParts) {
  const e = {
    id: m.id,
    title: m.title || "Modul",
    type: m.type || "cbt",
    description: m.description || "",
    status: m.status || "active",
    questionCount: Number(m.questionCount || 0),
    version: m.version ?? null,
    order: Number.isFinite(Number(m.order)) ? Number(m.order) : null,
    createdAtMs: m.createdAtMs || 0,
    bundleParts: bundleParts || 0
  };
  if (Array.isArray(m.topicOrder) && m.topicOrder.length) e.topicOrder = m.topicOrder;
  if (m.courseId) e.courseId = String(m.courseId);
  if (m.icon) e.icon = String(m.icon);
  return e;
}

/** Urutan tampil modul: `order` (diatur admin) lebih dulu, lalu tanggal dibuat */
export const byModuleOrder = (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.createdAtMs || 0) - (b.createdAtMs || 0);

/**
 * Tentukan modul mana yang perlu dibundel ulang.
 * @returns {{ rebuild: string[], keep: string[], drop: string[] }}
 */
export function planPublish(modules, oldCatalog, { force = false } = {}) {
  const live = modules.filter(m => ["active", "upcoming"].includes(m.status || "active"));
  const old = new Map((oldCatalog || []).map(e => [e.id, e]));
  const rebuild = [];
  const keep = [];
  for (const m of live) {
    const prev = old.get(m.id);
    const stale = force || !prev || !prev.bundleParts || (prev.version ?? null) !== (m.version ?? null);
    (stale ? rebuild : keep).push(m.id);
  }
  const liveIds = new Set(live.map(m => m.id));
  const drop = [...old.keys()].filter(id => !liveIds.has(id));
  return { rebuild, keep, drop };
}

/** Apakah isi katalog (selain waktu) berbeda — dipakai agar tidak menulis ulang tanpa perubahan */
export const sameCatalog = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
