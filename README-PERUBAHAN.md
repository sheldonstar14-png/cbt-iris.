# CBT Iris — ringkasan perbaikan

Struktur folder (tetap sama, ada 2 file baru):
- index.html, admin.html            (perubahan kecil)
- js/app.js                         (ditulis ulang)
- js/engine-cbt.js, js/engine-praktikum.js   (ditulis ulang; tidak lagi butuh state.js)
- js/admin-importer.js              (ditulis ulang)
- js/question-parser.js             (BARU — parser & validasi soal)
- js/firebase-config.js             (perubahan kecil)
- firestore.rules                   (BARU — tempel di Firebase Console → Firestore → Rules → Publish)

js/state.js tidak dipakai lagi, boleh dihapus.
css/style.css tidak berubah (tidak saya terima); pastikan masih memuat kelas
glass, tt, opt-btn, nav-pill, energy-bar, ring-anim, vignette-zoom, animate-fadeIn/slideUp/pop.
