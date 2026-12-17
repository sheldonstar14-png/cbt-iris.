/* =========================================================
   CBT IRIS — PANEL PENGELOLA BERBASIS PERAN (js/admin.js)
   Peran dibaca dari Firestore (roles/{email}); tidak ada email di kode.
   Guard di sini hanya UX — keamanan sesungguhnya ada di firestore.rules.
   ========================================================= */
import "./firebase-config.js";
import { SITE_CONFIG } from "./site-config.js";
import { parseWithReport, validateDraft, dedupeKey, IRIS_TEMPLATE_TEXT, IRIS_AI_PROMPT } from "./question-parser.js";
import { mergeCms } from "./cms.js";
import { initCms, loadCms, getCms, onTabCms } from "./admin-cms.js";

const $ = id => document.getElementById(id);
const DB = () => window.IrisDB;
const FB = () => window.IrisFirebase;

const S = {
  user: null,
  role: null, // owner | admin | contributor
  modules: [],
  queue: [], // draf hasil parse
  managed: [], // soal modul yang sedang dikelola
  sel: new Set(), // id soal terpilih (aksi massal)
  drag: null,
  editing: null,
  proposals: [],
  reports: [],
  cur: null, // id modul yang sedang dikerjakan
  stats: { open: 0, pending: 0 },
  qstats: {} // statistik per soal modul yang sedang dikelola: { [qid]: { n, c, p, A..E } }
};
const isAdmin = () => S.role === "owner" || S.role === "admin";
const isOwner = () => S.role === "owner";

/* ---------------- util ---------------- */
const esc = (s = "") =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const qText = q => String(q?.question || q?.vignette || "").trim();
const isPrak = (q, mod) => (q?.engineType ? q.engineType === "praktikum" : mod?.type === "praktikum");
const modById = id => S.modules.find(m => m.id === id);
const fmtDate = ms => (ms ? new Date(ms).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "-");

function toast(msg, type = "info") {
  const box = $("adminToastBox");
  if (!box) return;
  const icon = { info: "fa-circle-info", success: "fa-circle-check", warn: "fa-triangle-exclamation", error: "fa-circle-xmark" }[type] || "fa-circle-info";
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<i class="fa-solid ${icon}"></i><span></span>`;
  el.querySelector("span").textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function download(filename, text, mime = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mime + ";charset=utf-8" }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const slug = s => String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "modul";

async function guard(btn, fn) {
  if (btn) btn.disabled = true;
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    toast(err.message || String(err), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* =========================================================
   AUTH & GERBANG AKSES
   ========================================================= */
function showGate(title, msg, { login = false, logout = false } = {}) {
  $("panel").classList.add("hidden");
  $("gate").classList.remove("hidden");
  $("gateTitle").textContent = title;
  $("gateMsg").textContent = msg;
  $("gateLoginBtn").classList.toggle("hidden", !login);
  $("gateLogoutBtn").classList.toggle("hidden", !logout);
}

async function onUser(user) {
  S.user = user;
  if (!user) return showGate("Panel Pengelola", "Masuk dengan akun Google yang sudah didaftarkan sebagai tim.", { login: true });

  showGate("Memeriksa akses…", user.email);
  const initialized = await DB().isInitialized();
  if (!initialized) {
    return showGate("Situs belum disiapkan", "Buka setup.html untuk mengklaim akun pemilik (owner) pertama.", { logout: true });
  }
  const r = await DB().getRole(user.email);
  if (!r) return showGate("Akses ditolak", `${user.email} belum terdaftar. Minta owner/admin menambahkan email ini.`, { logout: true });

  S.role = r.role;
  $("gate").classList.add("hidden");
  $("panel").classList.remove("hidden");
  $("panelWho").textContent = user.email;
  $("panelRole").textContent = { owner: "Owner", admin: "Admin", contributor: "Kontributor" }[S.role] || S.role;
  applyRoleUI();
  await initPanel();
}

function applyRoleUI() {
  document.querySelectorAll("[data-admin]").forEach(el => el.classList.toggle("hidden", !isAdmin()));
  document.querySelectorAll("[data-owner]").forEach(el => (el.hidden = !isOwner()));
  $("importModeNote").textContent = isAdmin() ? "" : "— soal akan masuk antrean persetujuan admin";
  $("publishBatchBtn").innerHTML = isAdmin()
    ? `<i class="fa-solid fa-database"></i> Publish ke Firestore`
    : `<i class="fa-solid fa-paper-plane"></i> Kirim Usulan`;
  $("usulanLabel").textContent = isAdmin() ? "Usulan" : "Usulan saya";
  $("whoAv").textContent = (S.user?.email || "?")[0].toUpperCase();
  if (!isAdmin()) setSeg("impor"); // kontributor hanya mengusulkan soal
}

/* =========================================================
   TAB
   ========================================================= */
const TAB_TITLES = {
  dasbor: ["Dasbor", "Ringkasan situs dan langkah cepat"],
  soal: ["Modul & Soal", "Kelola modul, soal, dan impor"],
  usulan: ["Usulan soal", "Soal dari kontributor menunggu persetujuan"],
  laporan: ["Laporan soal", "Masalah soal yang dilaporkan mahasiswa"],
  tampilan: ["Identitas & tampilan", "Semua teks, warna, dan isi halaman mahasiswa"],
  matkul: ["Mata kuliah", "Kelompokkan modul di beranda"],
  sesi: ["Sesi & fitur", "Mode, gamifikasi, hasil, dan fitur yang aktif"],
  tim: ["Tim & notifikasi", "Anggota, peran, dan penerima email"]
};

function openTab(name) {
  if (!isAdmin() && !["dasbor", "soal", "usulan"].includes(name)) name = "soal";
  document.querySelectorAll(".tab").forEach(t => t.classList.add("hidden"));
  $("tab-" + name)?.classList.remove("hidden");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  const [title, sub] = TAB_TITLES[name] || [name, ""];
  $("pageTitle").textContent = title;
  $("pageSub").textContent = sub;
  $("sidebar").classList.remove("open");
  $("scrim").classList.remove("open");
  S.tab = name;
  try { history.replaceState(null, "", "#" + name); } catch { /* abaikan */ }
  if (name === "dasbor") renderDashboard();
  if (name === "usulan") loadProposals();
  if (name === "laporan") loadReports();
  if (name === "tim") loadTeam();
  if (["tampilan", "matkul", "sesi"].includes(name)) onTabCms(name);
}

function setSeg(seg) {
  document.querySelectorAll("#soalSeg button").forEach(b => b.classList.toggle("active", b.dataset.seg === seg));
  $("seg-impor").classList.toggle("hidden", seg !== "impor");
  $("seg-kelola").classList.toggle("hidden", seg !== "kelola" || !isAdmin());
}

/* =========================================================
   MODUL
   ========================================================= */
const STATUS_LABEL = { active: "Aktif", upcoming: "Akan Datang", draft: "Draf", archived: "Diarsipkan" };

async function loadModules() {
  S.modules = await DB().fetchModules();
  const usable = isAdmin() ? S.modules : S.modules.filter(m => ["active", "upcoming"].includes(m.status || "active"));
  const opts = usable.map(m => `<option value="${esc(m.id)}">${esc(m.title)} (${m.type === "praktikum" ? "Praktikum" : "CBT"}${m.status && m.status !== "active" ? ", " + STATUS_LABEL[m.status] : ""})</option>`).join("");
  const empty = `<option value="">— belum ada modul —</option>`;
  $("targetModuleSelect").innerHTML = opts || empty;
  $("manageModuleSelect").innerHTML = opts || empty;
  if (!S.cur || !usable.some(m => m.id === S.cur)) S.cur = usable[0]?.id || null;
  if (S.cur) {
    $("targetModuleSelect").value = S.cur;
    $("manageModuleSelect").value = S.cur;
  }
  syncPrakPreset();
  renderModuleList();
  renderCurHeader();
}

/** Pilih modul yang dikerjakan: menyelaraskan daftar, header, kelola soal, dan modul tujuan impor */
async function selectModule(id, { load = true } = {}) {
  S.cur = id;
  S.sel.clear();
  if (id) {
    $("targetModuleSelect").value = id;
    $("manageModuleSelect").value = id;
  }
  syncPrakPreset();
  renderModuleList();
  renderCurHeader();
  if (load && isAdmin()) await loadManager();
}

function renderCurHeader() {
  const m = modById(S.cur);
  const box = $("curActions");
  if (!m) {
    $("curTitle").innerHTML = `<i class="fa-solid fa-folder-open"></i> Belum ada modul`;
    $("curMeta").textContent = isAdmin() ? "Buat modul baru di kolom kiri untuk mulai menambahkan soal." : "Minta admin membuat modul terlebih dahulu.";
    box.innerHTML = "";
    return;
  }
  const st = m.status || "active";
  $("curTitle").innerHTML = `<i class="fa-solid ${m.type === "praktikum" ? "fa-microscope" : "fa-stethoscope"}"></i> ${esc(m.title)}`;
  const course = (getCms()?.courses || []).find(c => c.id === m.courseId);
  $("curMeta").innerHTML = [
    `<span class="pill accent">${m.type === "praktikum" ? "Praktikum" : "CBT"}</span>`,
    `<span class="pill ${st === "active" ? "ok" : st === "upcoming" ? "warn" : ""}">${STATUS_LABEL[st]}</span>`,
    course ? `<span class="pill">${esc(course.name)}</span>` : "",
    `<span>${m.questionCount || 0} soal aktif</span>`,
    m.description ? `<span>· ${esc(m.description)}</span>` : ""
  ].join(" ");
  box.innerHTML = isAdmin()
    ? `<select data-mod-status="${esc(m.id)}" class="inp" style="width:auto" title="Status modul">
        ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === st ? "selected" : ""}>${v}</option>`).join("")}
      </select>
      <button class="btn btn-g btn-sm" data-mod-edit="${esc(m.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
      <button class="btn btn-g btn-sm" data-mod-export="${esc(m.id)}"><i class="fa-solid fa-download"></i> Ekspor</button>
      <button class="btn btn-r btn-sm" data-mod-del="${esc(m.id)}"><i class="fa-solid fa-trash"></i></button>`
    : "";
}

function renderModuleList() {
  const box = $("moduleList");
  if (S.modules.length === 0) {
    return (box.innerHTML = `<div class="empty"><i class="fa-regular fa-folder-open"></i>Belum ada modul.<br>${isAdmin() ? "Klik <b>Modul baru</b> untuk memulai." : ""}</div>`);
  }
  const courses = getCms()?.courses || [];
  box.innerHTML = S.modules
    .filter(m => isAdmin() || ["active", "upcoming"].includes(m.status || "active"))
    .map(m => {
      const st = m.status || "active";
      const c = courses.find(x => x.id === m.courseId);
      return `<div class="mod ${S.cur === m.id ? "active" : ""} ${st !== "active" ? "off" : ""}" data-mod="${esc(m.id)}" ${isAdmin() ? 'draggable="true"' : ""} role="button" tabindex="0">
        <div class="t">${isAdmin() ? '<i class="fa-solid fa-grip-vertical grip"></i>' : ""}<span style="min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(m.title)}</span></div>
        <div class="m"><span class="pill accent">${m.type === "praktikum" ? "Praktikum" : "CBT"}</span><span>${m.questionCount || 0} soal</span>
          ${st !== "active" ? `<span class="pill ${st === "upcoming" ? "warn" : ""}">${STATUS_LABEL[st]}</span>` : ""}
          ${c ? `<span class="pill" style="color:${esc(c.color)}">${esc(c.name)}</span>` : ""}</div>
      </div>`;
    })
    .join("");
}

function initModules() {
  $("newModToggle").addEventListener("click", () => {
    $("createModuleForm").classList.toggle("hidden");
    if (!$("createModuleForm").classList.contains("hidden")) $("newModTitle").focus();
  });
  $("createModuleForm").addEventListener("submit", e => {
    e.preventDefault();
    guard(e.submitter, async () => {
      const title = $("newModTitle").value.trim();
      if (!title) return;
      const id = `${slug(title)}_${Date.now().toString(36)}`;
      const order = S.modules.reduce((mx, m) => Math.max(mx, Number(m.order) || 0), 0) + 1;
      await DB().saveModule({ id, title, description: $("newModDesc").value.trim(), type: $("newModEngine").value, status: "active", order });
      $("createModuleForm").reset();
      $("createModuleForm").classList.add("hidden");
      S.cur = id;
      await loadModules();
      await selectModule(id);
      toast("Modul disimpan.", "success");
    });
  });

  // pilih modul + seret untuk mengubah urutan
  const list = $("moduleList");
  list.addEventListener("click", e => {
    const el = e.target.closest("[data-mod]");
    if (el) selectModule(el.dataset.mod).catch(err => toast(err.message, "error"));
  });
  let dragMod = null;
  const clear = () => list.querySelectorAll(".mod").forEach(r => r.classList.remove("dragover"));
  list.addEventListener("dragstart", e => {
    const el = e.target.closest?.("[data-mod]");
    if (!el) return;
    dragMod = el.dataset.mod;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragMod);
  });
  list.addEventListener("dragend", () => { clear(); dragMod = null; });
  list.addEventListener("dragover", e => {
    const el = e.target.closest?.("[data-mod]");
    if (!el || !dragMod) return;
    e.preventDefault();
    clear();
    el.classList.add("dragover");
  });
  list.addEventListener("drop", e => {
    const el = e.target.closest?.("[data-mod]");
    if (!el || !dragMod) return;
    e.preventDefault();
    const from = dragMod, to = el.dataset.mod;
    clear();
    dragMod = null;
    if (from === to) return;
    const ids = S.modules.map(m => m.id).filter(id => id !== from);
    const rect = el.getBoundingClientRect();
    ids.splice(ids.indexOf(to) + (e.clientY > rect.top + rect.height / 2 ? 1 : 0), 0, from);
    guard(null, async () => {
      await DB().setModuleOrder(ids);
      await loadModules();
      toast("Urutan modul disimpan.", "success");
    });
  });

  $("curActions").addEventListener("change", e => {
    const id = e.target.dataset.modStatus;
    if (!id) return;
    guard(null, async () => {
      await DB().updateModuleMeta(id, { status: e.target.value });
      await loadModules();
      toast("Status modul diubah.", "success");
    });
  });

  $("curActions").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.modEdit) {
      openModEdit(modById(d.modEdit));
    } else if (d.modExport) {
      guard(b, async () => {
        const data = await DB().exportModule(d.modExport);
        download(`backup_${slug(data.module.title)}_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json");
        toast(`${data.questions.length} soal diekspor.`, "success");
      });
    } else if (d.modDel) {
      const m = modById(d.modDel);
      if (!confirm(`Hapus modul "${m?.title}" beserta SEMUA soalnya? Tindakan ini permanen.\n\nSaran: ekspor/arsipkan dulu.`)) return;
      guard(b, async () => {
        await DB().deleteModule(m.id);
        S.cur = null;
        await loadModules();
        if (S.cur) await selectModule(S.cur);
        toast("Modul dihapus.", "success");
      });
    }
  });

  document.querySelectorAll("#soalSeg button").forEach(b => b.addEventListener("click", () => setSeg(b.dataset.seg)));
}

/* =========================================================
   IMPOR SOAL
   ========================================================= */
function syncPrakPreset() {
  const m = modById($("targetModuleSelect").value);
  $("prakFieldPreset").classList.toggle("hidden", m?.type !== "praktikum");
}

async function extractPdfText(file) {
  const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let out = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    let line = "";
    let lastY = null;
    const flush = () => { if (line.trim()) out += line.trim() + "\n"; line = ""; };
    for (const it of content.items) {
      if (typeof it.str !== "string") continue;
      const y = it.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) flush();
      line += it.str;
      lastY = y;
      if (it.hasEOL) flush();
    }
    flush();
    out += "\n";
  }
  return out;
}

function runParse() {
  const mod = modById($("targetModuleSelect").value);
  const res = parseWithReport(
    $("rawImportTextarea").value,
    mod?.type || "cbt",
    $("defaultTopicInput").value.trim() || "Umum",
    $("prakFieldPreset").value || "3col"
  );
  return res;
}

function renderReport(res) {
  const box = $("parseReport");
  box.classList.remove("hidden");
  const bad = res.items.filter(q => validateDraft(q).errors.length);
  const lines = [];
  lines.push(`<b>Format terdeteksi:</b> ${esc(res.format)} · <b>${res.items.length}</b> soal terbaca${bad.length ? `, <b class="text-rose-600">${bad.length} bermasalah</b>` : ""}`);
  res.items.forEach((q, i) => {
    const v = validateDraft(q);
    const where = q._line ? `baris ${q._line}` : `soal #${i + 1}`;
    v.errors.forEach(m => lines.push(`<span class="text-rose-600">✖ ${where}: ${esc(m)}</span>`));
    v.warnings.forEach(m => lines.push(`<span class="text-amber-600">⚠ ${where}: ${esc(m)}</span>`));
  });
  res.issues.forEach(is => lines.push(`<span class="${is.level === "error" ? "text-rose-600" : "text-amber-600"}">${is.level === "error" ? "✖" : "⚠"} baris ${is.line}: ${esc(is.message)}</span>`));
  if (res.items.length === 0) lines.push(`<span class="text-rose-600">Tidak ada soal terbaca. Gunakan Format Iris (unduh template) atau JSON.</span>`);
  box.className = `text-xs rounded-xl border p-3 space-y-1 ${bad.length || res.items.length === 0 ? "border-rose-300 bg-rose-50 dark:bg-rose-950/20" : "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/20"}`;
  box.innerHTML = lines.join("<br>");
}

async function markDuplicates() {
  const moduleId = $("targetModuleSelect").value;
  const seen = new Set();
  if (moduleId) {
    try {
      (await DB().fetchQuestionsByModule(moduleId)).forEach(q => seen.add(dedupeKey(q)));
    } catch { /* kontributor tidak punya akses baca? soal publik, jadi aman */ }
  }
  S.queue.forEach(q => {
    const k = dedupeKey(q);
    q._dup = !!k && seen.has(k);
    if (k) seen.add(k);
  });
}

function renderPreview() {
  const card = $("previewCard");
  card.classList.toggle("hidden", S.queue.length === 0);
  $("previewCount").textContent = S.queue.length;
  $("previewList").innerHTML = S.queue
    .map((q, i) => {
      const v = validateDraft(q);
      const border = v.errors.length ? "border-rose-400" : q._dup ? "border-amber-400" : "border-slate-200 dark:border-slate-800";
      const opts = q.engineType === "praktikum"
        ? (q.praktikumSlots || []).map(s => `${esc(s.label)}: ${esc(s.acceptedAnswers.join(" | "))}`).join("<br>")
        : Object.entries(q.options || {}).map(([k, t]) => `<span class="${(q.correctAnswers || []).includes(k) ? "font-bold text-emerald-600" : ""}">${k}. ${esc(t)}</span>`).join("<br>");
      return `<div class="rounded-xl border ${border} p-3 text-xs space-y-1">
        <div class="flex justify-between gap-2"><b>${i + 1}. ${esc(qText(q).slice(0, 200))}</b>
          <button class="btn btn-g !py-0.5" data-prev-del="${i}"><i class="fa-solid fa-trash"></i></button></div>
        <div class="text-[11px] text-slate-500">${esc(q.topic)} · ${q.engineType}${q.source ? " · " + esc(q.source) : ""}${(q.explanationImages || []).length ? ` · 🖼 ${q.explanationImages.length} gambar pembahasan` : ""}</div>
        <div class="text-[11px]">${opts}</div>
        ${q._dup ? `<div class="text-amber-600">⚠ Soal ini sudah ada di modul (akan dilewati bila "Lewati soal ganda" aktif).</div>` : ""}
        ${v.errors.map(m => `<div class="text-rose-600">✖ ${esc(m)}</div>`).join("")}
        ${v.warnings.map(m => `<div class="text-amber-600">⚠ ${esc(m)}</div>`).join("")}
        <div class="flex gap-1 items-center"><input class="inp !py-1 !text-[11px]" data-prev-img="${i}" placeholder="URL gambar (opsional)" value="${esc(q.imageUrl || "")}" />
          <label class="btn btn-g !py-1 cursor-pointer">Unggah<input type="file" accept="image/*" class="hidden" data-prev-up="${i}" /></label></div>
      </div>`;
    })
    .join("");
  $("publishBatchBtn").disabled = S.queue.length === 0;
}

function initImport() {
  $("targetModuleSelect").addEventListener("change", syncPrakPreset);

  $("fileInput").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ext = file.name.split(".").pop().toLowerCase();
      let text;
      if (ext === "docx") {
        if (!window.mammoth) throw new Error("Library DOCX belum termuat.");
        text = (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value || "";
      } else if (ext === "pdf") {
        if (!window.pdfjsLib) throw new Error("Library PDF belum termuat.");
        text = await extractPdfText(file);
      } else text = await file.text();
      $("rawImportTextarea").value = text;
      toast(`"${file.name}" dibaca. Klik Cek Format / Parse.`, "success");
    } catch (err) {
      toast("Gagal membaca file: " + err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  $("checkFormatBtn").addEventListener("click", () => renderReport(runParse()));

  $("parseRawBtn").addEventListener("click", () =>
    guard($("parseRawBtn"), async () => {
      const res = runParse();
      renderReport(res);
      S.queue = res.items;
      await markDuplicates();
      renderPreview();
      if (res.items.length === 0) toast("Tidak ada soal valid yang terbaca.", "warn");
    })
  );

  $("previewList").addEventListener("click", e => {
    const b = e.target.closest("[data-prev-del]");
    if (!b) return;
    S.queue.splice(Number(b.dataset.prevDel), 1);
    renderPreview();
  });
  $("previewList").addEventListener("change", e => {
    const t = e.target;
    if (t.dataset.prevImg !== undefined) {
      S.queue[Number(t.dataset.prevImg)].imageUrl = t.value.trim();
      renderPreview();
    } else if (t.dataset.prevUp !== undefined) {
      const i = Number(t.dataset.prevUp);
      const f = t.files?.[0];
      if (!f) return;
      guard(null, async () => {
        toast("Mengunggah gambar…");
        S.queue[i].imageUrl = await DB().uploadPreparatImage(f, f.name);
        renderPreview();
        toast("Gambar terunggah.", "success");
      });
    }
  });

  $("publishBatchBtn").addEventListener("click", () =>
    guard($("publishBatchBtn"), async () => {
      const moduleId = $("targetModuleSelect").value;
      if (!moduleId) return toast("Pilih modul tujuan.", "warn");
      let items = S.queue.slice();
      const bad = items.filter(q => validateDraft(q).errors.length).length;
      if (bad) return toast(`${bad} draf masih bermasalah. Perbaiki atau hapus dulu.`, "error");
      if ($("skipDupChk").checked) {
        const before = items.length;
        items = items.filter(q => !q._dup);
        if (items.length < before) toast(`${before - items.length} soal ganda dilewati.`, "info");
      }
      if (items.length === 0) return toast("Tidak ada soal baru untuk disimpan.", "warn");

      if (isAdmin()) {
        await DB().saveQuestionsBatch(moduleId, items, S.user);
        toast(`${items.length} soal dipublikasikan.`, "success");
      } else {
        await DB().submitProposals(moduleId, modById(moduleId)?.title, items, S.user);
        toast(`${items.length} soal dikirim ke antrean admin.`, "success");
      }
      S.queue = [];
      $("rawImportTextarea").value = "";
      $("parseReport").classList.add("hidden");
      renderPreview();
      await loadModules();
      if (isAdmin() && $("manageModuleSelect").value === moduleId) loadManager();
    })
  );

  $("dlTemplateBtn").addEventListener("click", () => download("template-format-iris.txt", IRIS_TEMPLATE_TEXT));
  $("copyPromptBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(IRIS_AI_PROMPT);
      toast("Prompt disalin. Tempel ke ChatGPT/Claude beserta materimu.", "success");
    } catch {
      download("prompt-ai-format-iris.txt", IRIS_AI_PROMPT);
    }
  });

  $("photoInput").addEventListener("change", async e => {
    const files = [...(e.target.files || [])];
    for (const f of files) {
      const row = document.createElement("div");
      row.textContent = `${f.name}: mengunggah…`;
      $("photoResults").appendChild(row);
      try {
        const url = await DB().uploadPreparatImage(f, f.name);
        row.innerHTML = `${esc(f.name)}: <input readonly class="inp !py-0.5 !text-[10px]" value="${esc(url)}" onclick="this.select()" />`;
      } catch (err) {
        row.textContent = `${f.name}: gagal (${err.message})`;
      }
    }
    e.target.value = "";
  });
}

/* =========================================================
   KELOLA SOAL (admin)
   ========================================================= */
async function loadManager() {
  const id = $("manageModuleSelect").value;
  const box = $("manageList");
  if (!id) return (box.innerHTML = `<p class="text-slate-400 italic">Pilih modul.</p>`);
  box.innerHTML = `<p class="text-slate-400">Memuat…</p>`;
  const [managed, qstats] = await Promise.all([
    DB().fetchQuestionsByModule(id),
    DB().fetchModuleStats(id).catch(() => ({})) // 1 pembacaan
  ]);
  S.managed = managed;
  S.qstats = qstats || {};
  renderManager();
}

/* =========================================================
   STATISTIK PER SOAL (dari jawaban mahasiswa, dikirim saat sesi selesai)
   ========================================================= */
const STAT_MIN_N = 10; // statistik baru dianggap bermakna setelah dijawab minimal 10 kali
const LETTERS = ["A", "B", "C", "D", "E"];

function statInfo(q) {
  const st = S.qstats[q.id];
  if (!st || !st.n) return null;
  const n = st.n;
  const pct = Math.round(((st.c || 0) / n) * 100);
  const keys = Array.isArray(q.correctAnswers) ? q.correctAnswers : q.correctAnswer ? [q.correctAnswer] : [];
  const letters = LETTERS.filter(L => (q.options || {})[L]);
  const share = L => (st[L] || 0) / n;
  const bestKey = Math.max(0, ...keys.map(share));
  // Opsi BUKAN kunci yang lebih sering dipilih daripada kuncinya → kunci perlu dicek / soal menjebak
  const rival = letters.filter(L => !keys.includes(L)).sort((a, b) => share(b) - share(a))[0];
  const suspicious = n >= STAT_MIN_N && keys.length > 0 && rival && share(rival) > bestKey;
  return { n, pct, keys, letters, share, rival, suspicious, partial: st.p || 0 };
}

const pctColor = p => (p >= 70 ? "#059669" : p >= 40 ? "#d97706" : "#e11d48");

function statLineHtml(q, mod) {
  const si = statInfo(q);
  if (!si) return `<div class="lead" style="margin:-.25rem 0 .45rem 2.55rem;font-size:.68rem;opacity:.7">📊 Belum ada data jawaban</div>`;
  const dist = isPrak(q, mod)
    ? ""
    : " · " + si.letters
        .map(L => {
          const t = `${L} ${Math.round(si.share(L) * 100)}%`;
          return si.keys.includes(L) ? `<b style="color:#059669">${t}✓</b>` : L === si.rival && si.suspicious ? `<b style="color:#e11d48">${t}</b>` : t;
        })
        .join(" · ");
  const few = si.n < STAT_MIN_N ? ` <span style="opacity:.7">(data masih sedikit)</span>` : "";
  const flag = si.suspicious ? ` <span class="pill warn">⚠ kunci perlu dicek</span>` : "";
  return `<div class="lead" style="margin:-.25rem 0 .45rem 2.55rem;font-size:.68rem">📊 <b style="color:${pctColor(si.pct)}">${si.pct}% benar</b> · ${si.n} jawaban${few}${dist}${flag}</div>`;
}

function renderStatsPanel() {
  const box = $("statsPanel");
  if (!box) return;
  const mod = modById($("manageModuleSelect").value);
  const withData = S.managed.filter(q => !q.archived && statInfo(q));
  const totalAnswers = withData.reduce((n, q) => n + statInfo(q).n, 0);
  if (!withData.length) {
    box.innerHTML = `<div class="lead" style="margin-bottom:.7rem">📊 Statistik jawaban mahasiswa akan muncul di sini setelah ada sesi latihan yang diselesaikan.</div>`;
    return;
  }
  const ranked = withData
    .map(q => ({ q, si: statInfo(q), no: S.managed.indexOf(q) + 1 }))
    .filter(x => x.si.n >= STAT_MIN_N && (x.si.suspicious || x.si.pct < 50))
    .sort((a, b) => Number(b.si.suspicious) - Number(a.si.suspicious) || a.si.pct - b.si.pct)
    .slice(0, 15);
  const rows = ranked.length
    ? ranked
        .map(({ q, si, no }) => {
          const reason = si.suspicious
            ? `Lebih banyak memilih <b>${si.rival}</b> (${Math.round(si.share(si.rival) * 100)}%) daripada kunci <b>${si.keys.join(", ")}</b>`
            : `Hanya ${si.pct}% yang menjawab benar`;
          return `<div class="listrow" style="justify-content:space-between;gap:.6rem">
            <div style="min-width:0"><b>#${no}</b> ${esc(qText(q).slice(0, 110))}${qText(q).length > 110 ? "…" : ""}
              <div class="lead" style="font-size:.68rem;margin-top:.15rem">${si.suspicious ? "⚠ " : ""}${reason} · ${si.n} jawaban</div></div>
            <button class="btn btn-soft btn-sm" data-stat-edit="${esc(q.id)}" style="flex:none"><i class="fa-solid fa-pen"></i> Cek</button>
          </div>`;
        })
        .join("")
    : `<div class="lead">Belum ada soal yang mencurigakan. 👍</div>`;
  box.innerHTML = `<details class="card" style="margin:0 0 .8rem;padding:.2rem .9rem" ${ranked.some(x => x.si.suspicious) ? "open" : ""}>
      <summary style="cursor:pointer;font-weight:800;font-size:.84rem;padding:.65rem 0">📊 Soal yang perlu dicek
        ${ranked.length ? `<span class="pill warn">${ranked.length}</span>` : ""}
        <span class="lead" style="font-weight:600">· dari ${totalAnswers} jawaban mahasiswa di ${withData.length} soal</span></summary>
      <p class="lead" style="margin:0 0 .5rem">Diurutkan dari yang paling mencurigakan. Hanya soal yang sudah dijawab minimal ${STAT_MIN_N} kali. Statistik satu soal otomatis direset saat kunci atau opsinya diubah.</p>
      <div class="stack" style="padding-bottom:.8rem">${rows}</div>
    </details>`;
}

function visibleManaged() {
  const term = $("manageSearch").value.trim().toLowerCase();
  const showArch = $("showArchivedChk").checked;
  return S.managed.filter(q => (showArch || !q.archived) && (!term || (qText(q) + " " + (q.topic || "")).toLowerCase().includes(term)));
}

function renderManager() {
  const mod = modById($("manageModuleSelect").value);
  const list = visibleManaged();
  S.sel = new Set([...S.sel].filter(id => S.managed.some(q => q.id === id)));
  $("manageList").innerHTML =
    list.length === 0
      ? `<div class="empty"><i class="fa-regular fa-file-lines"></i>${S.managed.length ? "Tidak ada soal yang cocok dengan pencarian." : "Belum ada soal di modul ini. Buka <b>Impor soal</b> untuk menambahkan."}</div>`
      : list
          .map(
            (q, i) => `<div draggable="true" data-qid="${esc(q.id)}" class="qrow ${q.archived ? "opacity-60" : ""}">
        <div class="flex flex-col items-center gap-1.5 pt-0.5 select-none">
          <input type="checkbox" data-q-sel="${esc(q.id)}" ${S.sel.has(q.id) ? "checked" : ""} />
          <span class="cursor-grab" style="color:var(--mut)" title="Seret untuk mengubah urutan"><i class="fa-solid fa-grip-vertical"></i></span>
        </div>
        <div style="flex:1;min-width:0">
          <div class="row" style="flex-wrap:nowrap;align-items:flex-start;gap:.55rem">
            <span class="qno">${i + 1}</span>
            <div style="font-weight:600;line-height:1.4">${esc(qText(q).slice(0, 180))} ${q.archived ? `<span class="pill warn">diarsipkan</span>` : ""}</div>
          </div>
          <div class="lead" style="margin:.3rem 0 .45rem 2.55rem"><span class="pill">${esc(q.topic || "Umum")}</span> ${isPrak(q, mod) ? "Praktikum" : "CBT"}${q.source ? " · " + esc(q.source) : ""}${q.createdBy ? " · oleh " + esc(q.createdBy) : ""}</div>
          ${statLineHtml(q, mod)}
          <div class="row" style="gap:.3rem;margin-left:2.55rem">
            <button class="btn btn-g btn-sm" data-q-up="${esc(q.id)}" title="Naikkan"><i class="fa-solid fa-arrow-up"></i></button>
            <button class="btn btn-g btn-sm" data-q-down="${esc(q.id)}" title="Turunkan"><i class="fa-solid fa-arrow-down"></i></button>
            <button class="btn btn-soft btn-sm" data-q-edit="${esc(q.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
            <button class="btn btn-g btn-sm" data-q-dup="${esc(q.id)}">Gandakan</button>
            <button class="btn btn-g btn-sm" data-q-arch="${esc(q.id)}">${q.archived ? "Pulihkan" : "Arsipkan"}</button>
            <button class="btn btn-r btn-sm" data-q-del="${esc(q.id)}"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div></div>`
          )
          .join("");
  updateBulkBar();
  renderStatsPanel();
}

function updateBulkBar() {
  $("bulkBar").classList.toggle("hidden", S.sel.size === 0);
  $("bulkCount").textContent = S.sel.size;
  const vis = visibleManaged();
  $("selectAllChk").checked = vis.length > 0 && vis.every(q => S.sel.has(q.id));
}

// Terapkan urutan baru untuk soal yang tampil; soal tersembunyi (arsip/hasil filter) tetap di slotnya
async function applyVisibleOrder(newVisibleIds) {
  const visIds = new Set(visibleManaged().map(q => q.id));
  const queue = [...newVisibleIds];
  const fullIds = S.managed.map(q => (visIds.has(q.id) ? queue.shift() : q.id));
  const byId = new Map(S.managed.map(q => [q.id, q]));
  const moduleId = $("manageModuleSelect").value;
  const prev = S.managed.map(q => ({ id: q.id, order: q.order }));
  S.managed = fullIds.map((id, i) => ({ ...byId.get(id), order: i + 1 })); // tampil langsung
  renderManager();
  try {
    await DB().reorderQuestions(moduleId, fullIds, prev);
    toast("Urutan disimpan.", "success");
  } catch (err) {
    toast("Gagal menyimpan urutan: " + err.message, "error");
    await loadManager();
  }
}

function sortedIds(mode) {
  const list = visibleManaged().slice();
  if (mode === "topic") {
    // ikut urutan topik yang diatur di "Topik / Submodul"; topik yang belum diatur menyusul sesuai abjad
    const to = modById($("manageModuleSelect").value)?.topicOrder || [];
    const rk = q => { const i = to.indexOf((q.topic || "Umum").trim()); return i < 0 ? 9999 : i; };
    list.sort((a, b) => rk(a) - rk(b) || String(a.topic || "").localeCompare(String(b.topic || ""), "id") || (a.order ?? 0) - (b.order ?? 0));
  }
  else if (mode === "alpha") list.sort((a, b) => qText(a).localeCompare(qText(b), "id"));
  else if (mode === "reverse") list.reverse();
  else if (mode === "shuffle") for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list.map(q => q.id);
}

function initManager() {
  $("manageModuleSelect").addEventListener("change", () => { selectModule($("manageModuleSelect").value).catch(() => {}); });
  $("manageSearch").addEventListener("input", renderManager);
  $("showArchivedChk").addEventListener("change", renderManager);

  $("manageSort").addEventListener("change", e => {
    const mode = e.target.value;
    e.target.value = "";
    if (!mode) return;
    if (!confirm("Ubah urutan soal yang tampil sekarang?")) return;
    applyVisibleOrder(sortedIds(mode));
  });

  $("selectAllChk").addEventListener("change", e => {
    visibleManaged().forEach(q => (e.target.checked ? S.sel.add(q.id) : S.sel.delete(q.id)));
    renderManager();
  });

  $("manageList").addEventListener("change", e => {
    const id = e.target.dataset.qSel;
    if (!id) return;
    e.target.checked ? S.sel.add(id) : S.sel.delete(id);
    updateBulkBar();
  });

  $("statsPanel")?.addEventListener("click", e => {
    const b = e.target.closest("[data-stat-edit]");
    if (!b) return;
    const q = S.managed.find(x => x.id === b.dataset.statEdit);
    if (q) openEdit(q);
  });

  // ----- seret & lepas -----
  const list = $("manageList");
  list.addEventListener("dragstart", e => {
    const row = e.target.closest?.(".qrow");
    if (!row) return;
    S.drag = row.dataset.qid;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", S.drag);
    row.classList.add("opacity-40");
  });
  list.addEventListener("dragend", e => {
    e.target.closest?.(".qrow")?.classList.remove("opacity-40");
    list.querySelectorAll(".qrow").forEach(r => r.classList.remove("ring-2", "ring-brand-500"));
    S.drag = null;
  });
  list.addEventListener("dragover", e => {
    const row = e.target.closest?.(".qrow");
    if (!row || !S.drag) return;
    e.preventDefault();
    list.querySelectorAll(".qrow").forEach(r => r.classList.remove("ring-2", "ring-brand-500"));
    row.classList.add("ring-2", "ring-brand-500");
  });
  list.addEventListener("drop", e => {
    const row = e.target.closest?.(".qrow");
    if (!row || !S.drag) return;
    e.preventDefault();
    const from = S.drag;
    const to = row.dataset.qid;
    if (from === to) return;
    const ids = visibleManaged().map(q => q.id).filter(id => id !== from);
    const rect = row.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    ids.splice(ids.indexOf(to) + (after ? 1 : 0), 0, from);
    applyVisibleOrder(ids);
  });

  // ----- tombol per baris -----
  list.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const moduleId = $("manageModuleSelect").value;
    const d = b.dataset;
    const id = d.qEdit || d.qArch || d.qDel || d.qDup || d.qUp || d.qDown;
    const q = S.managed.find(x => x.id === id);
    if (!q) return;
    if (d.qUp || d.qDown) {
      const ids = visibleManaged().map(x => x.id);
      const i = ids.indexOf(id);
      const j = d.qUp ? i - 1 : i + 1;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      return applyVisibleOrder(ids);
    }
    if (d.qEdit) openEdit(q);
    else if (d.qDup)
      guard(b, async () => { await DB().duplicateQuestion(moduleId, q, S.user); await loadManager(); await loadModules(); toast("Soal digandakan.", "success"); });
    else if (d.qArch)
      guard(b, async () => { await DB().setQuestionArchived(moduleId, q.id, !q.archived, S.user); await loadManager(); await loadModules(); });
    else if (d.qDel) {
      if (!confirm("Hapus soal ini secara permanen? (Gunakan Arsipkan bila ragu)")) return;
      guard(b, async () => { await DB().deleteQuestion(moduleId, q.id); await loadManager(); await loadModules(); });
    }
  });

  // ----- aksi massal -----
  $("bulkBar").addEventListener("click", e => {
    const b = e.target.closest("[data-bulk]");
    if (!b) return;
    const ids = [...S.sel];
    const moduleId = $("manageModuleSelect").value;
    const act = b.dataset.bulk;
    guard(b, async () => {
      if (act === "topic") {
        const t = prompt(`Topik baru untuk ${ids.length} soal:`, "");
        if (!t || !t.trim()) return;
        await DB().bulkUpdateQuestions(moduleId, ids, { topic: t.trim() }, S.user);
      } else if (act === "move") {
        const others = S.modules.filter(m => m.id !== moduleId);
        if (others.length === 0) return toast("Tidak ada modul lain.", "warn");
        const pick = prompt("Pindahkan ke modul nomor:\n" + others.map((m, i) => `${i + 1}. ${m.title}`).join("\n"), "1");
        const target = others[Number(pick) - 1];
        if (!target) return;
        await DB().moveQuestions(moduleId, target.id, ids, S.user);
      } else if (act === "archive") await DB().bulkUpdateQuestions(moduleId, ids, { archived: true }, S.user);
      else if (act === "restore") await DB().bulkUpdateQuestions(moduleId, ids, { archived: false }, S.user);
      else if (act === "delete") {
        if (!confirm(`Hapus permanen ${ids.length} soal? Tidak bisa dibatalkan.`)) return;
        await DB().bulkDeleteQuestions(moduleId, ids);
      }
      S.sel.clear();
      toast("Selesai.", "success");
      await loadManager();
      await loadModules();
    });
  });

  // ----- topik / submodul -----
  $("topicManagerBtn").addEventListener("click", () => { renderTopicModal(); $("topicModal").classList.remove("hidden"); });
  $("topicClose").addEventListener("click", () => $("topicModal").classList.add("hidden"));
  // seret & lepas: pindahkan 1 topik (beserta semua soalnya) ke posisi baru
  let dragTopic = null;
  const clearDrop = () => $("topicList").querySelectorAll(".topicRow").forEach(r => r.classList.remove("ring-2", "ring-brand-500"));
  $("topicList").addEventListener("dragstart", e => {
    const r = e.target.closest?.("[data-topic-row]");
    if (!r) return;
    dragTopic = r.dataset.topicRow;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragTopic);
    r.classList.add("opacity-50");
  });
  $("topicList").addEventListener("dragend", e => { e.target.closest?.("[data-topic-row]")?.classList.remove("opacity-50"); clearDrop(); dragTopic = null; });
  $("topicList").addEventListener("dragover", e => {
    const r = e.target.closest("[data-topic-row]");
    if (!r || dragTopic === null) return;
    e.preventDefault();
    clearDrop();
    r.classList.add("ring-2", "ring-brand-500");
  });
  $("topicList").addEventListener("drop", e => {
    const r = e.target.closest("[data-topic-row]");
    if (!r || dragTopic === null) return;
    e.preventDefault();
    const target = r.dataset.topicRow;
    const from = dragTopic;
    clearDrop();
    dragTopic = null;
    if (from === target) return;
    const names = topicCounts().map(([t]) => t);
    const i = names.indexOf(from), j = names.indexOf(target);
    if (i < 0 || j < 0) return;
    names.splice(i, 1);
    names.splice(j, 0, from); // taruh di posisi baris tujuan (geser ke bawah → jatuh setelahnya, ke atas → sebelumnya)
    guard(null, async () => {
      const moduleId = $("manageModuleSelect").value;
      await DB().setTopicOrder(moduleId, names);
      const m = modById(moduleId);
      if (m) m.topicOrder = names;
      renderTopicModal();
      toast(`Topik "${from}" dipindah.`, "success");
    });
  });

  $("topicList").addEventListener("click", e => {
    const mv = e.target.closest("[data-topic-up],[data-topic-down]");
    if (mv) {
      const names = topicCounts().map(([t]) => t);
      const t = mv.dataset.topicUp ?? mv.dataset.topicDown;
      const i = names.indexOf(t);
      const j = mv.dataset.topicUp !== undefined ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= names.length) return;
      [names[i], names[j]] = [names[j], names[i]];
      guard(mv, async () => {
        const moduleId = $("manageModuleSelect").value;
        await DB().setTopicOrder(moduleId, names);
        const m = modById(moduleId);
        if (m) m.topicOrder = names;
        renderTopicModal();
        toast("Urutan topik disimpan.", "success");
      });
      return;
    }
    const b = e.target.closest("[data-topic-rename]");
    if (!b) return;
    const from = b.dataset.topicRename;
    const to = prompt(`Ganti nama topik "${from}" menjadi (nama yang sudah ada = digabung):`, from);
    if (!to || !to.trim() || to.trim() === from) return;
    guard(b, async () => {
      const n = await DB().renameTopic($("manageModuleSelect").value, from, to.trim(), S.user);
      toast(`${n} soal dipindah ke topik "${to.trim()}".`, "success");
      await loadManager();
      renderTopicModal();
      await loadModules();
    });
  });
}

function topicCounts() {
  const map = new Map();
  S.managed.forEach(q => { const t = (q.topic || "Umum").trim(); map.set(t, (map.get(t) || 0) + 1); });
  const saved = modById($("manageModuleSelect")?.value)?.topicOrder;
  const order = Array.isArray(saved) ? saved : [];
  const rank = t => { const i = order.indexOf(t); return i < 0 ? 9999 : i; };
  return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], "id"));
}

function renderTopicModal() {
  const all = topicCounts();
  $("topicList").innerHTML = all
    .map(([t, n], i) => `<div class="topicRow flex items-center justify-between gap-2 rounded-lg border p-2 bg-white dark:bg-slate-900" draggable="true" data-topic-row="${esc(t)}"><span class="flex items-center gap-2 min-w-0"><span class="text-slate-400 cursor-grab select-none" title="Tarik untuk memindah">⋮⋮</span><span class="truncate"><b>${esc(t)}</b> <span class="text-slate-500">· ${n} soal</span></span></span>
      <span class="flex gap-1 shrink-0">
        <button class="btn btn-g !py-1 !px-2" title="Naikkan" data-topic-up="${esc(t)}" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="btn btn-g !py-1 !px-2" title="Turunkan" data-topic-down="${esc(t)}" ${i === all.length - 1 ? "disabled" : ""}>↓</button>
        <button class="btn btn-g !py-1" data-topic-rename="${esc(t)}">Ganti nama / gabung</button>
      </span></div>`)
    .join("") || `<p class="text-slate-400 italic">Belum ada soal.</p>`;
}

/* ---------- Modal edit modul ---------- */
let editingModuleId = null;
function openModEdit(m) {
  if (!m) return;
  editingModuleId = m.id;
  $("meTitle").value = m.title || "";
  $("meDesc").value = m.description || "";
  $("meType").value = m.type || "cbt";
  $("meStatus").value = m.status || "active";
  $("meCourse").innerHTML = `<option value="">— tanpa kelompok —</option>` + (getCms()?.courses || []).map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  $("meCourse").value = m.courseId || "";
  $("meIcon").value = m.icon || "";
  $("meMergeTarget").innerHTML = `<option value="">— pilih modul tujuan —</option>` +
    S.modules.filter(x => x.id !== m.id).map(x => `<option value="${esc(x.id)}">${esc(x.title)} (${x.type === "praktikum" ? "Praktikum" : "CBT"}${x.status && x.status !== "active" ? ", " + STATUS_LABEL[x.status] : ""}) · ${x.questionCount || 0} soal</option>`).join("");
  $("modEditModal").classList.remove("hidden");
}

function initModEdit() {
  const close = () => { $("modEditModal").classList.add("hidden"); editingModuleId = null; };
  $("modEditClose").addEventListener("click", close);
  $("modEditCancel").addEventListener("click", close);
  $("modMergeBtn").addEventListener("click", () =>
    guard($("modMergeBtn"), async () => {
      const from = modById(editingModuleId), to = modById($("meMergeTarget").value);
      if (!from || !to) throw new Error("Pilih modul tujuan dulu.");
      if ((from.type || "cbt") !== (to.type || "cbt") && !confirm("Tipe modul berbeda (CBT dan Praktikum). Soal bisa tampil salah. Tetap gabungkan?")) return;
      const del = $("meMergeDelete").checked;
      if (!confirm(`Gabungkan "${from.title}" (${from.questionCount || 0} soal) ke "${to.title}"${del ? " dan hapus modul ini bila kosong" : ""}?`)) return;
      const r = await DB().mergeModules(from.id, to.id, S.user, { deleteSource: del });
      close();
      await loadModules();
      toast(`${r.moved} soal digabung ke "${to.title}"${r.deleted ? "; modul asal dihapus." : "."}`, "success");
    })
  );
  $("modEditSave").addEventListener("click", () =>
    guard($("modEditSave"), async () => {
      const title = $("meTitle").value.trim();
      if (!title) throw new Error("Nama modul tidak boleh kosong.");
      const old = modById(editingModuleId);
      if (old && old.type !== $("meType").value && (old.questionCount || 0) > 0 &&
          !confirm("Mengubah tipe modul yang sudah berisi soal bisa membuat soal lama tampil salah. Lanjutkan?")) return;
      const patch = {
        title, description: $("meDesc").value.trim(), type: $("meType").value, status: $("meStatus").value,
        courseId: $("meCourse").value || "", icon: $("meIcon").value.trim().replace(/^fa-solid\s+/, "")
      };
      // Ubah tipe memengaruhi cara soal tampil → naikkan versi (cache mahasiswa diperbarui). Selain itu cukup data modul.
      if (old && old.type !== patch.type) await DB().updateModule(editingModuleId, patch);
      else await DB().updateModuleMeta(editingModuleId, patch);
      close();
      await loadModules();
      toast("Modul diperbarui.", "success");
    })
  );
}

/* ---------- Modal edit ---------- */
function openEdit(q) {
  S.editing = q;
  const mod = modById($("manageModuleSelect").value);
  const prak = isPrak(q, mod);
  $("edModule").innerHTML = S.modules.map(m => `<option value="${esc(m.id)}">${esc(m.title)}</option>`).join("");
  $("edModule").value = $("manageModuleSelect").value;
  $("topicDatalist").innerHTML = topicCounts().map(([t]) => `<option value="${esc(t)}"></option>`).join("");
  $("edTopic").value = q.topic || "";
  $("edSource").value = q.source || "";
  $("edQuestion").value = qText(q);
  $("edImage").value = q.imageUrl || q.image_url || "";
  $("edImageStatus")?.classList.add("hidden");
  $("edExplanation").value = q.explanation || "";
  renderExplImgRows(Array.isArray(q.explanationImages) ? q.explanationImages : []);
  $("edMnemonic").value = q.mnemonic || "";
  $("edNote").value = q.note || "";
  $("edHint").value = q.hint || "";
  const en = q.en || {};
  $("edEnTopic").value = en.topic || "";
  $("edEnQuestion").value = en.question || "";
  $("edEnExplanation").value = en.explanation || "";
  $("edEnMnemonic").value = en.mnemonic || "";
  $("edEnNote").value = en.note || "";
  $("edEnHint").value = en.hint || "";
  $("edEnOptions").innerHTML = ["A", "B", "C", "D", "E"]
    .map(k => `<div class="flex gap-1 items-center"><b class="w-5 text-xs">${k}</b><input class="inp !py-1" data-enopt="${k}" value="${esc((en.options || {})[k] || "")}" /></div>`)
    .join("");
  $("edEnBox").open = Boolean(en.question || en.explanation);
  $("edCbtBox").classList.toggle("hidden", prak);
  $("edPrakBox").classList.toggle("hidden", !prak);
  if (prak) {
    $("edSlotsBox").innerHTML = "";
    (q.praktikumSlots && q.praktikumSlots.length ? q.praktikumSlots : [{ label: "", matchMode: "strict", acceptedAnswers: [] }]).forEach(addSlotRow);
  } else {
    $("edOptions").innerHTML = ["A", "B", "C", "D", "E"]
      .map(k => `<div class="flex gap-1 items-center"><b class="w-5 text-xs">${k}</b><input class="inp !py-1" data-opt="${k}" value="${esc((q.options || {})[k] || "")}" /></div>`)
      .join("");
    $("edKeys").value = (q.correctAnswers || (q.correctAnswer ? [q.correctAnswer] : [])).join(", ");
  }
  updateEdPreview();
  $("edHistory").innerHTML = "Memuat…";
  DB().fetchQuestionHistory(q.id).then(h => {
    $("edHistory").innerHTML = h.length
      ? h.map(x => `<div class="rounded border p-1.5"><b>${esc(x.by || "?")}</b> · ${fmtDate(x.atMs)}<br>Diubah: ${esc((x.changed || []).join(", "))}</div>`).join("")
      : "Belum ada riwayat.";
  }).catch(() => ($("edHistory").textContent = "Riwayat tidak dapat dimuat."));
  $("editModal").classList.remove("hidden");
}

/* ---------- Gambar pembahasan di jendela edit ---------- */
function explImgRowHtml(im = { url: "", caption: "" }) {
  const url = String(im.url || "");
  return `<div class="eimg-row flex gap-1.5 items-center">
    ${url ? `<img src="${esc(url)}" alt="" class="w-10 h-10 rounded border object-cover shrink-0" />` : `<span class="w-10 h-10 rounded border border-dashed shrink-0"></span>`}
    <input class="inp !py-1 !text-[11px]" data-eimg="url" placeholder="https://… alamat gambar" value="${esc(url)}" />
    <input class="inp !py-1 !text-[11px]" data-eimg="cap" placeholder="Keterangan (opsional)" value="${esc(im.caption || "")}" />
    <button type="button" class="btn btn-g btn-sm" data-eimg-up title="Naikkan">↑</button>
    <button type="button" class="btn btn-r btn-sm" data-eimg-del title="Hapus">✕</button>
  </div>`;
}
function renderExplImgRows(list) {
  $("edExplImgs").innerHTML = list.map(explImgRowHtml).join("");
  $("edExplImgStatus").classList.add("hidden");
}
function readExplImgRows() {
  return [...document.querySelectorAll("#edExplImgs .eimg-row")]
    .map(r => ({ url: r.querySelector('[data-eimg="url"]').value.trim(), caption: r.querySelector('[data-eimg="cap"]').value.trim() }))
    .filter(x => x.url);
}

function addSlotRow(sl = { label: "", matchMode: "strict", acceptedAnswers: [] }) {
  const row = document.createElement("div");
  row.className = "slot-row rounded-xl border border-slate-200 dark:border-slate-700 p-2 grid grid-cols-12 gap-1.5";
  row.innerHTML = `
    <input class="inp col-span-12 sm:col-span-4" data-slot="label" placeholder="Label kolom (mis. Spesies)" value="${esc(sl.label || "")}" />
    <input class="inp col-span-12 sm:col-span-5" data-slot="answers" placeholder="Jawaban diterima, pisahkan |" value="${esc((sl.acceptedAnswers || sl.accepted_answers || []).join(" | "))}" />
    <select class="inp col-span-9 sm:col-span-2" data-slot="mode">
      <option value="strict" ${sl.matchMode !== "keyword" ? "selected" : ""}>Persis</option>
      <option value="keyword" ${sl.matchMode === "keyword" ? "selected" : ""}>Kata kunci</option>
    </select>
    <button type="button" class="btn btn-r col-span-3 sm:col-span-1" data-slot-del>✕</button>`;
  $("edSlotsBox").appendChild(row);
}

function updateEdPreview() {
  const url = $("edImage").value.trim();
  const img = $("edImagePreview");
  img.classList.toggle("hidden", !url);
  if (url) img.src = url;
}

function initEditModal() {
  const close = () => { $("editModal").classList.add("hidden"); S.editing = null; };
  $("editCloseBtn").addEventListener("click", close);
  $("editCancelBtn").addEventListener("click", close);
  $("edImage").addEventListener("input", updateEdPreview);
  const upEdImage = async (file) => {
    if (!file || !/^image\//.test(file.type)) { toast("File harus berupa gambar.", "error"); return; }
    const st = $("edImageStatus");
    st.textContent = "Mengunggah gambar…"; st.classList.remove("hidden");
    try {
      $("edImage").value = await DB().uploadPreparatImage(file, file.name || "gambar.png");
      updateEdPreview();
      st.textContent = "Gambar terunggah. Klik Simpan untuk menyimpan soal.";
      toast("Gambar terunggah.", "success");
    } catch (err) {
      st.textContent = "Gagal mengunggah: " + (err.message || err);
      toast(err.message || "Gagal mengunggah gambar", "error");
    }
  };
  $("edImageFile").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; await upEdImage(f); });
  $("edImageClear").addEventListener("click", () => { $("edImage").value = ""; updateEdPreview(); $("edImageStatus").classList.add("hidden"); });
  const box = $("edImageBox");
  box.addEventListener("dragover", e => { e.preventDefault(); box.classList.add("ring-2", "ring-teal-400"); });
  box.addEventListener("dragleave", () => box.classList.remove("ring-2", "ring-teal-400"));
  box.addEventListener("drop", async e => { e.preventDefault(); box.classList.remove("ring-2", "ring-teal-400"); await upEdImage(e.dataTransfer.files[0]); });
  $("editModal").addEventListener("paste", async e => {
    const f = [...(e.clipboardData?.files || [])].find(x => /^image\//.test(x.type));
    if (f) { e.preventDefault(); await upEdImage(f); }
  });
  $("edAddSlotBtn").addEventListener("click", () => addSlotRow());

  // ----- gambar pembahasan -----
  $("edExplImgAdd").addEventListener("click", () => {
    $("edExplImgs").insertAdjacentHTML("beforeend", explImgRowHtml());
    $("edExplImgs").lastElementChild.querySelector('[data-eimg="url"]').focus();
  });
  $("edExplImgFile").addEventListener("change", async e => {
    const files = [...(e.target.files || [])].filter(f => /^image\//.test(f.type));
    e.target.value = "";
    if (!files.length) return;
    const st = $("edExplImgStatus");
    st.classList.remove("hidden");
    for (let i = 0; i < files.length; i++) {
      st.textContent = `Mengunggah gambar ${i + 1}/${files.length}…`;
      try {
        const url = await DB().uploadPreparatImage(files[i], files[i].name || "pembahasan.png", "pembahasan");
        $("edExplImgs").insertAdjacentHTML("beforeend", explImgRowHtml({ url, caption: "" }));
      } catch (err) {
        toast("Gagal mengunggah: " + (err.message || err), "error");
      }
    }
    st.textContent = "Selesai. Isi keterangan bila perlu, lalu klik Simpan.";
  });
  $("edExplImgs").addEventListener("click", e => {
    const row = e.target.closest(".eimg-row");
    if (!row) return;
    if (e.target.closest("[data-eimg-del]")) row.remove();
    else if (e.target.closest("[data-eimg-up]") && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
  });
  $("edSlotsBox").addEventListener("click", e => e.target.closest("[data-slot-del]")?.closest(".slot-row")?.remove());

  $("editSaveBtn").addEventListener("click", () =>
    guard($("editSaveBtn"), async () => {
      const q = S.editing;
      if (!q) return;
      const moduleId = $("manageModuleSelect").value;
      const mod = modById(moduleId);
      const prak = isPrak(q, mod);
      const upd = {
        topic: $("edTopic").value.trim() || "Umum",
        source: $("edSource").value.trim(),
        question: $("edQuestion").value.trim(),
        imageUrl: $("edImage").value.trim(),
        explanation: $("edExplanation").value.trim(),
        explanationImages: readExplImgRows(),
        mnemonic: $("edMnemonic").value.trim(),
        note: $("edNote").value.trim(),
        hint: $("edHint").value.trim()
      };
      {
        const enOpts = {};
        document.querySelectorAll("#edEnOptions [data-enopt]").forEach(i => { if (i.value.trim()) enOpts[i.dataset.enopt] = i.value.trim(); });
        const en = {
          topic: $("edEnTopic").value.trim(), question: $("edEnQuestion").value.trim(), options: enOpts,
          explanation: $("edEnExplanation").value.trim(), mnemonic: $("edEnMnemonic").value.trim(),
          note: $("edEnNote").value.trim(), hint: $("edEnHint").value.trim()
        };
        Object.keys(en).forEach(k => { if (!en[k] || (k === "options" && !Object.keys(en[k]).length)) delete en[k]; });
        upd.en = Object.keys(en).length ? en : null; // null = hapus versi Inggris
      }
      if (prak) {
        const slots = [...document.querySelectorAll("#edSlotsBox .slot-row")]
          .map((r, i) => ({
            label: r.querySelector('[data-slot="label"]').value.trim() || `Isian ${i + 1}`,
            matchMode: r.querySelector('[data-slot="mode"]').value,
            acceptedAnswers: r.querySelector('[data-slot="answers"]').value.split("|").map(x => x.trim()).filter(Boolean)
          }))
          .filter(sl => sl.acceptedAnswers.length > 0);
        if (slots.length === 0) throw new Error("Isi minimal satu kolom dengan jawaban yang diterima.");
        upd.praktikumSlots = slots;
        upd.engineType = "praktikum";
      } else {
        const options = {};
        document.querySelectorAll("#edOptions [data-opt]").forEach(i => { if (i.value.trim()) options[i.dataset.opt] = i.value.trim(); });
        const keys = [...new Set(($("edKeys").value.toUpperCase().match(/[A-E]/g)) || [])];
        if (Object.keys(options).length < 2) throw new Error("Minimal 2 pilihan jawaban.");
        if (keys.length === 0 || keys.some(k => !options[k])) throw new Error("Kunci harus huruf yang ada di pilihan.");
        Object.assign(upd, { options, correctAnswers: keys, correctAnswer: keys[0], isMultiple: keys.length > 1, engineType: "cbt" });
      }
      if (!upd.question && !upd.imageUrl) throw new Error("Soal tidak boleh kosong.");
      const badImg = upd.explanationImages.find(im => !/^https?:\/\//i.test(im.url));
      if (badImg) throw new Error(`Alamat gambar pembahasan harus diawali https:// ("${badImg.url.slice(0, 40)}")`);
      await DB().updateQuestion(moduleId, q.id, upd, { user: S.user, before: q });
      // Kunci/opsi/kolom berubah → statistik lama tidak lagi relevan, reset untuk soal ini
      const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const answerChanged = prak
        ? !same(upd.praktikumSlots, q.praktikumSlots)
        : !same(upd.correctAnswers, q.correctAnswers) || !same(upd.options, q.options);
      if (answerChanged && S.qstats[q.id]) {
        await DB().resetQuestionStats(moduleId, q.id).catch(() => {});
        delete S.qstats[q.id];
        toast("Kunci/opsi berubah → statistik soal ini direset.", "info");
      }
      const targetModule = $("edModule").value;
      if (targetModule && targetModule !== moduleId) {
        await DB().moveQuestions(moduleId, targetModule, [q.id], S.user);
        await loadModules();
      }
      close();
      toast("Soal diperbarui.", "success");
      await loadManager();
    })
  );
}

/* =========================================================
   USULAN
   ========================================================= */
async function loadProposals() {
  const box = $("usulanList");
  box.innerHTML = `<p class="text-slate-400">Memuat…</p>`;
  $("usulanTitle").textContent = isAdmin() ? "Antrean Usulan Kontributor" : "Usulan Saya";
  $("usulanHint").textContent = isAdmin() ? "Setujui untuk memasukkan ke modul, atau tolak dengan alasan." : "Status usulan yang pernah kamu kirim.";
  try {
    S.proposals = isAdmin() ? await DB().fetchProposals() : await DB().fetchMyProposals(S.user.email);
  } catch (err) {
    return (box.innerHTML = `<p class="text-rose-500">${esc(err.message)}</p>`);
  }
  const pending = S.proposals.filter(p => p.status === "pending").length;
  $("usulanBadge").textContent = pending;
  $("usulanBadge").classList.toggle("hidden", !(isAdmin() && pending));
  if (S.proposals.length === 0) return (box.innerHTML = `<p class="text-slate-400 italic">Belum ada usulan.</p>`);

  const head = isAdmin() && pending > 1 ? `<button class="btn btn-ok mb-2" id="approveAllBtn">Setujui semua (${pending})</button>` : "";
  box.innerHTML = head + S.proposals
    .map(p => {
      const color = p.status === "rejected" ? "text-rose-600" : "text-amber-600";
      const opts = Object.entries(p.options || {}).map(([k, t]) => `<span class="${(p.correctAnswers || []).includes(k) ? "font-bold text-emerald-600" : ""}">${k}. ${esc(t)}</span>`).join("<br>");
      return `<div class="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
        <div class="font-semibold">${esc(qText(p).slice(0, 220))}</div>
        <div class="text-[11px] text-slate-500">${esc(p.moduleTitle || "")} · ${esc(p.topic || "")} · oleh ${esc(p.proposedByName || p.proposedBy)} · ${fmtDate(p.createdAtMs)} · <b class="${color}">${p.status === "rejected" ? "Ditolak" : "Menunggu"}</b></div>
        <div class="text-[11px]">${opts}</div>
        ${p.status === "rejected" && p.reason ? `<div class="text-rose-600 text-[11px]">Alasan: ${esc(p.reason)}</div>` : ""}
        <div class="flex gap-1 pt-1">
          ${isAdmin() && p.status === "pending" ? `<button class="btn btn-ok !py-1" data-p-ok="${esc(p.id)}">Setujui</button><button class="btn btn-r !py-1" data-p-no="${esc(p.id)}">Tolak</button>` : ""}
          <button class="btn btn-g !py-1" data-p-del="${esc(p.id)}">Hapus</button>
        </div></div>`;
    })
    .join("");
}

function initProposals() {
  $("usulanList").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "approveAllBtn") {
      return guard(b, async () => {
        for (const p of S.proposals.filter(x => x.status === "pending")) await DB().approveProposal(p, S.user);
        toast("Semua usulan disetujui.", "success");
        await loadProposals();
        await loadModules();
      });
    }
    const d = b.dataset;
    const p = S.proposals.find(x => x.id === (d.pOk || d.pNo || d.pDel));
    if (!p) return;
    if (d.pOk) guard(b, async () => { await DB().approveProposal(p, S.user); toast("Disetujui & dipublikasikan.", "success"); await loadProposals(); await loadModules(); });
    else if (d.pNo) {
      const reason = prompt("Alasan penolakan (opsional):", "");
      if (reason === null) return;
      guard(b, async () => { await DB().rejectProposal(p.id, reason, S.user); await loadProposals(); });
    } else if (d.pDel) guard(b, async () => { await DB().deleteProposal(p.id); await loadProposals(); });
  });
}

/* =========================================================
   LAPORAN (digabung per soal)
   ========================================================= */
async function loadReports() {
  const box = $("reportList");
  box.innerHTML = `<p class="text-slate-400">Memuat…</p>`;
  try {
    S.reports = await DB().fetchQuestionReports();
  } catch (err) {
    return (box.innerHTML = `<p class="text-rose-500">${esc(err.message)}</p>`);
  }
  renderReports();
}

function groupReports(list) {
  const groups = new Map();
  list.forEach(r => {
    const k = r.questionId || r.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  return groups;
}

function renderReports() {
  const box = $("reportList");
  const view = S.reportView || "open";
  const openG = groupReports(S.reports.filter(r => r.status !== "resolved"));
  const doneG = groupReports(S.reports.filter(r => r.status === "resolved"));
  $("laporanBadge").textContent = openG.size;
  $("laporanBadge").classList.toggle("hidden", openG.size === 0);
  $("repCountOpen").textContent = openG.size;
  $("repCountDone").textContent = doneG.size;
  $("repViewOpen").classList.toggle("active", view === "open");
  $("repViewDone").classList.toggle("active", view === "resolved");

  const groups = view === "open" ? openG : doneG;
  box._groups = groups;
  if (groups.size === 0) {
    return (box.innerHTML = view === "open"
      ? `<p class="text-slate-400 italic">Tidak ada laporan terbuka. 🎉</p>`
      : `<p class="text-slate-400 italic">Belum ada laporan yang diselesaikan.</p>`);
  }

  const lastDone = rs => Math.max(...rs.map(r => r.resolvedAtMs || 0));
  const entries = [...groups.entries()].sort((a, b) =>
    view === "open" ? b[1].length - a[1].length : lastDone(b[1]) - lastDone(a[1]));

  box.innerHTML = entries
    .map(([qid, rs]) => {
      const first = rs[0];
      const done = view === "resolved";
      const resolvers = [...new Set(rs.map(r => r.resolvedBy).filter(Boolean))];
      const when = lastDone(rs);
      const tone = done
        ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20"
        : "border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20";
      return `<div class="rounded-xl border ${tone} p-3 space-y-1">
        <div class="flex justify-between gap-2 flex-wrap">
          <b>"${esc(first.questionPreview || qid)}"</b>
          <span class="px-2 py-0.5 rounded-full ${done ? "bg-emerald-600" : "bg-rose-600"} text-white text-[10px] font-bold">${rs.length} laporan</span>
        </div>
        <div class="text-[11px] text-slate-500">${esc(first.moduleTitle || "")}</div>
        ${rs.map(reportItemHtml).join("")}
        ${done ? `<div class="text-[11px] text-emerald-700 dark:text-emerald-300 pt-1">✔ Diselesaikan${resolvers.length ? " oleh " + esc(resolvers.join(", ")) : ""}${when ? " · " + fmtDate(when) : ""}</div>` : ""}
        <div class="flex gap-1 pt-1">
          <button class="btn btn-g !py-1" data-r-open="${esc(qid)}" data-r-mod="${esc(first.moduleId || "")}">Buka soal</button>
          ${done
            ? `<button class="btn btn-g !py-1" data-r-reopen="${esc(qid)}">Buka kembali</button>`
            : `<button class="btn btn-ok !py-1" data-r-done="${esc(qid)}">Tandai selesai (${rs.length})</button>`}
        </div></div>`;
    })
    .join("");
}

/* ---------- Satu laporan: isi, lampiran, dan balasan ---------- */
const REPLY_LABEL = { fixed: "✅ Sudah diperbaiki", correct: "💡 Kunci sudah benar", invalid: "↩️ Tidak dapat diproses" };
const REPLY_TEMPLATES = {
  fixed: "Terima kasih banyak atas laporannya! Setelah kami cek, memang ada yang perlu dibenahi pada soal ini, dan sekarang sudah kami perbaiki.\n\nPerbaikannya: ",
  correct: "Terima kasih sudah bertanya dan teliti mengecek soalnya! Setelah kami cek ulang, kunci jawaban soal ini sudah benar, yaitu: \n\nPenjelasannya: \n\nSemoga membantu, semangat belajarnya!",
  invalid: "Terima kasih atas laporannya. Untuk saat ini laporan ini belum bisa kami proses karena: \n\nKalau masih ada yang mengganjal, silakan kirim laporan lagi dengan penjelasan yang lebih lengkap ya."
};

function gmailComposeUrl(r, status, message) {
  const name = r.reporterName && r.reporterName !== "Anonim" ? r.reporterName : "";
  const body =
    `Halo${name ? " " + name : ""},\n\n${message}\n\n` +
    `— — —\nLaporanmu (${r.category || "Kendala"}): "${String(r.description || "").slice(0, 300)}"\n` +
    `Soal: "${String(r.questionPreview || "").slice(0, 200)}"\nModul: ${r.moduleTitle || "-"}\n` +
    `Status: ${REPLY_LABEL[status] || status}\n\nSalam,\nAdmin ${$("panelSiteName")?.textContent || "CBT Iris"}`;
  const q = new URLSearchParams({ view: "cm", fs: "1", to: r.reporterEmail || "", su: `Balasan laporan soal — ${r.moduleTitle || "CBT Iris"}`, body });
  return `https://mail.google.com/mail/?${q.toString()}`;
}

function reportItemHtml(r) {
  const atts = Array.isArray(r.attachments) ? r.attachments : [];
  const attHtml = atts.length
    ? `<div class="flex gap-1.5 mt-1">${atts.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="Buka lampiran"><img src="${esc(u)}" alt="Lampiran" class="w-16 h-16 rounded border object-cover" /></a>`).join("")}</div>`
    : "";
  let replyHtml = "";
  if (r.wantsReply && r.reporterEmail) {
    replyHtml = r.replyStatus
      ? `<div class="mt-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 p-2">
           <b>✔ Sudah dibalas</b> · ${esc(REPLY_LABEL[r.replyStatus] || r.replyStatus)} · ${fmtDate(r.repliedAtMs)}${r.repliedBy ? " · " + esc(r.repliedBy) : ""}
           <div style="white-space:pre-line;margin-top:.25rem">${esc(r.replyMessage || "")}</div>
           <button class="btn btn-g btn-sm" style="margin-top:.35rem" data-reply-gmail="${esc(r.id)}"><i class="fa-solid fa-envelope"></i> Buka Gmail lagi</button>
         </div>`
      : `<details class="mt-1.5 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/20 p-2" data-reply-for="${esc(r.id)}">
           <summary class="cursor-pointer font-bold text-sky-700 dark:text-sky-300">✉ Balas laporan ini</summary>
           <div class="stack" style="margin-top:.5rem">
             <select class="inp" data-reply-status>
               <option value="">— pilih hasil pengecekan —</option>
               ${Object.entries(REPLY_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}
             </select>
             <textarea class="inp" rows="6" data-reply-msg placeholder="Tulis balasan… (pilih hasil di atas untuk mengisi kerangka otomatis)"></textarea>
             <p class="lead" style="font-size:.68rem">Balasan disimpan di kotak masuk 🔔 pelapor, lalu Gmail terbuka dengan email yang sudah terisi. Tinggal periksa dan klik <b>Kirim</b> di Gmail.</p>
             <button class="btn btn-ok btn-sm" data-reply-send="${esc(r.id)}"><i class="fa-solid fa-paper-plane"></i> Simpan balasan &amp; buka Gmail</button>
           </div>
         </details>`;
  }
  return `<div class="text-[11px] border-t border-slate-200/70 dark:border-slate-700/70 pt-1">
      <b>${esc(r.category || "Kendala")}</b> · ${esc(r.reporterName || "Anonim")} · ${fmtDate(r.createdAtMs)}
      ${r.wantsReply ? ` · <span class="pill accent">✉ minta balasan · ${esc(r.reporterEmail || "")}</span>` : ""}
      <br>${esc(r.description || "")}${attHtml}${replyHtml}
    </div>`;
}

function initReports() {
  // kerangka balasan otomatis saat memilih hasil pengecekan (tidak menimpa tulisan admin)
  $("reportList").addEventListener("change", e => {
    const sel = e.target.closest("[data-reply-status]");
    if (!sel) return;
    const box = sel.closest("[data-reply-for]");
    const ta = box.querySelector("[data-reply-msg]");
    const isTemplate = !ta.value.trim() || Object.values(REPLY_TEMPLATES).includes(ta.value);
    if (isTemplate && REPLY_TEMPLATES[sel.value]) ta.value = REPLY_TEMPLATES[sel.value];
  });

  $("reloadReportsBtn").addEventListener("click", () => guard(null, loadReports));
  $("repViewOpen").addEventListener("click", () => { S.reportView = "open"; renderReports(); });
  $("repViewDone").addEventListener("click", () => { S.reportView = "resolved"; renderReports(); });
  $("reportList").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const groups = $("reportList")._groups;
    if (b.dataset.replySend) {
      const r = S.reports.find(x => x.id === b.dataset.replySend);
      const box = b.closest("[data-reply-for]");
      const status = box.querySelector("[data-reply-status]").value;
      const message = box.querySelector("[data-reply-msg]").value.trim();
      if (!r) return;
      if (!status) return toast("Pilih hasil pengecekan dulu.", "warn");
      if (message.length < 10 || Object.values(REPLY_TEMPLATES).map(t => t.trim()).includes(message)) return toast("Lengkapi isi balasan dulu (kerangka masih kosong).", "warn");
      // Gmail dibuka LANGSUNG saat klik (bila menunggu penyimpanan dulu, browser bisa memblokir jendela baru)
      window.open(gmailComposeUrl(r, status, message), "_blank", "noopener");
      guard(b, async () => {
        await DB().replyToReport(r, { status, message }, S.user);
        toast("Balasan tersimpan di kotak masuk pelapor. Jangan lupa klik Kirim di Gmail.", "success");
        await loadReports();
      });
      return;
    }
    if (b.dataset.replyGmail) {
      const r = S.reports.find(x => x.id === b.dataset.replyGmail);
      if (r) window.open(gmailComposeUrl(r, r.replyStatus, r.replyMessage || ""), "_blank", "noopener");
      return;
    }
    if (b.dataset.rDone) {
      const ids = (groups?.get(b.dataset.rDone) || []).map(r => r.id);
      guard(b, async () => { await DB().resolveReports(ids, S.user); toast("Laporan dipindah ke tab Selesai.", "success"); await loadReports(); });
    } else if (b.dataset.rReopen) {
      const ids = (groups?.get(b.dataset.rReopen) || []).map(r => r.id);
      guard(b, async () => { await DB().reopenReports(ids); toast("Laporan dibuka kembali.", "success"); await loadReports(); });
    } else if (b.dataset.rOpen) {
      const modId = b.dataset.rMod;
      guard(b, async () => {
        if (modId && modById(modId)) $("manageModuleSelect").value = modId;
        openTab("soal");
        await loadManager();
        const q = S.managed.find(x => x.id === b.dataset.rOpen);
        if (q) openEdit(q);
        else toast("Soal tidak ditemukan (mungkin sudah dihapus).", "warn");
      });
    }
  });
}

/* =========================================================
   TIM & PENGATURAN
   ========================================================= */
async function loadTeam() {
  if (!isAdmin()) return;
  guard(null, async () => {
    const [roles, priv] = await Promise.all([DB().listRoles(), DB().getPrivateSettings()]);
    $("roleList").innerHTML = roles
      .map(r => {
        const canRemove = isOwner() ? r.email !== S.user.email.toLowerCase() : r.role === "contributor";
        const tone = r.role === "owner" ? "accent" : r.role === "admin" ? "ok" : "";
        return `<div class="listrow" style="justify-content:space-between"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis"><b>${esc(r.email)}</b></span><span class="row" style="flex-wrap:nowrap"><span class="pill ${tone}">${esc(r.role)}</span>
          ${canRemove ? `<button class="btn btn-r btn-sm" data-role-del="${esc(r.email)}"><i class="fa-solid fa-trash"></i></button>` : ""}</span></div>`;
      })
      .join("");
    $("setNotify").value = (priv.notifyEmails || []).join(", ");
  });
}

function initTeam() {
  $("addRoleForm").addEventListener("submit", e => {
    e.preventDefault();
    guard(e.submitter, async () => {
      const email = $("roleEmail").value.trim().toLowerCase();
      const role = isOwner() ? $("roleSelect").value : "contributor";
      if (!email) return;
      await DB().setRole(email, { role }, S.user);
      $("addRoleForm").reset();
      toast(`${email} ditambahkan sebagai ${role}.`, "success");
      loadTeam();
    });
  });
  $("roleList").addEventListener("click", e => {
    const b = e.target.closest("[data-role-del]");
    if (!b || !confirm(`Hapus akses ${b.dataset.roleDel}?`)) return;
    guard(b, async () => { await DB().removeRole(b.dataset.roleDel); loadTeam(); });
  });
  $("saveSettingsBtn").addEventListener("click", () =>
    guard($("saveSettingsBtn"), async () => {
      const emails = $("setNotify").value.split(/[,\s;]+/).map(s => s.trim().toLowerCase()).filter(s => /^\S+@\S+\.\S+$/.test(s));
      await DB().savePrivateSettings({ notifyEmails: [...new Set(emails)] });
      toast("Penerima notifikasi disimpan.", "success");
    })
  );
}

/* =========================================================
   DASBOR
   ========================================================= */
function renderDashboard() {
  const mods = S.modules;
  const live = mods.filter(m => (m.status || "active") === "active");
  const total = mods.reduce((n, m) => n + (["archived", "draft"].includes(m.status) ? 0 : m.questionCount || 0), 0);
  const stat = (icon, n, label, tab) => `<${tab ? "button" : "div"} class="stat" ${tab ? `data-goto="${tab}"` : ""}><span class="ic"><i class="fa-solid ${icon}"></i></span><div><div class="n">${n}</div><div class="l">${label}</div></div></${tab ? "button" : "div"}>`;
  $("statGrid").innerHTML =
    stat("fa-layer-group", live.length, "Modul aktif", "soal") +
    stat("fa-circle-question", total, "Soal tersedia", "soal") +
    stat("fa-flag", S.stats.open, "Laporan terbuka", isAdmin() ? "laporan" : "") +
    stat("fa-inbox", S.stats.pending, isAdmin() ? "Usulan menunggu" : "Usulan saya", "usulan");

  const cms = getCms();
  const checks = [
    [Boolean(mods.length), "Buat modul pertama", "Modul & Soal → Modul baru", "soal"],
    [mods.some(m => (m.questionCount || 0) > 0), "Impor soal", "Modul & Soal → Impor soal", "soal"],
    [Boolean(S.cmsSaved), "Atur identitas & tampilan situs", "Nama, logo, warna, teks beranda", "tampilan"],
    [Boolean(cms?.courses?.length), "Kelompokkan modul per mata kuliah (opsional)", "Mata kuliah", "matkul"]
  ];
  $("quickChecks").innerHTML = checks
    .map(([done, t, sub, tab]) => `<div class="check ${done ? "done" : ""}"><span class="dot">${done ? '<i class="fa-solid fa-check"></i>' : ""}</span><div style="flex:1"><b>${esc(t)}</b><div class="lead">${esc(sub)}</div></div>${isAdmin() || tab === "soal" ? `<button class="btn btn-g btn-sm" data-goto="${tab}">Buka</button>` : ""}</div>`)
    .join("");
  const at = S.catalogAtMs;
  $("dashPublishInfo").textContent = at ? `Terakhir diterbitkan ${fmtDate(at)}` : "Belum pernah diterbitkan.";
}

/* =========================================================
   STATUS PENERBITAN (katalog + bundel)
   ========================================================= */
function initPublishStatus() {
  const chip = $("publishChip");
  const set = (cls, icon, text) => {
    chip.className = `chip ${cls}`;
    chip.querySelector("i").className = `fa-solid ${icon}`;
    $("publishText").textContent = text;
  };
  window.addEventListener("iris-publish", e => {
    const d = e.detail || {};
    if (d.state === "dirty") set("warn", "fa-clock", "Menunggu terbit…");
    else if (d.state === "publishing") set("warn", "fa-spinner fa-spin", "Menerbitkan…");
    else if (d.state === "ok") {
      S.catalogAtMs = Date.now();
      chip.title = ""; set("ok", "fa-circle-check", d.rebuilt ? `Terbit (${d.rebuilt} modul diperbarui)` : "Tersinkron");
      if (S.tab === "dasbor") renderDashboard();
    } else if (d.state === "error") {
      set("bad", "fa-triangle-exclamation", "Gagal terbit — coba lagi");
      chip.title = d.reason || d.message || "";
      toast("Gagal terbit: " + (d.reason || d.message || "penyebab tidak diketahui"), "error");
    }
  });
  const run = (btn, force) => guard(btn, async () => {
    const r = await DB().publishNow({ force });
    toast(force ? `Semua modul diterbitkan ulang (${r.total} modul).` : "Sudah tersinkron.", "success");
  });
  $("publishNowBtn").addEventListener("click", e => run(e.currentTarget, true));
  $("dashPublishBtn").addEventListener("click", e => run(e.currentTarget, true));
  window.addEventListener("beforeunload", e => {
    if (DB()?.isPublishPending?.()) { e.preventDefault(); e.returnValue = ""; }
  });
}

/* =========================================================
   INIT
   ========================================================= */
async function initPanel() {
  const pub = await DB().getPublicSettings().catch(() => ({}));
  S.catalogAtMs = pub.catalogAtMs || 0;
  S.cmsSaved = Boolean(pub.cms);
  const name = pub.cms?.brand?.siteName || pub.siteName || SITE_CONFIG.defaultSiteName;
  $("panelSiteName").textContent = name;
  document.title = `Panel — ${name}`;

  await loadCms(pub);
  await loadModules();

  if (isAdmin()) {
    DB().autoPublish = true; // perubahan modul/soal diterbitkan otomatis
    DB().publishNow({ modules: S.modules }).catch(() => {}); // pastikan katalog + bundel sesuai kondisi saat ini
    if (S.cur) selectModule(S.cur).catch(() => {});
    DB().fetchProposals().then(p => {
      const n = p.filter(x => x.status === "pending").length;
      S.stats.pending = n;
      $("usulanBadge").textContent = n;
      $("usulanBadge").classList.toggle("hidden", n === 0);
      if (S.tab === "dasbor") renderDashboard();
    }).catch(() => {});
    DB().fetchQuestionReports().then(r => {
      const n = new Set(r.filter(x => x.status !== "resolved").map(x => x.questionId || x.id)).size;
      S.stats.open = n;
      $("laporanBadge").textContent = n;
      $("laporanBadge").classList.toggle("hidden", n === 0);
      if (S.tab === "dasbor") renderDashboard();
    }).catch(() => {});
  } else {
    DB().fetchMyProposals(S.user.email).then(p => { S.stats.pending = p.filter(x => x.status === "pending").length; if (S.tab === "dasbor") renderDashboard(); }).catch(() => {});
  }
  const hash = location.hash.replace("#", "");
  openTab(TAB_TITLES[hash] ? hash : "dasbor");
}

function initChrome() {
  document.querySelectorAll(".nav-btn").forEach(b => b.addEventListener("click", () => openTab(b.dataset.tab)));
  document.addEventListener("click", e => {
    const g = e.target.closest("[data-goto]");
    if (g) openTab(g.dataset.goto);
  });
  $("menuBtn").addEventListener("click", () => { $("sidebar").classList.add("open"); $("scrim").classList.add("open"); });
  $("scrim").addEventListener("click", () => { $("sidebar").classList.remove("open"); $("scrim").classList.remove("open"); });
  const syncThemeIcon = () => { $("themeBtn").querySelector("i").className = document.documentElement.classList.contains("dark") ? "fa-solid fa-sun" : "fa-solid fa-moon"; };
  syncThemeIcon();
  $("themeBtn").addEventListener("click", () => {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("cbt_iris_theme", dark ? "dark" : "light");
    syncThemeIcon();
  });
}

function boot() {
  const { auth, googleProvider, sdk } = FB();
  initChrome();
  $("gateLoginBtn").addEventListener("click", () => sdk.signInWithPopup(auth, googleProvider).catch(e => toast("Login gagal: " + e.message, "error")));
  const out = () => sdk.signOut(auth);
  $("gateLogoutBtn").addEventListener("click", out);
  $("logoutBtn").addEventListener("click", out);

  initModules();
  initImport();
  initManager();
  initEditModal();
  initModEdit();
  initProposals();
  initReports();
  initTeam();
  initPublishStatus();
  initCms({
    DB, S, toast, guard, esc, isAdmin,
    onCoursesChanged: () => { renderModuleList(); renderCurHeader(); }
  });

  showGate("Panel Pengelola", "Memeriksa akses…");
  sdk.onAuthStateChanged(auth, user => { window.__irisReady = true; onUser(user).catch(err => { console.error(err); showGate("Terjadi kesalahan", err.message, { logout: true }); }); });
}

boot();
