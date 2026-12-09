/* =========================================================
   CBT IRIS — EDITOR CMS DI PANEL (js/admin-cms.js)
   Mengedit konfigurasi di settings/public.cms: identitas, tema, semua teks, panduan, tautan,
   pengumuman, mata kuliah, opsi sesi, gamifikasi, tingkat hasil, fitur, kategori laporan.
   Satu draf dipakai bersama tiga tab (Tampilan, Mata kuliah, Sesi & fitur); tombol Simpan menulisnya sekali.
   ========================================================= */
import { DEFAULT_CMS, mergeCms, getPath, mdLite, safeUrl } from "./cms.js";

const $ = id => document.getElementById(id);
const clone = v => JSON.parse(JSON.stringify(v));
const esc = (s = "") => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

let CTX = null;
let saved = mergeCms(null); // yang tersimpan di Firestore (sudah digabung dengan bawaan)
let draft = clone(saved); // yang sedang diedit
let savedAnn = { enabled: false, text: "" };
let ann = clone(savedAnn);
let sub = "identitas";
let prevFrameReady = false;

export const getCms = () => saved;

/* ------------------------------------------------------------------ data */
export async function loadCms(pub) {
  saved = mergeCms(pub?.cms);
  if (!pub?.cms && pub?.siteName) saved.brand.siteName = pub.siteName;
  draft = clone(saved);
  savedAnn = { enabled: Boolean(pub?.announcement?.enabled), text: String(pub?.announcement?.text || "") };
  ann = clone(savedAnn);
  window.IrisTheme?.apply(saved.theme); // panel ikut warna & font situs
  paintBrand();
}

function paintBrand() {
  const logo = $("sbLogo");
  const url = (draft.brand.logoUrl || "").trim();
  if (logo) {
    logo.classList.toggle("hidden", !url);
    $("sbMark")?.classList.toggle("hidden", Boolean(url));
    if (url) logo.src = url;
  }
}

const isDirty = () => JSON.stringify(draft) !== JSON.stringify(saved) || JSON.stringify(ann) !== JSON.stringify(savedAnn);

function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  keys.slice(0, -1).forEach(k => (o = o[k]));
  o[keys[keys.length - 1]] = value;
}

/* ---------------------------------------------------------------- pratinjau */
let prevTimer = null;
function sendPreview() {
  clearTimeout(prevTimer);
  prevTimer = setTimeout(() => {
    const f = $("prevFrame");
    if (!f?.contentWindow || !prevFrameReady) return;
    f.contentWindow.postMessage({ type: "iris-cms", cms: draft, announcement: ann }, location.origin);
  }, 120);
}

function onChange() {
  window.IrisTheme?.apply(draft.theme); // panel ikut berubah langsung
  paintBrand();
  refreshSavebars();
  sendPreview();
}

/* ------------------------------------------------------------- penyusun form */
const FIELD_ATTR = (path, type) => `data-path="${esc(path)}" data-type="${type}"`;

function fText(path, label, { hint = "", placeholder = "", rows = 0, reset = false } = {}) {
  const v = getPath(draft, path) ?? "";
  const ctl = rows
    ? `<textarea ${FIELD_ATTR(path, "text")} rows="${rows}" class="inp" placeholder="${esc(placeholder)}">${esc(v)}</textarea>`
    : `<input ${FIELD_ATTR(path, "text")} class="inp" value="${esc(v)}" placeholder="${esc(placeholder)}" />`;
  return `<label class="fld"><span class="lab row" style="justify-content:space-between"><span>${esc(label)}</span>${reset ? `<button type="button" class="btn btn-sm btn-g" data-reset="${esc(path)}" title="Kembalikan ke teks bawaan" style="padding:.05rem .4rem">↺</button>` : ""}</span>${ctl}${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}
function fNum(path, label, { min = 0, max = 1000, hint = "" } = {}) {
  return `<label class="fld"><span class="lab">${esc(label)}</span><input ${FIELD_ATTR(path, "number")} type="number" min="${min}" max="${max}" class="inp" value="${esc(getPath(draft, path) ?? "")}" />${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}
function fSelect(path, label, options, { hint = "" } = {}) {
  const v = getPath(draft, path);
  return `<label class="fld"><span class="lab">${esc(label)}</span><select ${FIELD_ATTR(path, "text")} class="inp">${options.map(([val, text]) => `<option value="${esc(val)}" ${val === v ? "selected" : ""}>${esc(text)}</option>`).join("")}</select>${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}
function fSwitch(path, label, hint = "") {
  return `<label class="sw"><input ${FIELD_ATTR(path, "bool")} type="checkbox" ${getPath(draft, path) ? "checked" : ""} /><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ""}</span></label>`;
}
function fColor(path, label) {
  const v = getPath(draft, path) || "#2563eb";
  return `<div class="fld"><span class="lab">${esc(label)}</span><div class="colorbox"><input type="color" data-color-for="${esc(path)}" value="${esc(v)}" /><input ${FIELD_ATTR(path, "color")} class="inp" value="${esc(v)}" maxlength="7" style="max-width:7.5rem;font-family:ui-monospace,monospace" /></div></div>`;
}
function fImage(path, label, hint = "") {
  const v = getPath(draft, path) || "";
  return `<div class="fld"><span class="lab">${esc(label)}</span>
    <div class="row" style="flex-wrap:nowrap">
      ${v ? `<img src="${esc(v)}" alt="" style="width:40px;height:40px;border-radius:10px;object-fit:contain;border:1px solid var(--line);background:#fff" />` : ""}
      <input ${FIELD_ATTR(path, "text")} class="inp" value="${esc(v)}" placeholder="https://… atau klik Unggah" />
      <label class="btn btn-g cursor-pointer" style="flex:none"><i class="fa-solid fa-upload"></i> Unggah<input type="file" accept="image/*" class="hidden" data-upload-for="${esc(path)}" /></label>
    </div>${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
}
const section = (title, icon, body, lead = "") => `<div class="stack"><div><h2 style="font-size:.95rem;font-weight:800;display:flex;gap:.5rem;align-items:center"><i class="fa-solid ${icon}" style="color:var(--accent)"></i> ${esc(title)}</h2>${lead ? `<p class="lead" style="margin-top:.25rem">${lead}</p>` : ""}</div>${body}</div>`;

/* --------------------------------------------------- label teks antarmuka */
const TEXT_LABELS = {
  modulesTitle: "Judul langkah 1 (pilih modul)", modulesLoading: "Pesan saat memuat modul", modulesEmptyTitle: "Judul bila belum ada modul",
  modulesEmptyAdmin: "Pesan bila kosong (untuk tim)", modulesEmptyUser: "Pesan bila kosong (untuk mahasiswa)", settingsTitle: "Judul langkah 2 (pengaturan sesi)",
  modeLabel: "Label: mode pembahasan", gamifLabel: "Label: gamifikasi", orderLabel: "Label: urutan soal", topicTitle: "Judul langkah 3 (filter topik)",
  topicHint: "Petunjuk sebelum modul dipilih", searchPlaceholder: "Placeholder kolom cari", selectAllTopics: "Tombol pilih semua topik", clearTopics: "Tombol kosongkan topik",
  totalSelected: "Judul kartu total soal", startBtn: "Tombol mulai latihan", loginHint: "Ajakan login", loginBtn: "Tombol login Google", guestBtn: "Tombol guest",
  resumeTitle: "Judul daftar sesi tersimpan", historyTitle: "Judul riwayat pengerjaan", upcomingLocked: "Label modul terkunci",
  selectedOf: "Keterangan jumlah soal  ({n} = jumlah)", topicsFound: "Jumlah topik  ({n} = jumlah)", noQuestions: "Pesan modul belum ada soal", loadingTopics: "Pesan memuat topik",
  loadingQuestions: "Pesan memuat soal", moduleCount: "Jumlah soal di kartu  ({n} = jumlah)", typeCbt: "Label tipe CBT", typePrak: "Label tipe Praktikum", chooseMod: "Teks kartu: pilih",
  chosenMod: "Teks kartu: terpilih", tryUpcoming: "Teks kartu: uji coba admin", badgeUpcoming: "Lencana modul akan datang", moduleDefaultDesc: "Keterangan modul bila kosong", groupOther: "Nama kelompok 'lainnya'",
  statProgress: "Progres", statTime: "Sisa waktu", statEnergy: "Energi", statActions: "Judul aksi soal", statActionsHint: "Keterangan aksi soal", topicBadge: "Judul modul & topik",
  hintBtn: "Tombol hint", hintTitle: "Judul panel hint", prevBtn: "Tombol sebelumnya", nextBtn: "Tombol selanjutnya", submitBtn: "Tombol submit", answeredBtn: "Tombol setelah dijawab",
  navTitle: "Judul navigasi soal", finishBtn: "Tombol selesai", pauseBtn: "Tombol simpan & keluar",
  resultTitle: "Judul halaman hasil", resultKicker: "Teks kecil atas judul hasil", gameOverKicker: "Teks kecil saat game over", gameOverBanner: "Pita game over", scoreLabel: "Label skor akhir",
  statCorrect: "Label benar", statWrong: "Label salah/parsial", statSkip: "Label kosong", statStreak: "Label streak maksimum", topicAnalysis: "Judul analisis per topik",
  retryAll: "Tombol ulangi semua", retryWrong: "Tombol ulangi yang salah", exportWrong: "Tombol ekspor soal salah", pdfBtn: "Tombol cetak/PDF", homeBtn: "Tombol menu utama", reviewTitle: "Judul daftar pembahasan",
  reportTitle: "Judul jendela pengaduan", reportCategory: "Label kategori kendala", reportName: "Label nama pelapor", reportNamePh: "Placeholder nama pelapor", reportDetail: "Label detail masalah",
  reportDetailPh: "Placeholder detail masalah", reportSend: "Tombol kirim laporan"
};
const TEXT_GROUPS = [
  ["Beranda", ["modulesTitle", "settingsTitle", "modeLabel", "gamifLabel", "orderLabel", "topicTitle", "topicHint", "searchPlaceholder", "selectAllTopics", "clearTopics", "totalSelected", "selectedOf", "topicsFound", "noQuestions", "startBtn", "loginHint", "loginBtn", "guestBtn", "resumeTitle", "historyTitle", "loadingTopics", "loadingQuestions"]],
  ["Kartu modul", ["modulesLoading", "modulesEmptyTitle", "modulesEmptyAdmin", "modulesEmptyUser", "moduleCount", "typeCbt", "typePrak", "chooseMod", "chosenMod", "tryUpcoming", "badgeUpcoming", "upcomingLocked", "moduleDefaultDesc", "groupOther"]],
  ["Halaman soal", ["statProgress", "statTime", "statEnergy", "statActions", "statActionsHint", "topicBadge", "hintBtn", "hintTitle", "prevBtn", "nextBtn", "submitBtn", "answeredBtn", "navTitle", "finishBtn", "pauseBtn"]],
  ["Halaman hasil", ["resultTitle", "resultKicker", "gameOverKicker", "gameOverBanner", "scoreLabel", "statCorrect", "statWrong", "statSkip", "statStreak", "topicAnalysis", "retryAll", "retryWrong", "exportWrong", "pdfBtn", "homeBtn", "reviewTitle"]],
  ["Pengaduan soal", ["reportTitle", "reportCategory", "reportName", "reportNamePh", "reportDetail", "reportDetailPh", "reportSend"]]
];

const PRESETS = [
  ["Biru & Teal", "#2563eb", "#0d9488"], ["Ungu & Pink", "#7c3aed", "#db2777"], ["Hijau & Cyan", "#059669", "#0891b2"], ["Merah & Oranye", "#e11d48", "#ea580c"],
  ["Indigo & Sky", "#4f46e5", "#0284c7"], ["Slate & Amber", "#475569", "#d97706"], ["Pink & Ungu", "#db2777", "#7c3aed"], ["Oranye & Merah", "#ea580c", "#e11d48"]
];

/* --------------------------------------------------------- tab: tampilan */
const SUBS = [
  ["identitas", "fa-id-badge", "Identitas"], ["tema", "fa-palette", "Tema"], ["teks", "fa-font", "Teks"],
  ["panduan", "fa-circle-info", "Panduan"], ["tautan", "fa-link", "Tautan"], ["pengumuman", "fa-bullhorn", "Pengumuman"]
];

function renderStudio() {
  $("cmsSeg").innerHTML = SUBS.map(([id, ic, t]) => `<button data-sub="${id}" class="${id === sub ? "active" : ""}"><i class="fa-solid ${ic}"></i> ${t}</button>`).join("");
  const f = $("cmsForm");
  f.innerHTML = ({ identitas: subIdentitas, tema: subTema, teks: subTeks, panduan: subPanduan, tautan: subTautan, pengumuman: subPengumuman }[sub] || subIdentitas)();
  ensureSavebars();
  const fr = $("prevFrame");
  if (fr && (!fr.getAttribute("src") || fr.getAttribute("src") === "about:blank")) {
    prevFrameReady = false;
    fr.src = "index.html?preview=1";
  }
}

function subIdentitas() {
  return section("Identitas situs", "fa-id-badge",
    `<div class="grid2">${fText("brand.siteName", "Nama situs")}${fText("brand.tagline", "Subjudul di header")}</div>
     ${fText("brand.eyebrow", "Teks kecil di atas judul sampul")}
     ${fText("brand.coverNote", "Pesan di sampul", { rows: 4, hint: "Mendukung <code>**tebal**</code>, <code>*miring*</code>, <code>`kode`</code>, dan <code>[teks](https://tautan)</code>.", reset: true })}
     <div class="grid2">${fImage("brand.logoUrl", "Logo (opsional)", "Tampil di header & panel. Kosongkan untuk tanpa logo.")}${fImage("brand.faviconUrl", "Ikon tab browser (opsional)", "Gambar persegi, mis. 64×64.")}</div>
     <div class="grid2">${fSelect("brand.coverStyle", "Gaya sampul", [["classic", "Klasik biru → teal (tetap, tidak ikut tema)"], ["gradient", "Gradasi mengikuti warna tema"], ["solid", "Warna utama polos"]])}</div>
     ${fText("brand.footer", "Teks footer (opsional)", { rows: 2, hint: "Tampil di bawah halaman bersama tautan. Kosong = footer disembunyikan." })}`,
    "Nama dan logo yang dilihat mahasiswa. Pratinjau di sebelah kanan berubah seketika.");
}

function subTema() {
  const cur = PRESETS.findIndex(p => p[1] === draft.theme.primary.toLowerCase() && p[2] === draft.theme.accent.toLowerCase());
  const fonts = (window.IrisTheme?.FONTS || ["Poppins", "Inter"]).map(x => [x, x]);
  return section("Warna, huruf, dan sudut", "fa-palette",
    `<div><span class="lab" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:.4rem">Pasangan warna siap pakai</span>
       <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.55rem">${PRESETS.map((p, i) => `<button type="button" class="swatch ${i === cur ? "active" : ""}" data-preset="${i}" title="${esc(p[0])}"><i style="background:${p[1]}"></i><i style="background:${p[2]}"></i></button>`).join("")}</div></div>
     <div class="grid2">${fColor("theme.primary", "Warna utama (tombol, tautan, sorotan)")}${fColor("theme.accent", "Warna aksen (gradasi sampul)")}</div>
     <p class="lead">Palet terang–gelap dibuat otomatis dari kedua warna ini. Pilih warna yang cukup gelap supaya teks putih pada tombol tetap terbaca.</p>
     <div class="grid2">${fSelect("theme.fontDisplay", "Huruf judul", fonts)}${fSelect("theme.fontBody", "Huruf isi", fonts)}</div>
     <div class="grid2">${fSelect("theme.radius", "Gaya sudut", [["sharp", "Tajam"], ["standard", "Standar"], ["round", "Membulat"]])}${fSelect("theme.defaultMode", "Mode awal", [["system", "Ikuti perangkat"], ["light", "Selalu terang"], ["dark", "Selalu gelap"]], { hint: "Pilihan mahasiswa lewat tombol bulan/matahari tetap diutamakan." })}</div>
     <button type="button" class="btn btn-g btn-sm" data-reset-theme>↺ Kembalikan tema bawaan</button>`,
    "Berlaku untuk situs mahasiswa dan panel ini.");
}

function subTeks() {
  const known = new Set(TEXT_GROUPS.flatMap(g => g[1]));
  const extra = Object.keys(DEFAULT_CMS.texts).filter(k => !known.has(k));
  const groups = extra.length ? [...TEXT_GROUPS, ["Lainnya", extra]] : TEXT_GROUPS;
  return section("Semua teks antarmuka", "fa-font",
    groups.map(([title, keys], gi) => `<details class="card" style="padding:.2rem .9rem;margin:0" ${gi === 0 ? "open" : ""}>
      <summary style="cursor:pointer;font-weight:800;font-size:.84rem;padding:.7rem 0">${esc(title)} <span class="pill">${keys.length}</span></summary>
      <div class="stack" style="padding:.2rem 0 .9rem">${keys.map(k => fText(`texts.${k}`, TEXT_LABELS[k] || k, { reset: true, rows: (DEFAULT_CMS.texts[k] || "").length > 70 ? 2 : 0 })).join("")}</div>
    </details>`).join(""),
    "Ubah tulisan pada tombol, judul, dan pesan. Gunakan <code>{n}</code> di tempat angka muncul. Tombol ↺ mengembalikan teks bawaan.");
}

function subPanduan() {
  const items = draft.guide.items;
  return section("Kotak panduan di beranda", "fa-circle-info",
    `${fSwitch("guide.enabled", "Tampilkan kotak panduan")}
     ${fText("guide.title", "Judul kotak")}
     <div class="stack">${items.map((t, i) => `<div class="listrow" style="align-items:flex-start"><textarea class="inp" rows="2" data-list="guide.items" data-i="${i}">${esc(t)}</textarea>
        <span class="row" style="flex-direction:column;gap:.25rem;flex-wrap:nowrap"><button type="button" class="btn btn-g btn-sm" data-move="guide.items" data-i="${i}" data-d="-1" ${i === 0 ? "disabled" : ""}>↑</button><button type="button" class="btn btn-g btn-sm" data-move="guide.items" data-i="${i}" data-d="1" ${i === items.length - 1 ? "disabled" : ""}>↓</button><button type="button" class="btn btn-r btn-sm" data-del="guide.items" data-i="${i}"><i class="fa-solid fa-trash"></i></button></span></div>`).join("") || `<div class="empty">Belum ada butir panduan.</div>`}</div>
     <button type="button" class="btn btn-soft btn-sm" data-add="guide.items"><i class="fa-solid fa-plus"></i> Tambah butir</button>
     <p class="lead">Mendukung <code>**tebal**</code>, <code>*miring*</code>, <code>\`kode\`</code>, dan <code>[teks](https://tautan)</code>.</p>`);
}

function subTautan() {
  const links = draft.links;
  return section("Tautan di header & footer", "fa-link",
    `<div class="stack">${links.map((l, i) => `<div class="listrow" style="flex-wrap:wrap">
        <input class="inp" style="flex:1;min-width:8rem" placeholder="Label" value="${esc(l.label)}" data-link="label" data-i="${i}" />
        <input class="inp" style="flex:2;min-width:11rem" placeholder="https://…" value="${esc(l.url)}" data-link="url" data-i="${i}" />
        <input class="inp" style="width:9rem" placeholder="fa-link" value="${esc(l.icon)}" data-link="icon" data-i="${i}" title="Nama ikon Font Awesome, mis. fa-brands fa-instagram → tulis fa-instagram" />
        <button type="button" class="btn btn-r btn-sm" data-del="links" data-i="${i}"><i class="fa-solid fa-trash"></i></button></div>`).join("") || `<div class="empty">Belum ada tautan.</div>`}</div>
     <button type="button" class="btn btn-soft btn-sm" data-add="links"><i class="fa-solid fa-plus"></i> Tambah tautan</button>
     <p class="lead">Hanya alamat <code>https://</code>, <code>http://</code>, atau <code>mailto:</code> yang diterima. Ikon memakai nama kelas Font Awesome (mis. <code>fa-link</code>, <code>fa-envelope</code>).</p>`);
}

function subPengumuman() {
  return section("Pengumuman", "fa-bullhorn",
    `<label class="sw"><input data-ann="enabled" type="checkbox" ${ann.enabled ? "checked" : ""} /><span>Tampilkan pita pengumuman di atas halaman</span></label>
     <label class="fld"><span class="lab">Teks pengumuman</span><textarea data-ann="text" rows="3" class="inp" placeholder="mis. Modul Farmako sudah diperbarui, refresh ya!">${esc(ann.text)}</textarea><span class="hint">Mendukung <code>**tebal**</code> dan <code>[teks](https://tautan)</code>.</span></label>`);
}

/* ---------------------------------------------------------- tab: mata kuliah */
const COURSE_COLORS = ["#2563eb", "#0d9488", "#7c3aed", "#e11d48", "#d97706", "#059669", "#0284c7", "#db2777"];

function renderCourses() {
  const mods = CTX.S.modules;
  const rows = draft.courses.map((c, i) => {
    const n = mods.filter(m => m.courseId === c.id).length;
    return `<div class="listrow" style="flex-wrap:wrap">
      <span class="iconprev" style="background:${esc(c.color)}22;color:${esc(c.color)}"><i class="fa-solid ${esc(c.icon)}"></i></span>
      <input class="inp" style="flex:2;min-width:9rem" value="${esc(c.name)}" placeholder="Nama mata kuliah" data-course="name" data-i="${i}" />
      <input class="inp" style="flex:1;min-width:8rem" value="${esc(c.icon)}" placeholder="fa-pills" data-course="icon" data-i="${i}" title="Nama ikon Font Awesome" />
      <input type="color" value="${esc(c.color)}" data-course="color" data-i="${i}" style="width:40px;height:36px;border-radius:10px;border:1px solid var(--line-2);padding:2px;background:var(--surface)" />
      <span class="pill">${n} modul</span>
      <span class="row" style="gap:.25rem;flex-wrap:nowrap">
        <button type="button" class="btn btn-g btn-sm" data-move="courses" data-i="${i}" data-d="-1" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn btn-g btn-sm" data-move="courses" data-i="${i}" data-d="1" ${i === draft.courses.length - 1 ? "disabled" : ""}>↓</button>
        <button type="button" class="btn btn-r btn-sm" data-del="courses" data-i="${i}"><i class="fa-solid fa-trash"></i></button></span></div>`;
  }).join("");
  $("courseList").innerHTML = rows || `<div class="empty"><i class="fa-solid fa-book-medical"></i>Belum ada mata kuliah. Klik <b>Tambah</b>.</div>`;
  ensureSavebars();
}

/* -------------------------------------------------------- tab: sesi & fitur */
const FEATURES = [
  ["search", "Kolom cari soal", "Mencari kata di dalam soal pada langkah 3"],
  ["topicFilter", "Filter topik", "Mahasiswa memilih topik tertentu; dimatikan = semua topik ikut"],
  ["bookmark", "Bookmark soal", "Tombol bendera untuk menandai soal"],
  ["report", "Pengaduan soal", "Tombol segitiga untuk melaporkan soal bermasalah"],
  ["hints", "Hint / petunjuk", "Tombol hint pada soal yang punya petunjuk"],
  ["zoomText", "Perbesar teks soal", "Tombol kaca pembesar pada soal"],
  ["pdf", "Cetak / simpan PDF hasil", ""],
  ["exportWrong", "Ekspor soal yang salah", ""],
  ["resumeSessions", "Daftar sesi tersimpan & riwayat", "Dimatikan = progres tidak ditampilkan di beranda"],
  ["themeToggle", "Tombol mode gelap/terang", ""],
  ["resetButton", "Tombol reset progres lokal", ""],
  ["guestMode", "Tombol Guest", ""],
  ["loginGoogle", "Tombol login Google", "Dimatikan = hanya mode Guest"]
];
const TONES = [["emerald", "Hijau"], ["amber", "Kuning"], ["rose", "Merah"], ["sky", "Biru muda"], ["violet", "Ungu"], ["slate", "Abu-abu"]];

function optionRows(listPath, title) {
  const list = getPath(draft, listPath);
  const defPath = listPath === "session.modes" ? "session.defaultMode" : "session.defaultOrder";
  return list.map((m, i) => `<div class="listrow" style="flex-wrap:wrap">
      <label class="sw"><input type="checkbox" data-opt="${listPath}" data-i="${i}" data-k="enabled" ${m.enabled ? "checked" : ""} /></label>
      <input class="inp" style="flex:1;min-width:7rem" value="${esc(m.label)}" data-opt="${listPath}" data-i="${i}" data-k="label" />
      <input class="inp" style="width:9rem" value="${esc(m.icon)}" data-opt="${listPath}" data-i="${i}" data-k="icon" title="Ikon Font Awesome" />
      <label class="sw"><input type="radio" name="def_${listPath}" data-default="${defPath}" value="${esc(m.id)}" ${getPath(draft, defPath) === m.id ? "checked" : ""} /> <span>bawaan</span></label></div>`).join("");
}

function renderSesi() {
  const g = draft.session.gamification;
  const card = (title, icon, body, lead = "") => `<div class="card">${section(title, icon, body, lead)}</div>`;
  $("sesiForm").innerHTML =
    card("Mode pembahasan", "fa-bolt", optionRows("session.modes"), "<b>Instan</b>: jawaban dibahas langsung. <b>Ujian</b>: pembahasan di akhir, ada pewaktu. Minimal satu mode aktif; bila hanya satu, pilihan disembunyikan.") +
    card("Urutan soal", "fa-list-ol", optionRows("session.orders")) +
    card("Mode ujian", "fa-clock", `<div class="grid2">${fNum("session.secondsPerQuestion", "Detik per soal", { min: 5, max: 3600, hint: "Waktu total = jumlah soal × nilai ini." })}</div>`) +
    card("Gamifikasi energi", "fa-heart-pulse",
      `${fSwitch("session.gamification.enabled", "Fitur gamifikasi tersedia", "Dimatikan = pilihan energi tidak muncul")}
       ${fSwitch("session.gamification.defaultOn", "Aktif secara bawaan", "Bila mati, bawaannya “Bebas”")}
       <div class="grid2">${fText("session.gamification.offLabel", "Label pilihan bebas")}${fText("session.gamification.onLabel", "Label pilihan aktif")}</div>
       <div class="grid3">${fNum("session.gamification.maxEnergy", "Energi maksimum", { min: 10, max: 1000 })}${fNum("session.gamification.wrongPenalty", "Kurang bila salah")}${fNum("session.gamification.partialPenalty", "Kurang bila sebagian")}
       ${fNum("session.gamification.streakSize", "Beruntun benar ke-", { min: 1, max: 100 })}${fNum("session.gamification.streakBonus", "Tambah energi", { hint: "0 = tanpa bonus" })}${fNum("session.gamification.hintCost", "Biaya hint")}</div>`,
      "Berlaku hanya pada mode Instan. Energi 0 langsung mengakhiri sesi (Game Over).") +
    card("Tingkat hasil", "fa-ranking-star",
      `<div class="stack">${draft.results.tiers.map((t, i) => `<div class="listrow" style="flex-wrap:wrap">
        <span class="lead">Skor ≥</span><input type="number" min="0" max="100" class="inp" style="width:5rem" value="${t.min}" data-tier="min" data-i="${i}" /><span class="lead">%</span>
        <input class="inp" style="flex:1;min-width:10rem" value="${esc(t.label)}" data-tier="label" data-i="${i}" />
        <select class="inp" style="width:8rem" data-tier="tone" data-i="${i}">${TONES.map(([v, l]) => `<option value="${v}" ${v === t.tone ? "selected" : ""}>${l}</option>`).join("")}</select>
        <button type="button" class="btn btn-r btn-sm" data-del="results.tiers" data-i="${i}" ${draft.results.tiers.length <= 1 ? "disabled" : ""}><i class="fa-solid fa-trash"></i></button></div>`).join("")}</div>
       <button type="button" class="btn btn-soft btn-sm" data-add="results.tiers"><i class="fa-solid fa-plus"></i> Tambah tingkat</button>`,
      "Lencana pada halaman hasil mengikuti skor tertinggi yang terpenuhi. Tingkat terbawah selalu berlaku untuk 0%.") +
    card("Fitur yang aktif", "fa-toggle-on",
      `<div class="grid2">${FEATURES.map(([k, l, h]) => fSwitch(`features.${k}`, l, h)).join("")}</div>
       <div class="grid3">${fNum("features.syncMinutes", "Cek perbaikan soal tiap (menit)", { min: 1, max: 60, hint: "Lebih jarang = pembacaan Firestore lebih hemat." })}</div>`) +
    card("Kategori pengaduan soal", "fa-flag",
      `<label class="fld"><span class="lab">Satu kategori per baris</span><textarea rows="6" class="inp" data-cats>${esc(draft.report.categories.join("\n"))}</textarea><span class="hint">Baris yang mengandung kata “Gambar” dipakai sebagai kategori otomatis saat mahasiswa melaporkan gambar yang tidak muncul.</span></label>`);
  ensureSavebars();
}

/* --------------------------------------------------------------- savebar */
function ensureSavebars() {
  ["cmsForm", "courseList", "sesiForm"].forEach(id => {
    const host = $(id)?.parentElement;
    if (!host) return;
    let bar = host.querySelector(":scope > .savebar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "savebar clean";
      bar.innerHTML = `<span style="font-size:.78rem;font-weight:700"><i class="fa-solid fa-pen-to-square" style="color:var(--accent)"></i> Ada perubahan yang belum disimpan</span>
        <span class="row"><button type="button" class="btn btn-g" data-act="discard">Batalkan</button><button type="button" class="btn btn-p" data-act="save"><i class="fa-solid fa-floppy-disk"></i> Simpan</button></span>`;
      host.appendChild(bar);
    }
  });
  refreshSavebars();
}
function refreshSavebars() {
  const d = isDirty();
  document.querySelectorAll(".savebar").forEach(b => b.classList.toggle("clean", !d));
}

async function save(btn) {
  const norm = mergeCms(draft);
  if (!norm.brand.siteName.trim()) throw new Error("Nama situs tidak boleh kosong.");
  if (!/^#[0-9a-f]{6}$/i.test(draft.theme.primary) || !/^#[0-9a-f]{6}$/i.test(draft.theme.accent)) throw new Error("Warna harus berformat #RRGGBB.");
  const annOut = { enabled: Boolean(ann.enabled && ann.text.trim()), text: ann.text.trim() };
  await CTX.DB().saveCms(norm, annOut);
  saved = norm;
  draft = clone(norm);
  savedAnn = clone(annOut);
  ann = clone(annOut);
  CTX.S.cmsSaved = true;
  window.IrisTheme?.apply(saved.theme);
  $("panelSiteName").textContent = saved.brand.siteName;
  CTX.onCoursesChanged?.();
  rerender();
  sendPreview();
  CTX.toast("Disimpan. Mahasiswa melihat perubahan saat memuat ulang halaman.", "success");
}

function discard() {
  draft = clone(saved);
  ann = clone(savedAnn);
  window.IrisTheme?.apply(saved.theme);
  paintBrand();
  rerender();
  sendPreview();
}

function rerender() {
  if (CTX.S.tab === "tampilan") renderStudio();
  else if (CTX.S.tab === "matkul") renderCourses();
  else if (CTX.S.tab === "sesi") renderSesi();
}

export function onTabCms(tab) {
  if (tab === "tampilan") renderStudio();
  if (tab === "matkul") renderCourses();
  if (tab === "sesi") renderSesi();
}

/* ------------------------------------------------------------------- init */
function readValue(el) {
  const t = el.dataset.type;
  if (t === "bool") return el.checked;
  if (t === "number") {
    const n = Number(el.value);
    return Number.isFinite(n) ? n : 0;
  }
  return el.value;
}

function listOf(path) { return getPath(draft, path); }

export function initCms(ctx) {
  CTX = ctx;
  const root = document;

  // ---- perubahan nilai (delegasi di seluruh panel) ----
  root.addEventListener("input", e => {
    const el = e.target;
    if (!el.closest("#tab-tampilan, #tab-matkul, #tab-sesi")) return;
    if (el.dataset.path) {
      setPath(draft, el.dataset.path, readValue(el));
      const pick = el.closest(".colorbox")?.querySelector("input[type=color]");
      if (pick && el.dataset.type === "color" && /^#[0-9a-f]{6}$/i.test(el.value)) pick.value = el.value;
      onChange();
    } else if (el.dataset.colorFor) {
      setPath(draft, el.dataset.colorFor, el.value.toLowerCase());
      const txt = el.closest(".colorbox").querySelector("[data-path]");
      if (txt) txt.value = el.value.toLowerCase();
      onChange();
    } else if (el.dataset.list) {
      listOf(el.dataset.list)[Number(el.dataset.i)] = el.value;
      onChange();
    } else if (el.dataset.link) {
      listOf("links")[Number(el.dataset.i)][el.dataset.link] = el.value;
      onChange();
    } else if (el.dataset.ann) {
      ann[el.dataset.ann] = el.type === "checkbox" ? el.checked : el.value;
      onChange();
    } else if (el.dataset.course) {
      draft.courses[Number(el.dataset.i)][el.dataset.course] = el.value;
      onChange();
    } else if (el.dataset.opt) {
      const it = listOf(el.dataset.opt)[Number(el.dataset.i)];
      it[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value;
      onChange();
    } else if (el.dataset.tier) {
      const t = draft.results.tiers[Number(el.dataset.i)];
      t[el.dataset.tier] = el.dataset.tier === "min" ? Number(el.value) : el.value;
      onChange();
    } else if (el.dataset.cats !== undefined) {
      draft.report.categories = el.value.split("\n");
      onChange();
    }
  });
  root.addEventListener("change", e => {
    const el = e.target;
    if (!el.closest("#tab-tampilan, #tab-matkul, #tab-sesi")) return;
    if (el.dataset.default) {
      setPath(draft, el.dataset.default, el.value);
      onChange();
    } else if (el.dataset.uploadFor) {
      const file = el.files?.[0];
      if (!file) return;
      const path = el.dataset.uploadFor;
      CTX.guard(null, async () => {
        CTX.toast("Mengunggah gambar…");
        const url = await CTX.DB().uploadPreparatImage(file, file.name, "brand");
        setPath(draft, path, url);
        renderStudio();
        onChange();
        CTX.toast("Gambar terunggah. Jangan lupa Simpan.", "success");
      });
    } else if (el.dataset.path && (el.dataset.type === "text" && el.tagName === "SELECT")) {
      // select tema/gaya: render ulang agar preset ikut sinkron
      if (sub === "tema") renderStudio();
    } else if (el.dataset.path && el.dataset.type === "color") {
      if (sub === "tema") renderStudio();
    } else if (el.dataset.cats !== undefined) {
      draft.report.categories = el.value.split("\n").map(s => s.trim()).filter(Boolean);
      onChange();
    } else if (el.dataset.course === "color") {
      renderCourses();
    }
  });

  // ---- klik: sub-tab, preset, reset, tambah, hapus, geser, simpan ----
  root.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.sub) {
      sub = b.dataset.sub;
      return renderStudio();
    }
    if (!b.closest("#tab-tampilan, #tab-matkul, #tab-sesi")) return;
    if (b.dataset.act === "save") return CTX.guard(b, () => save(b));
    if (b.dataset.act === "discard") return discard();
    if (b.dataset.preset !== undefined) {
      const p = PRESETS[Number(b.dataset.preset)];
      draft.theme.primary = p[1];
      draft.theme.accent = p[2];
      renderStudio();
      return onChange();
    }
    if (b.hasAttribute("data-reset-theme")) {
      draft.theme = clone(DEFAULT_CMS.theme);
      renderStudio();
      return onChange();
    }
    if (b.dataset.reset) {
      setPath(draft, b.dataset.reset, getPath(DEFAULT_CMS, b.dataset.reset));
      renderStudio();
      return onChange();
    }
    if (b.dataset.add) {
      const path = b.dataset.add;
      if (path === "guide.items") draft.guide.items.push("");
      else if (path === "links") draft.links.push({ label: "", url: "https://", icon: "fa-link" });
      else if (path === "results.tiers") draft.results.tiers.push({ min: 50, label: "Tingkat baru", tone: "sky" });
      rerender();
      return onChange();
    }
    if (b.dataset.del) {
      const list = listOf(b.dataset.del);
      const i = Number(b.dataset.i);
      if (b.dataset.del === "courses") {
        const c = list[i];
        const used = CTX.S.modules.filter(m => m.courseId === c.id).length;
        if (used && !confirm(`${used} modul masih tertaut ke "${c.name}". Hapus kelompok ini? (Modul tidak dihapus, hanya tampil tanpa kelompok.)`)) return;
      }
      list.splice(i, 1);
      rerender();
      return onChange();
    }
    if (b.dataset.move) {
      const list = listOf(b.dataset.move);
      const i = Number(b.dataset.i), j = i + Number(b.dataset.d);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      rerender();
      return onChange();
    }
  });
  $("addCourseBtn")?.addEventListener("click", () => {
    const n = draft.courses.length;
    draft.courses.push({ id: `mk_${Date.now().toString(36)}`, name: "", icon: "fa-book-medical", color: COURSE_COLORS[n % COURSE_COLORS.length] });
    renderCourses();
    onChange();
    $("courseList").querySelector(`[data-course="name"][data-i="${n}"]`)?.focus();
  });

  // ---- pratinjau ----
  const fr = $("prevFrame");
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || e.data?.type !== "iris-preview-ready") return;
    prevFrameReady = true;
    sendPreview();
  });
  $("prevReload")?.addEventListener("click", () => { prevFrameReady = false; fr.src = "index.html?preview=1&t=" + Date.now(); });
  $("prevPhone")?.addEventListener("click", () => { fr.classList.add("phone"); $("prevPhone").classList.add("active"); $("prevDesk").classList.remove("active"); });
  $("prevDesk")?.addEventListener("click", () => { fr.classList.remove("phone"); $("prevDesk").classList.add("active"); $("prevPhone").classList.remove("active"); });

  window.addEventListener("beforeunload", e => { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } });
}

export { mdLite, safeUrl }; // dipakai tes
