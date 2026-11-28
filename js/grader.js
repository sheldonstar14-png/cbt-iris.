// ============================================================================
// CBT IRIS — DUAL GRADING ENGINE (CBT SINGLE/MULTI & PRAKTIKUM DYNAMIC FIELDS)
// ============================================================================

const STOPWORDS = new Set([
  "yang", "dan", "atau", "di", "ke", "dari", "pada", "untuk", "dengan",
  "adalah", "merupakan", "ini", "itu", "serta", "juga", "akan", "telah",
  "sudah", "dapat", "bisa", "oleh", "ada", "tidak", "bukan", "saat",
  "bila", "jika", "agar", "supaya", "karena", "seperti", "secara",
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "with",
  "is", "are", "was", "were", "be", "been", "has", "have", "had",
  "bentuk", "berbentuk", "memiliki", "mempunyai", "terdapat", "terlihat",
  "tampak", "nampak", "berupa", "yaitu", "yakni"
]);

export function normalizeText(text) {
  if (!text) return "";
  return String(text)
    .toLowerCase()
    .replace(/[.,;:!?()\[\]{}"'`\-_/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;

  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

export function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

// Pencocokan ketat dengan toleransi typo kecil (untuk nama spesies, struktur, stadium)
function matchStrictValue(userInput, acceptedList = []) {
  const normUser = normalizeText(userInput);
  if (!normUser || !acceptedList.length) return false;

  return acceptedList.some(ans => {
    const normAns = normalizeText(ans);
    if (!normAns) return false;
    if (normUser === normAns) return true;
    // Toleransi typo >= 85% kemiripan
    return stringSimilarity(normUser, normAns) >= 0.85;
  });
}

// Ekstrak kata kunci bermakna (non-stopword)
function extractKeywords(text) {
  return normalizeText(text)
    .split(" ")
    .filter(word => word.length >= 3 && !STOPWORDS.has(word));
}

// Pencocokan berbasis kata kunci / frasa (untuk deskripsi karakteristik)
function matchKeywordValue(userInput, acceptedPhrases = []) {
  const normUser = normalizeText(userInput);
  if (!normUser || !acceptedPhrases.length) return false;

  const userKeywords = extractKeywords(userInput);

  return acceptedPhrases.some(phrase => {
    const normPhrase = normalizeText(phrase);
    if (!normPhrase) return false;

    // 1. Cek kecocokan substring langsung
    if (normUser.includes(normPhrase)) return true;

    // 2. Cek kecocokan keyword kunci dengan toleransi typo ringan
    const keyKeywords = extractKeywords(phrase);
    if (!keyKeywords.length) return false;

    let matchedCount = 0;
    for (const kw of keyKeywords) {
      const found = userKeywords.some(
        uw =>
          uw === kw ||
          uw.includes(kw) ||
          kw.includes(uw) ||
          stringSimilarity(uw, kw) >= 0.82
      );
      if (found) matchedCount++;
    }

    // Minimal 1 keyword penting cocok atau rasio kecocokan >= 50%
    const ratio = matchedCount / keyKeywords.length;
    return matchedCount >= 1 && (keyKeywords.length === 1 || ratio >= 0.5);
  });
}

// ============================================================================
// 1. PENILAIAN SOAL CBT (SINGLE & MULTI-ANSWER)
// ============================================================================

export function gradeCBT(question, selectedOptions = []) {
  const rawKeys = Array.isArray(question.answer_key)
    ? question.answer_key
    : [question.answer_key];

  const correctSet = new Set(rawKeys.map(k => String(k).trim().toUpperCase()));
  const userSet = new Set((selectedOptions || []).map(k => String(k).trim().toUpperCase()));

  if (correctSet.size === 0 || userSet.size === 0) {
    return {
      engineType: "cbt",
      score: 0,
      isFullyCorrect: false,
      isPartiallyCorrect: false,
      correctKeys: [...correctSet],
      userKeys: [...userSet]
    };
  }

  let truePositives = 0;
  let falsePositives = 0;

  userSet.forEach(opt => {
    if (correctSet.has(opt)) truePositives++;
    else falsePositives++;
  });

  const isFullyCorrect =
    truePositives === correctSet.size && falsePositives === 0;

  // Skor parsial untuk soal multi-answer jika memilih sebagian jawaban benar tanpa pilihan salah
  let score = 0;
  if (isFullyCorrect) {
    score = 100;
  } else if (correctSet.size > 1 && truePositives > 0 && falsePositives === 0) {
    score = Math.round((truePositives / correctSet.size) * 100);
  }

  return {
    engineType: "cbt",
    score,
    isFullyCorrect,
    isPartiallyCorrect: !isFullyCorrect && score > 0,
    correctKeys: [...correctSet],
    userKeys: [...userSet]
  };
}

// ============================================================================
// 2. PENILAIAN SOAL PRAKTIKUM (DINAMIS: 1 KOLOM, 3 KOLOM, ATAU N KOLOM)
// ============================================================================

export function gradePraktikum(question, userFieldValues = {}) {
  const fields = Array.isArray(question.fields) && question.fields.length > 0
    ? question.fields
    : [
        {
          key: "jawaban",
          label: "Jawaban",
          match_mode: "strict",
          accepted_answers: question.accepted_answers || []
        }
      ];

  let correctCount = 0;
  const fieldResults = {};

  fields.forEach((field, idx) => {
    const fieldKey = field.key || `field_${idx}`;
    const userVal = userFieldValues[fieldKey] || "";
    const accepted = field.accepted_answers || [];
    const mode = field.match_mode || "strict";

    const isMatch =
      mode === "keyword"
        ? matchKeywordValue(userVal, accepted)
        : matchStrictValue(userVal, accepted);

    if (isMatch) correctCount++;

    fieldResults[fieldKey] = {
      key: fieldKey,
      label: field.label || `Kolom ${idx + 1}`,
      userValue: userVal,
      isCorrect: isMatch,
      primaryAnswer: accepted[0] || "-"
    };
  });

  const totalFields = fields.length;
  const score = Math.round((correctCount / totalFields) * 100);

  return {
    engineType: "praktikum",
    score,
    totalFields,
    correctFields: correctCount,
    isFullyCorrect: correctCount === totalFields,
    isPartiallyCorrect: correctCount > 0 && correctCount < totalFields,
    fieldResults
  };
}

// ============================================================================
// ROUTER PENILAIAN OTOMATIS
// ============================================================================

export function evaluateQuestion(question, userInput) {
  const type = (question.engine_type || "cbt").toLowerCase();
  if (type === "praktikum") {
    return gradePraktikum(question, userInput);
  }
  return gradeCBT(question, userInput);
}