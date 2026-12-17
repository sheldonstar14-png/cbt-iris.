// ============================================================================
// CBT IRIS — BAHASA SOAL (Indonesia / English)
// Soal menyimpan teks Indonesia di kolom biasa dan terjemahan di objek `en`:
//   en: { topic, question, options:{A..E}, explanation, mnemonic, note, hint }
// Kolom `en` yang kosong otomatis jatuh kembali ke teks Indonesia.
// ============================================================================
export const LANG_KEY = "iris-lang";
export const EN_FIELDS = ["question", "explanation", "mnemonic", "note", "hint"];

export function getSavedLang() {
  try { return localStorage.getItem(LANG_KEY) === "en" ? "en" : "id"; } catch { return "id"; }
}
export function saveLang(lang) {
  try { localStorage.setItem(LANG_KEY, lang === "en" ? "en" : "id"); } catch { /* abaikan */ }
}

export function hasEnglish(q) {
  const e = q && q.en;
  if (!e || typeof e !== "object") return false;
  return Boolean(e.question || e.explanation || (e.options && Object.keys(e.options).length));
}

// Salinan soal untuk ditampilkan. `topic` tetap asli (dipakai sebagai kunci filter), nama tampilan di `topicLabel`.
export function localizeQuestion(q, lang) {
  if (!q || lang !== "en" || !hasEnglish(q)) return q;
  const e = q.en;
  const out = { ...q };
  EN_FIELDS.forEach(k => { if (e[k]) out[k] = e[k]; });
  if (e.question) out.vignette = "";
  if (e.options && Object.keys(e.options).length) out.options = { ...(q.options || {}), ...e.options };
  if (e.topic) out.topicLabel = e.topic;
  return out;
}

export const topicName = q => q?.topicLabel || q?.topic || "Umum";
