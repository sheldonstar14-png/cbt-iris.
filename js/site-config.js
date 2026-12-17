// ============================================================================
// SITE CONFIG — SATU-SATUNYA FILE YANG PERLU DIUBAH UNTUK DEPLOYMENT BARU
// Semua nilai di bawah ini bersifat publik (bukan rahasia). Keamanan data diatur
// oleh firestore.rules. Daftar admin/kontributor & penerima notifikasi TIDAK ada di
// sini: semuanya disimpan di Firestore dan diatur dari halaman Admin.
// ============================================================================

export const SITE_CONFIG = {
  // Firebase Console → Project settings → Your apps → SDK setup and configuration
  firebase: {
    apiKey: "AIzaSyD7ODaDCHNj8ve1pjorU3r4mjV3eAm_voA",
    authDomain: "cbt-iris.firebaseapp.com",
    projectId: "cbt-iris",
    storageBucket: "cbt-iris.firebasestorage.app",
    messagingSenderId: "303489545196",
    appId: "1:303489545196:web:6b5a811622b636ea0206c9",
    measurementId: "G-4NYZ7HJBFR"
  },

  // Cloudinary → Settings → Upload → Upload presets (buat preset bertipe "Unsigned")
  cloudinary: {
    cloudName: "sjmtyk3d",
    uploadPreset: "cbt_iris_preset",
    baseFolder: "cbt-iris"
  },

  // Dipakai bila belum ada pengaturan nama situs di Firestore
  defaultSiteName: "CBT Iris",

  // Firebase App Check (opsional, disarankan). Kosong = tidak aktif.
  // Firebase Console → App Check → daftarkan aplikasi web dengan reCAPTCHA v3 → tempel "site key" di sini.
  appCheckSiteKey: ""
};
