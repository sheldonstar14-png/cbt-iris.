// Halaman setup: akun Google PERTAMA yang menekan tombol menjadi owner.
// Setelah situs diinisialisasi (settings/public ada), halaman ini otomatis tertutup oleh firestore.rules.
import "./firebase-config.js";

const $ = id => document.getElementById(id);
const { auth, googleProvider, sdk } = window.IrisFirebase;

function show(msg, { login = false, claim = false, next = false } = {}) {
  $("msg").textContent = msg;
  $("loginBtn").classList.toggle("hidden", !login);
  $("claimBtn").classList.toggle("hidden", !claim);
  $("nextLink").classList.toggle("hidden", !next);
}

async function refresh(user) {
  const initialized = await window.IrisDB.isInitialized();
  if (initialized) {
    return show("Situs sudah disiapkan. Pengelolaan dilakukan lewat Panel Pengelola.", { next: true });
  }
  if (!user) return show("Situs belum punya owner. Masuk dengan akun Google yang akan menjadi pemilik.", { login: true });
  show(`Masuk sebagai ${user.email}. Akun ini akan menjadi owner.`, { claim: true });
}

$("loginBtn").addEventListener("click", () => sdk.signInWithPopup(auth, googleProvider).catch(e => show("Login gagal: " + e.message, { login: true })));

$("claimBtn").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return;
  $("claimBtn").disabled = true;
  try {
    await window.IrisDB.claimOwnership(user);
    show("Berhasil! Kamu sekarang owner. Tambahkan admin & atur situs di Panel Pengelola.", { next: true });
  } catch (err) {
    console.error(err);
    show("Gagal: " + err.message + " (mungkin situs sudah punya owner, atau rules belum dipublikasikan).", {});
  } finally {
    $("claimBtn").disabled = false;
  }
});

sdk.onAuthStateChanged(auth, user => refresh(user));
