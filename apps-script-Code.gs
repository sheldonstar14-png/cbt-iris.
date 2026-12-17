/**
 * CBT IRIS — NOTIFIKASI LAPORAN SOAL VIA EMAIL (Google Apps Script)
 *
 * Alur: pemicu waktu (±5 menit) → baca laporan Firestore yang notified == false
 *       → gabungkan per soal → kirim SATU email ke semua penerima → tandai notified = true.
 *
 * Tidak ada nilai yang di-hardcode:
 *  - ID proyek Firebase : Script Properties → PROJECT_ID
 *  - Penerima email     : Firestore settings/private.notifyEmails (diatur di Panel → Tim & Pengaturan)
 *  - URL situs (opsional): Script Properties → SITE_URL
 * Setup lengkap: lihat README.md bagian "Notifikasi email".
 */

var MAX_PER_RUN = 100;

/* ---------- fungsi murni (diuji di tests/) ---------- */

function parseFsValue(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(parseFsValue);
  if ('mapValue' in v) return parseFsFields(v.mapValue.fields || {});
  return null;
}

function parseFsFields(fields) {
  var out = {};
  Object.keys(fields || {}).forEach(function (k) { out[k] = parseFsValue(fields[k]); });
  return out;
}

function parseFsDoc(doc) {
  var data = parseFsFields(doc.fields || {});
  data.id = String(doc.name).split('/').pop();
  return data;
}

function groupReportsByQuestion(reports) {
  var map = {};
  reports.forEach(function (r) {
    var key = r.questionId || r.id;
    if (!map[key]) map[key] = { questionId: key, preview: r.questionPreview || '', moduleTitle: r.moduleTitle || '', items: [] };
    map[key].items.push(r);
  });
  return Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return b.items.length - a.items.length; });
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildEmail(groups, siteUrl) {
  var total = groups.reduce(function (n, g) { return n + g.items.length; }, 0);
  var subject = '[CBT Iris] ' + total + ' laporan soal baru (' + groups.length + ' soal)';
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px">' +
    '<p>Ada <b>' + total + '</b> laporan baru pada <b>' + groups.length + '</b> soal.</p>';
  groups.forEach(function (g) {
    html += '<div style="border:1px solid #fecdd3;background:#fff1f2;border-radius:8px;padding:10px;margin:8px 0">' +
      '<div><b>"' + escHtml(g.preview) + '"</b></div>' +
      '<div style="color:#64748b;font-size:12px">' + escHtml(g.moduleTitle) + ' · ' + g.items.length + ' laporan</div>';
    g.items.forEach(function (r) {
      var atts = Array.isArray(r.attachments) ? r.attachments : [];
      html += '<div style="margin-top:6px;font-size:13px"><b>' + escHtml(r.category || 'Kendala') + '</b> — ' +
        escHtml(r.reporterName || 'Anonim') +
        (r.wantsReply ? ' <span style="background:#e0f2fe;color:#0369a1;border-radius:6px;padding:1px 6px;font-size:11px">✉ minta balasan: ' + escHtml(r.reporterEmail || '') + '</span>' : '') +
        '<br>' + escHtml(r.description || '') +
        (atts.length ? '<br>Lampiran: ' + atts.map(function (u, i) { return '<a href="' + escHtml(u) + '">gambar ' + (i + 1) + '</a>'; }).join(' · ') : '') +
        '</div>';
    });
    html += '</div>';
  });
  var askReply = groups.reduce(function (n, g) { return n + g.items.filter(function (r) { return r.wantsReply; }).length; }, 0);
  if (askReply) html += '<p><b>' + askReply + ' pelapor meminta balasan</b> — balas dari menu Laporan soal di panel.</p>';
  if (siteUrl) html += '<p><a href="' + escHtml(siteUrl) + '/admin.html">Buka Panel Pengelola</a></p>';
  html += '</div>';
  return { subject: subject, html: html };
}

/* ---------- akses Firestore (REST) ---------- */

function cfg_() {
  var p = PropertiesService.getScriptProperties();
  var projectId = p.getProperty('PROJECT_ID');
  if (!projectId) throw new Error('Script Property PROJECT_ID belum diisi.');
  return { projectId: projectId, siteUrl: (p.getProperty('SITE_URL') || '').replace(/\/+$/, '') };
}

function fsFetch_(url, options) {
  options = options || {};
  options.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  options.muteHttpExceptions = true;
  var res = UrlFetchApp.fetch(url, options);
  var code = res.getResponseCode();
  if (code >= 300) throw new Error('Firestore ' + code + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText() || '{}');
}

function base_(projectId) {
  return 'https://firestore.googleapis.com/v1/projects/' + projectId + '/databases/(default)/documents';
}

function fetchUnnotifiedReports_(projectId) {
  var body = {
    structuredQuery: {
      from: [{ collectionId: 'reports' }],
      where: { fieldFilter: { field: { fieldPath: 'notified' }, op: 'EQUAL', value: { booleanValue: false } } },
      limit: MAX_PER_RUN
    }
  };
  var rows = fsFetch_(base_(projectId) + ':runQuery', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body)
  });
  return rows.filter(function (r) { return r.document; }).map(function (r) { return parseFsDoc(r.document); });
}

function getRecipients_(projectId) {
  try {
    var doc = fsFetch_(base_(projectId) + '/settings/private');
    var list = parseFsFields(doc.fields || {}).notifyEmails || [];
    return list.filter(function (e) { return /^\S+@\S+\.\S+$/.test(e); });
  } catch (e) {
    Logger.log('Tidak bisa membaca settings/private: ' + e.message);
    return [];
  }
}

function markNotified_(projectId, id) {
  fsFetch_(base_(projectId) + '/reports/' + encodeURIComponent(id) + '?updateMask.fieldPaths=notified', {
    method: 'patch', contentType: 'application/json',
    payload: JSON.stringify({ fields: { notified: { booleanValue: true } } })
  });
}

/* ---------- titik masuk ---------- */

function checkNewReports() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return; // proses sebelumnya masih jalan
  try {
    var c = cfg_();
    var reports = fetchUnnotifiedReports_(c.projectId).filter(function (r) { return r.status === 'open'; });
    if (reports.length === 0) return;

    var recipients = getRecipients_(c.projectId);
    if (recipients.length > 0) {
      var mail = buildEmail(groupReportsByQuestion(reports), c.siteUrl);
      MailApp.sendEmail({ to: recipients.join(','), subject: mail.subject, htmlBody: mail.html });
    } else {
      Logger.log('Tidak ada penerima di settings/private.notifyEmails — laporan tidak dikirim lewat email.');
    }
    // Tandai terkirim (juga bila tak ada penerima) agar tidak diproses berulang
    reports.forEach(function (r) { markNotified_(c.projectId, r.id); });
  } finally {
    lock.releaseLock();
  }
}

/** Jalankan SEKALI dari editor untuk membuat pemicu tiap 5 menit. */
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkNewReports') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkNewReports').timeBased().everyMinutes(5).create();
  Logger.log('Pemicu dibuat: checkNewReports tiap 5 menit.');
}
