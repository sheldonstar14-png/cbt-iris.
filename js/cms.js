// ============================================================================
// CBT IRIS — KONFIGURASI CMS (js/cms.js)
// Satu sumber untuk SEMUA yang tampil di halaman mahasiswa: identitas, tema, teks, panduan,
// opsi sesi, angka gamifikasi, fitur, mata kuliah, tautan, kategori laporan, tingkat hasil.
//
// Nilai di bawah hanyalah BAWAAN (dipakai bila CMS belum pernah disimpan). Setelah owner/admin menyimpan
// dari Panel → Tampilan, nilai dari Firestore (settings/public.cms) yang dipakai dan menimpa bawaan ini.
// File ini aman diimpor oleh Node (tes) maupun browser.
// ============================================================================

export const CMS_VERSION = 1;

export const DEFAULT_CMS = {
  v: CMS_VERSION,

  brand: {
    siteName: "CBT Iris",
    tagline: "Dual-Engine · CBT & Praktikum",
    eyebrow: "Platform Evaluasi Terpadu",
    coverNote:
      "Terima kasih banyak untuk semua kontributor. Mohon maaf website ini masih terdapat banyak kekurangan, tolong sering-sering direfresh aja buat update soal/jawaban kalau ada perbaikan, makasihh, semangat belajarnya gaiss",
    logoUrl: "",
    faviconUrl: "",
    footer: "",
    coverStyle: "classic" // classic (biru→teal tetap) | gradient (ikut tema) | solid
  },

  theme: {
    primary: "#2563eb",
    accent: "#0d9488",
    radius: "standard", // sharp | standard | round
    fontDisplay: "Poppins",
    fontBody: "Inter",
    defaultMode: "system" // system | light | dark
  },

  texts: {
    // beranda
    modulesTitle: "1. Pilih Modul Mata Kuliah / Blok",
    modulesLoading: "Memuat daftar modul…",
    modulesEmptyTitle: "Belum Ada Modul Soal",
    modulesEmptyAdmin: "Buka Panel Pengelola untuk membuat modul dan mengunggah soal pertama.",
    modulesEmptyUser: "Bank soal sedang disiapkan oleh Admin.",
    settingsTitle: "2. Pengaturan Sesi",
    modeLabel: "Mode Pembahasan",
    gamifLabel: "Gamifikasi Energi",
    orderLabel: "Urutan Soal",
    topicTitle: "3. Filter Topik",
    topicHint: "Pilih modul terlebih dahulu...",
    searchPlaceholder: "Cari kata di soal…",
    selectAllTopics: "Pilih Semua",
    clearTopics: "Kosongkan",
    totalSelected: "Total Soal Terpilih",
    startBtn: "Mulai Latihan Baru",
    loginHint: "Login Google untuk sinkronisasi progres lintas perangkat:",
    loginBtn: "Login Google",
    guestBtn: "Guest",
    resumeTitle: "Lanjutkan Sesi Tersimpan",
    historyTitle: "Riwayat Pengerjaan",
    upcomingLocked: "Segera hadir",
    selectedOf: "dari {n} soal tersedia",
    topicsFound: "{n} topik ditemukan pada modul ini",
    noQuestions: "Belum ada soal di modul ini.",
    loadingTopics: "Memuat daftar topik...",
    loadingQuestions: "Mengambil soal...",
    moduleCount: "{n} Soal",
    typeCbt: "CBT",
    typePrak: "Praktikum",
    chooseMod: "Pilih →",
    chosenMod: "Terpilih ✓",
    tryUpcoming: "Uji coba admin →",
    badgeUpcoming: "Akan Datang",
    moduleDefaultDesc: "Bank soal terintegrasi",
    groupOther: "Lainnya",
    // halaman soal
    statProgress: "Progres",
    statTime: "Sisa Waktu",
    statEnergy: "Energi",
    statActions: "Aksi Soal",
    statActionsHint: "Tandai / Lapor",
    topicBadge: "Modul & Topik",
    hintBtn: "Hint",
    hintTitle: "Petunjuk Konsep",
    prevBtn: "Sebelumnya",
    nextBtn: "Selanjutnya",
    submitBtn: "Submit Jawaban",
    answeredBtn: "Sudah Dijawab",
    navTitle: "Navigasi Soal",
    finishBtn: "Selesai & Lihat Hasil",
    pauseBtn: "Simpan Progres & Keluar",
    // halaman hasil
    resultTitle: "Hasil Latihan",
    resultKicker: "Evaluasi Selesai",
    gameOverKicker: "Game Over",
    gameOverBanner: "GAME OVER — energi habis",
    scoreLabel: "Skor Akhir",
    statCorrect: "Benar",
    statWrong: "Salah / Parsial",
    statSkip: "Kosong",
    statStreak: "Streak Maks",
    topicAnalysis: "Analisis Penguasaan per Topik",
    retryAll: "Ulangi Semua",
    retryWrong: "Ulangi Soal Salah",
    exportWrong: "Ekspor Soal Salah",
    pdfBtn: "Cetak / Simpan PDF",
    homeBtn: "Menu Utama",
    reviewTitle: "Pembahasan, Mnemonic & Buzzword Lengkap",
    // pengaduan
    reportTitle: "Pengaduan Masalah Soal",
    reportCategory: "Kategori Kendala",
    reportName: "Nama Pelapor (Opsional)",
    reportNamePh: "Nama / Inisial",
    reportDetail: "Detail Masalah",
    reportDetailPh: "Jelaskan kendala yang ditemukan agar Admin bisa segera memperbaikinya...",
    reportSend: "Kirim Laporan"
  },

  guide: {
    enabled: true,
    title: "Fitur & Shortcut Keyboard",
    items: [
      "**Mode CBT:** Tekan `A–E` untuk memilih opsi (mendukung pilihan tunggal, ganda, maupun soal bergambar), lalu tekan `Enter` untuk submit.",
      "**Mode Praktikum:** Kolom isian menyesuaikan format soal (1 kolom hingga multi-kolom) dengan koreksi toleransi ejaan & kata kunci.",
      "**Pengaduan Soal:** Klik ikon segitiga merah di layar soal jika menemukan gambar hilang atau kunci jawaban keliru."
    ]
  },

  session: {
    modes: [
      { id: "instant", label: "Instan", icon: "fa-bolt", enabled: true },
      { id: "exam", label: "Ujian", icon: "fa-clock", enabled: true }
    ],
    defaultMode: "instant",
    orders: [
      { id: "seq", label: "Urut", icon: "fa-list-ol", enabled: true },
      { id: "shuffle", label: "Acak", icon: "fa-shuffle", enabled: true }
    ],
    defaultOrder: "seq",
    secondsPerQuestion: 60,
    gamification: {
      enabled: true,
      defaultOn: false,
      offLabel: "Bebas",
      onLabel: "Aktif (energi, game over jika habis)",
      maxEnergy: 100,
      streakSize: 5, // tiap N jawaban benar beruntun
      streakBonus: 10, // energi bertambah
      wrongPenalty: 10,
      partialPenalty: 5,
      hintCost: 5
    }
  },

  results: {
    tiers: [
      { min: 80, label: "Sangat Memuaskan (Grade A)", tone: "emerald" },
      { min: 65, label: "Lulus — Tingkatkan Lagi", tone: "amber" },
      { min: 0, label: "Perlu Pengulangan Materi", tone: "rose" }
    ]
  },

  features: {
    search: true,
    topicFilter: true,
    bookmark: true,
    report: true,
    hints: true,
    zoomText: true,
    pdf: true,
    exportWrong: true,
    resumeSessions: true,
    themeToggle: true,
    resetButton: true,
    guestMode: true,
    loginGoogle: true,
    syncMinutes: 5 // cek perbaikan soal tiap N menit saat mengerjakan
  },

  courses: [], // [{ id, name, icon, color }]
  links: [], // [{ label, url, icon }]

  report: {
    categories: [
      "Gambar Preparat / Soal Tidak Muncul",
      "Kunci Jawaban Salah",
      "Saya Belum Paham Pembahasannya",
      "Variasi / Sinonim Jawaban Praktikum Kurang",
      "Pembahasan / Mnemonic Kurang Tepat",
      "Typo / Salah Ketik Soal",
      "Lainnya"
    ]
  }
};

/* ------------------------------------------------------------------ util */
const isObj = v => v && typeof v === "object" && !Array.isArray(v);
const clone = v => JSON.parse(JSON.stringify(v));

/** Gabung nilai tersimpan ke bawaan. Objek digabung per kunci; array diganti utuh bila ada. */
export function mergeCms(saved, base = DEFAULT_CMS) {
  const out = clone(base);
  const walk = (dst, src) => {
    if (!isObj(src)) return;
    for (const k of Object.keys(src)) {
      if (src[k] === undefined || src[k] === null) continue;
      if (isObj(dst[k]) && isObj(src[k])) walk(dst[k], src[k]);
      else if (Array.isArray(src[k])) dst[k] = clone(src[k]);
      else if (typeof src[k] === typeof dst[k] || dst[k] === undefined) dst[k] = src[k];
    }
  };
  walk(out, saved);
  return normalizeCms(out);
}

/** Perbaiki nilai yang akan merusak halaman (mis. semua mode dimatikan). */
export function normalizeCms(cms) {
  const s = cms.session;
  const fixList = (list, defList, defKey) => {
    const known = new Map(defList.map(d => [d.id, d]));
    const out = (Array.isArray(list) ? list : []).filter(x => x && known.has(x.id)).map(x => ({ ...known.get(x.id), ...x, label: String(x.label || known.get(x.id).label) }));
    defList.forEach(d => { if (!out.some(x => x.id === d.id)) out.push({ ...d, enabled: false }); });
    if (!out.some(x => x.enabled)) out[0].enabled = true;
    return out;
  };
  s.modes = fixList(s.modes, DEFAULT_CMS.session.modes);
  s.orders = fixList(s.orders, DEFAULT_CMS.session.orders);
  if (!s.modes.some(m => m.id === s.defaultMode && m.enabled)) s.defaultMode = s.modes.find(m => m.enabled).id;
  if (!s.orders.some(m => m.id === s.defaultOrder && m.enabled)) s.defaultOrder = s.orders.find(m => m.enabled).id;
  const g = s.gamification;
  const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
  const dg = DEFAULT_CMS.session.gamification;
  g.maxEnergy = num(g.maxEnergy, dg.maxEnergy, 10, 1000);
  g.streakSize = num(g.streakSize, dg.streakSize, 1, 100);
  g.streakBonus = num(g.streakBonus, dg.streakBonus, 0, 1000);
  g.wrongPenalty = num(g.wrongPenalty, dg.wrongPenalty, 0, 1000);
  g.partialPenalty = num(g.partialPenalty, dg.partialPenalty, 0, 1000);
  g.hintCost = num(g.hintCost, dg.hintCost, 0, 1000);
  s.secondsPerQuestion = num(s.secondsPerQuestion, 60, 5, 3600);
  cms.features.syncMinutes = num(cms.features.syncMinutes, 5, 1, 60);

  const tiers = (Array.isArray(cms.results.tiers) ? cms.results.tiers : []).filter(t => t && t.label).map(t => ({ min: num(t.min, 0, 0, 100), label: String(t.label), tone: ["emerald", "amber", "rose", "sky", "slate", "violet"].includes(t.tone) ? t.tone : "slate" }));
  tiers.sort((a, b) => b.min - a.min);
  if (!tiers.length || tiers[tiers.length - 1].min > 0) tiers.push({ min: 0, label: DEFAULT_CMS.results.tiers[2].label, tone: "rose" });
  cms.results.tiers = tiers;

  cms.courses = (Array.isArray(cms.courses) ? cms.courses : []).filter(c => c && c.id && c.name).map(c => ({ id: String(c.id), name: String(c.name), icon: String(c.icon || "fa-book-medical"), color: /^#[0-9a-f]{6}$/i.test(c.color || "") ? c.color : "#2563eb" }));
  cms.links = (Array.isArray(cms.links) ? cms.links : []).filter(l => l && l.label && safeUrl(l.url)).map(l => ({ label: String(l.label), url: safeUrl(l.url), icon: String(l.icon || "fa-link") }));
  cms.report.categories = (Array.isArray(cms.report.categories) ? cms.report.categories : []).map(s => String(s).trim()).filter(Boolean);
  if (!cms.report.categories.length) cms.report.categories = clone(DEFAULT_CMS.report.categories);
  cms.guide.items = (Array.isArray(cms.guide.items) ? cms.guide.items : []).map(s => String(s).trim()).filter(Boolean);
  return cms;
}

/** Hanya http(s)/mailto yang boleh jadi tautan (cegah javascript:) */
export function safeUrl(u) {
  const s = String(u || "").trim();
  return /^(https?:\/\/|mailto:)/i.test(s) ? s : "";
}

const escHtml = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Markdown mini yang aman: **tebal**, *miring*, `kode`, [teks](https://url). Selain itu di-escape. */
export function mdLite(text) {
  let s = escHtml(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="underline font-semibold">$1</a>');
  return s;
}

export function getPath(obj, path) {
  return String(path).split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Nilai tingkat hasil untuk persentase */
export function tierFor(cms, pct) {
  return cms.results.tiers.find(t => pct >= t.min) || cms.results.tiers[cms.results.tiers.length - 1];
}

export const TONE_CLASS = {
  emerald: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-700",
  rose: "bg-rose-100 text-rose-700",
  sky: "bg-sky-100 text-sky-700",
  slate: "bg-slate-200 text-slate-700",
  violet: "bg-violet-100 text-violet-700"
};

/* ------------------------------------------------------- pengikat DOM */
/**
 * Atribut yang didukung (semuanya opsional):
 *  data-cms="texts.startBtn"            → textContent
 *  data-cms-html="brand.coverNote"      → innerHTML (markdown mini, aman)
 *  data-cms-attr="placeholder:texts.searchPlaceholder;title:texts.x"
 *  data-cms-show="features.search"      → elemen disembunyikan bila nilainya false/kosong
 *  data-cms-src="brand.logoUrl"         → src gambar (elemen disembunyikan bila kosong)
 */
export function bindCms(root, cms) {
  const get = p => getPath(cms, p);
  root.querySelectorAll("[data-cms]").forEach(el => {
    const v = get(el.dataset.cms);
    if (typeof v === "string" || typeof v === "number") el.textContent = String(v);
  });
  root.querySelectorAll("[data-cms-html]").forEach(el => {
    const v = get(el.dataset.cmsHtml);
    if (typeof v === "string") el.innerHTML = mdLite(v);
  });
  root.querySelectorAll("[data-cms-attr]").forEach(el => {
    el.dataset.cmsAttr.split(";").forEach(pair => {
      const i = pair.indexOf(":");
      if (i < 1) return;
      const v = get(pair.slice(i + 1).trim());
      if (typeof v === "string") el.setAttribute(pair.slice(0, i).trim(), v);
    });
  });
  root.querySelectorAll("[data-cms-show]").forEach(el => {
    const v = get(el.dataset.cmsShow);
    el.classList.toggle("cms-hidden", !v);
  });
  root.querySelectorAll("[data-cms-src]").forEach(el => {
    const v = get(el.dataset.cmsSrc);
    if (v) { el.setAttribute("src", v); el.classList.remove("cms-hidden"); }
    else { el.removeAttribute("src"); el.classList.add("cms-hidden"); }
  });
}

/** Ringkas isi cache agar kecil & aman disimpan di localStorage */
export function cacheShape({ cms, siteName }) {
  return { cms, siteName, savedAt: Date.now() };
}
