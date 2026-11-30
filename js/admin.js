/* =========================================================
   CBT IRIS — PANEL PENGELOLA BERBASIS PERAN (js/admin.js)
   Peran dibaca dari Firestore (roles/{email}); tidak ada email di kode.
   Guard di sini hanya UX — keamanan sesungguhnya ada di firestore.rules.
   ========================================================= */
import "./firebase-config.js";
import { SITE_CONFIG } from "./site-config.js";
import { parseWithReport, validateDraft, dedupeKey, IRIS_TEMPLATE_TEXT, IRIS_AI_PROMPT } from "./question-parser.js";

const $ = id => document.getElementById(id);
const DB = () => window.IrisDB;
const FB = () => window.IrisFirebase;

const S = {
  user: null,
  role: null, // owner | admin | contributor
  modules: [],
  queue: [], // draf hasil parse
  managed: [], // soal modul yang sedang dikelola
  editing: null,
  proposals: [],
  reports: []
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
  const colors = { info: "bg-slate-800", success: "bg-emerald-600", warn: "bg-amber-500", error: "bg-rose-600" };
  const el = document.createElement("div");
  el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg text-white text-xs font-semibold ${colors[type] || colors.info}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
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
  $("manageList").closest(".card").classList.toggle("hidden", !isAdmin());
  $("importModeNote").textContent = isAdmin() ? "" : "— soal akan masuk antrean persetujuan admin";
  $("publishBatchBtn").innerHTML = isAdmin()
    ? `<i class="fa-solid fa-database"></i> Publish ke Firestore`
    : `<i class="fa-solid fa-paper-plane"></i> Kirim Usulan`;
  $("usulanLabel").textContent = isAdmin() ? "Usulan" : "Usulan Saya";
}

/* =========================================================
   TAB
   ========================================================= */
function openTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.add("hidden"));
  $("tab-" + name)?.classList.remove("hidden");
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  if (name === "usulan") loadProposals();
  if (name === "laporan") loadReports();
  if (name === "tim") loadTeam();
}

/* =========================================================
   MODUL
   ========================================================= */
const STATUS_LABEL = { active: "Aktif", archived: "Diarsipkan", draft: "Draf" };

async function loadModules() {
  S.modules = await DB().fetchModules();
  const usable = isAdmin() ? S.modules : S.modules.filter(m => (m.status || "active") === "active");
  const opts = usable.map(m => `<option value="${esc(m.id)}">${esc(m.title)} (${m.type === "praktikum" ? "Praktikum" : "CBT"}${m.status && m.status !== "active" ? ", " + STATUS_LABEL[m.status] : ""})</option>`).join("");
  const empty = `<option value="">— belum ada modul —</option>`;
  const keepT = $("targetModuleSelect").value;
  const keepM = $("manageModuleSelect").value;
  $("targetModuleSelect").innerHTML = opts || empty;
  $("manageModuleSelect").innerHTML = opts || empty;
  if (keepT && modById(keepT)) $("targetModuleSelect").value = keepT;
  if (keepM && modById(keepM)) $("manageModuleSelect").value = keepM;
  syncPrakPreset();
  renderModuleList();
}

function renderModuleList() {
  const box = $("moduleList");
  if (S.modules.length === 0) return (box.innerHTML = `<p class="text-slate-400 italic">Belum ada modul.</p>`);
  box.innerHTML = S.modules
    .map(m => {
      const st = m.status || "active";
      const tools = isAdmin()
        ? `<div class="flex gap-1 flex-wrap mt-1.5">
            <select data-mod-status="${esc(m.id)}" class="inp !w-auto !py-1 !text-[11px]">
              ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === st ? "selected" : ""}>${v}</option>`).join("")}
            </select>
            <button class="btn btn-g !py-1" data-mod-rename="${esc(m.id)}">Ubah nama</button>
            <button class="btn btn-g !py-1" data-mod-export="${esc(m.id)}">Ekspor</button>
            <button class="btn btn-r !py-1" data-mod-del="${esc(m.id)}">Hapus</button>
          </div>`
        : "";
      return `<div class="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 ${st !== "active" ? "opacity-70" : ""}">
        <div class="font-bold">${esc(m.title)} <span class="text-[10px] font-normal text-slate-500">· ${m.type === "praktikum" ? "Praktikum" : "CBT"} · ${m.questionCount || 0} soal · ${STATUS_LABEL[st]}</span></div>
        ${tools}</div>`;
    })
    .join("");
}

function initModules() {
  $("createModuleForm").addEventListener("submit", e => {
    e.preventDefault();
    guard(e.submitter, async () => {
      const title = $("newModTitle").value.trim();
      if (!title) return;
      const id = `${slug(title)}_${Date.now().toString(36)}`;
      await DB().saveModule({ id, title, description: $("newModDesc").value.trim(), type: $("newModEngine").value, status: "active" });
      $("createModuleForm").reset();
      await loadModules();
      toast("Modul disimpan.", "success");
    });
  });

  $("moduleList").addEventListener("change", e => {
    const id = e.target.dataset.modStatus;
    if (!id) return;
    guard(null, async () => {
      await DB().updateModule(id, { status: e.target.value });
      await loadModules();
      toast("Status modul diubah.", "success");
    });
  });

  $("moduleList").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.modRename) {
      const m = modById(d.modRename);
      const t = prompt("Nama modul baru:", m?.title || "");
      if (t && t.trim()) guard(b, async () => { await DB().updateModule(m.id, { title: t.trim() }); await loadModules(); toast("Nama diubah.", "success"); });
    } else if (d.modExport) {
      guard(b, async () => {
        const data = await DB().exportModule(d.modExport);
        download(`backup_${slug(data.module.title)}_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json");
        toast(`${data.questions.length} soal diekspor.`, "success");
      });
    } else if (d.modDel) {
      const m = modById(d.modDel);
      if (!confirm(`Hapus modul "${m?.title}" beserta SEMUA soalnya? Tindakan ini permanen.\n\nSaran: ekspor/arsipkan dulu.`)) return;
      guard(b, async () => { await DB().deleteModule(m.id); await loadModules(); toast("Modul dihapus.", "success"); });
    }
  });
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
        <div class="text-[11px] text-slate-500">${esc(q.topic)} · ${q.engineType}${q.source ? " · " + esc(q.source) : ""}</div>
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
  S.managed = await DB().fetchQuestionsByModule(id);
  renderManager();
}

function renderManager() {
  const mod = modById($("manageModuleSelect").value);
  const term = $("manageSearch").value.trim().toLowerCase();
  const showArch = $("showArchivedChk").checked;
  const list = S.managed.filter(q => (showArch || !q.archived) && (!term || (qText(q) + " " + (q.topic || "")).toLowerCase().includes(term)));
  $("manageList").innerHTML =
    list.length === 0
      ? `<p class="text-slate-400 italic">Tidak ada soal.</p>`
      : list
          .map(
            (q, i) => `<div class="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 ${q.archived ? "opacity-60" : ""}">
        <div class="font-semibold">${i + 1}. ${esc(qText(q).slice(0, 180))} ${q.archived ? `<span class="text-amber-600">(diarsipkan)</span>` : ""}</div>
        <div class="text-[11px] text-slate-500">${esc(q.topic || "")} · ${isPrak(q, mod) ? "Praktikum" : "CBT"}${q.createdBy ? " · oleh " + esc(q.createdBy) : ""}</div>
        <div class="flex gap-1 mt-1.5 flex-wrap">
          <button class="btn btn-g !py-1" data-q-edit="${esc(q.id)}">Edit</button>
          <button class="btn btn-g !py-1" data-q-arch="${esc(q.id)}">${q.archived ? "Pulihkan" : "Arsipkan"}</button>
          <button class="btn btn-r !py-1" data-q-del="${esc(q.id)}">Hapus permanen</button>
        </div></div>`
          )
          .join("");
}

function initManager() {
  $("manageModuleSelect").addEventListener("change", () => guard(null, loadManager));
  $("manageSearch").addEventListener("input", renderManager);
  $("showArchivedChk").addEventListener("change", renderManager);
  $("manageList").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const moduleId = $("manageModuleSelect").value;
    const d = b.dataset;
    const q = S.managed.find(x => x.id === (d.qEdit || d.qArch || d.qDel));
    if (!q) return;
    if (d.qEdit) openEdit(q);
    else if (d.qArch)
      guard(b, async () => {
        await DB().setQuestionArchived(moduleId, q.id, !q.archived, S.user);
        await loadManager();
        await loadModules();
      });
    else if (d.qDel) {
      if (!confirm("Hapus soal ini secara permanen? (Gunakan Arsipkan bila ragu)")) return;
      guard(b, async () => {
        await DB().deleteQuestion(moduleId, q.id);
        await loadManager();
        await loadModules();
      });
    }
  });
}

/* ---------- Modal edit ---------- */
function openEdit(q) {
  S.editing = q;
  const mod = modById($("manageModuleSelect").value);
  const prak = isPrak(q, mod);
  $("edTopic").value = q.topic || "";
  $("edSource").value = q.source || "";
  $("edQuestion").value = qText(q);
  $("edImage").value = q.imageUrl || q.image_url || "";
  $("edExplanation").value = q.explanation || "";
  $("edMnemonic").value = q.mnemonic || "";
  $("edNote").value = q.note || "";
  $("edHint").value = q.hint || "";
  $("edCbtBox").classList.toggle("hidden", prak);
  $("edPrakBox").classList.toggle("hidden", !prak);
  if (prak) {
    $("edSlots").value = JSON.stringify(q.praktikumSlots || [], null, 2);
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
        mnemonic: $("edMnemonic").value.trim(),
        note: $("edNote").value.trim(),
        hint: $("edHint").value.trim()
      };
      if (prak) {
        let slots;
        try { slots = JSON.parse($("edSlots").value); } catch { throw new Error("JSON kolom praktikum tidak valid."); }
        if (!Array.isArray(slots) || slots.length === 0) throw new Error("Kolom praktikum tidak boleh kosong.");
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
      await DB().updateQuestion(moduleId, q.id, upd, { user: S.user, before: q });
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
  const open = S.reports.filter(r => r.status !== "resolved");
  const groups = new Map();
  open.forEach(r => {
    const k = r.questionId || r.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  $("laporanBadge").textContent = groups.size;
  $("laporanBadge").classList.toggle("hidden", groups.size === 0);
  if (groups.size === 0) return (box.innerHTML = `<p class="text-slate-400 italic">Tidak ada laporan terbuka. 🎉</p>`);

  box.innerHTML = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([qid, rs]) => {
      const first = rs[0];
      return `<div class="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20 p-3 space-y-1">
        <div class="flex justify-between gap-2 flex-wrap">
          <b>"${esc(first.questionPreview || qid)}"</b>
          <span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">${rs.length} laporan</span>
        </div>
        <div class="text-[11px] text-slate-500">${esc(first.moduleTitle || "")}</div>
        ${rs.map(r => `<div class="text-[11px] border-t border-rose-200/60 pt-1"><b>${esc(r.category || "Kendala")}</b> · ${esc(r.reporterName || "Anonim")} · ${fmtDate(r.createdAtMs)}<br>${esc(r.description || "")}</div>`).join("")}
        <div class="flex gap-1 pt-1">
          <button class="btn btn-g !py-1" data-r-open="${esc(qid)}" data-r-mod="${esc(first.moduleId || "")}">Buka soal</button>
          <button class="btn btn-ok !py-1" data-r-done="${esc(qid)}">Tandai selesai (${rs.length})</button>
        </div></div>`;
    })
    .join("");

  box._groups = groups;
}

function initReports() {
  $("reloadReportsBtn").addEventListener("click", () => guard(null, loadReports));
  $("reportList").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const groups = $("reportList")._groups;
    if (b.dataset.rDone) {
      const ids = (groups?.get(b.dataset.rDone) || []).map(r => r.id);
      guard(b, async () => { await DB().resolveReports(ids); toast("Laporan diselesaikan.", "success"); await loadReports(); });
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
    const [roles, pub, priv] = await Promise.all([DB().listRoles(), DB().getPublicSettings(), DB().getPrivateSettings()]);
    $("roleList").innerHTML = roles
      .map(r => {
        const canRemove = isOwner() ? r.email !== S.user.email.toLowerCase() : r.role === "contributor";
        return `<div class="flex items-center justify-between rounded-lg border p-2"><span><b>${esc(r.email)}</b> <span class="text-slate-500">· ${esc(r.role)}</span></span>
          ${canRemove ? `<button class="btn btn-r !py-0.5" data-role-del="${esc(r.email)}">Hapus</button>` : ""}</div>`;
      })
      .join("");
    $("setSiteName").value = pub.siteName || SITE_CONFIG.defaultSiteName;
    $("setAnnEnabled").checked = !!pub.announcement?.enabled;
    $("setAnnText").value = pub.announcement?.text || "";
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
      await DB().savePublicSettings({
        siteName: $("setSiteName").value.trim() || SITE_CONFIG.defaultSiteName,
        announcement: { enabled: $("setAnnEnabled").checked, text: $("setAnnText").value.trim() }
      });
      await DB().savePrivateSettings({ notifyEmails: [...new Set(emails)] });
      toast("Pengaturan disimpan.", "success");
    })
  );
}

/* =========================================================
   INIT
   ========================================================= */
async function initPanel() {
  try {
    const pub = await DB().getPublicSettings();
    $("panelSiteName").textContent = `${pub.siteName || SITE_CONFIG.defaultSiteName} — Panel`;
    document.title = `Panel — ${pub.siteName || SITE_CONFIG.defaultSiteName}`;
  } catch { /* abaikan */ }
  await loadModules();
  if (isAdmin()) {
    loadManager().catch(() => {});
    DB().fetchProposals().then(p => {
      const n = p.filter(x => x.status === "pending").length;
      $("usulanBadge").textContent = n;
      $("usulanBadge").classList.toggle("hidden", n === 0);
    }).catch(() => {});
    DB().fetchQuestionReports().then(r => {
      const n = new Set(r.filter(x => x.status !== "resolved").map(x => x.questionId || x.id)).size;
      $("laporanBadge").textContent = n;
      $("laporanBadge").classList.toggle("hidden", n === 0);
    }).catch(() => {});
  }
  openTab("soal");
}

function boot() {
  const { auth, googleProvider, sdk } = FB();
  document.querySelectorAll(".tab-btn").forEach(b => b.addEventListener("click", () => openTab(b.dataset.tab)));
  $("gateLoginBtn").addEventListener("click", () => sdk.signInWithPopup(auth, googleProvider).catch(e => toast("Login gagal: " + e.message, "error")));
  const out = () => sdk.signOut(auth);
  $("gateLogoutBtn").addEventListener("click", out);
  $("logoutBtn").addEventListener("click", out);

  initModules();
  initImport();
  initManager();
  initEditModal();
  initProposals();
  initReports();
  initTeam();

  showGate("Panel Pengelola", "Memeriksa akses…");
  sdk.onAuthStateChanged(auth, user => onUser(user).catch(err => { console.error(err); showGate("Terjadi kesalahan", err.message, { logout: true }); }));
}

boot();
