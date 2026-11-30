// ============================================================================
// CACHE SOAL DI PERANGKAT (IndexedDB) — menghemat pembacaan Firestore.
// Kunci: "questions:<moduleId>" → { version, savedAt, questions }
// Bila IndexedDB tidak tersedia (mis. mode privat), semua fungsi diam-diam no-op.
// ============================================================================

const DB_NAME = "cbt_iris_cache";
const STORE = "kv";

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no-idb"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result?.result ?? null);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export const cacheGet = key => run("readonly", s => s.get(key));
export const cacheSet = (key, val) => run("readwrite", s => s.put(val, key));
export const cacheDel = key => run("readwrite", s => s.delete(key));

// Cache dianggap segar jika versi modul sama. Modul lama tanpa versi dipercaya 10 menit.
export function isCacheFresh(cached, moduleDoc, now = Date.now()) {
  if (!cached || !Array.isArray(cached.questions)) return false;
  if (moduleDoc?.version !== undefined && moduleDoc?.version !== null) return cached.version === moduleDoc.version;
  return now - (cached.savedAt || 0) < 10 * 60 * 1000;
}
