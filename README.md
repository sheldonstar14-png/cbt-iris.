# CBT Iris — bank soal latihan (CBT + Praktikum)

Situs latihan soal berbasis HTML/JS murni + Firebase (Auth Google, Firestore) + Cloudinary (gambar).
**Tidak ada email admin/penerima notifikasi yang ditulis di kode.** Semua diatur dari Firestore lewat Panel Pengelola.

## Struktur
| File | Fungsi |
|---|---|
| `js/cms.js`, `js/theme.js`, `js/admin-cms.js` | **CMS**: bawaan + penggabungan konfigurasi, tema (CSS variabel), editor di Panel |
| `js/bundle.js` | Katalog & bundel soal (hemat pembacaan Firestore) |
| `css/admin.css` | Desain Panel Pengelola |
| `js/site-config.js` | **Satu-satunya file konfigurasi**: Firebase, Cloudinary, nama situs bawaan |
| `index.html`, `js/app.js` | Halaman latihan untuk pengguna |
| `admin.html`, `js/admin.js` | Panel Pengelola (owner / admin / kontributor) |
| `setup.html`, `js/setup.js` | Klaim akun owner pertama |
| `firestore.rules` | Aturan keamanan berbasis peran |
| `firebase.json` | Konfigurasi Hosting + rules |
| `apps-script/` | Notifikasi email laporan soal |
| `templates/template-format-iris.txt` | Template format soal |

## 1. Menyiapkan Firebase (sekali saja)
1. Firebase Console → buat proyek → **Build → Authentication → Sign-in method → Google** (aktifkan).
2. **Build → Firestore Database → Create database**.
3. **Project settings → Your apps → Web app** → salin `firebaseConfig` ke `js/site-config.js`.
4. Cloudinary → Settings → Upload → **Upload presets → Add → Signing Mode: Unsigned**. Isi `cloudName` & `uploadPreset` di `site-config.js`.
5. Ubah `defaultSiteName` bila perlu.

## 2. Deploy ke Firebase Hosting
```bash
npm install -g firebase-tools
firebase login
firebase use --add        # pilih proyek
firebase deploy --only firestore:rules,hosting
```
Domain `<proyek>.web.app` otomatis diizinkan untuk login Google. Domain kustom: Authentication → Settings → Authorized domains.

## 3. Klaim owner — LAKUKAN SEGERA setelah deploy
Buka `https://<situs>/setup.html`, login, tekan **Jadikan saya Owner**. Siapa pun yang membuka halaman ini lebih dulu menjadi owner, jadi jangan tunda. Setelah itu halaman otomatis terkunci oleh rules.

## 4. Peran
| Peran | Bisa |
|---|---|
| Owner | Semua, termasuk menambah/menghapus admin & owner |
| Admin | Kelola modul/soal, setujui usulan, laporan, pengaturan, tambah kontributor |
| Kontributor | Hanya mengusulkan soal (masuk antrean persetujuan) |

Tambahkan anggota di **Panel → Tim & Pengaturan** (berdasarkan email Google). Pengguna biasa tidak perlu peran.

## 4b. Fitur pengelolaan soal
- **Urutan**: seret ikon ⋮⋮ atau pakai panah ↑↓; ada pengurutan otomatis (topik, abjad, balik, acak). Urutan tersimpan dan dipakai pengguna (kecuali mode acak).
- **Aksi massal**: centang beberapa soal → ubah topik, pindah modul, arsipkan/pulihkan, hapus.
- **Edit soal**: pindah modul, topik, sumber, catatan, gambar, pilihan & kunci, kolom praktikum (editor baris), gandakan soal.
- **Edit modul**: nama, keterangan, tipe, status. **Kelola topik/submodul**: ganti nama atau gabung topik untuk seluruh modul.
- **Gamifikasi**: bawaan "Bebas". Bila "Aktif", energi 0 langsung menghentikan sesi (Game Over) dan membuka halaman hasil.

## 5. Format Iris (format soal seragam)
Unduh template di Panel (tombol *Template Format Iris*) atau salin *Prompt AI* untuk meminta AI memformat materi. Aturan:
- Pisahkan soal dengan `---`. Satu label per baris: `Label: isi`.
- Label: `Topik, Soal, Gambar, Sumber, A–E, Kunci, Pembahasan, Penjelasan A–E, Mnemonic, Catatan, Hint`.
- Jawaban ganda: `Kunci: A, C`.
- Praktikum: `Tipe: praktikum` + `Kolom 1 (Label): jawaban | sinonim`; tambahkan `[kata kunci]` setelah label untuk kolom deskriptif.
- Baris tanpa label otomatis menyambung ke label sebelumnya.
Tombol **Cek Format** menampilkan galat/peringatan per nomor baris sebelum disimpan. Format JSON dan catatan-belajar PDF (mis. Tabul UTB) tetap dikenali.

## 6. Notifikasi email laporan soal (opsional)
1. Buka <https://script.google.com> → Project baru. Salin isi `apps-script/Code.gs`. Di *Project Settings* centang **Show appsscript.json** lalu salin `apps-script/appsscript.json`.
2. *Project Settings → Google Cloud Platform (GCP) Project → Change project* → isi **nomor proyek** Firebase-mu. (Firebase Console → Project settings → Project number.)
3. Di Google Cloud Console proyek yang sama, aktifkan **Cloud Firestore API**.
4. *Project Settings → Script properties*: tambah `PROJECT_ID` = ID proyek Firebase (mis. `cbt-iris`). Opsional `SITE_URL` = alamat situs.
5. Jalankan fungsi `setupTrigger` sekali (setujui izin). Pemicu berjalan tiap 5 menit. Akun yang menjalankan harus memiliki akses ke proyek Firebase (owner/editor).
6. Isi daftar email penerima di **Panel → Tim & Pengaturan** (boleh lebih dari satu; kosong = tanpa email).

Laporan pada soal yang sama digabung dalam satu email. Laporan lama (sebelum fitur ini) tidak ikut dikirim.

## 6b. CMS: semua tampilan & teks dari Panel
Menu **Identitas & tampilan**, **Mata kuliah**, dan **Sesi & fitur** mengedit `settings/public.cms`:
- Identitas (nama, logo, ikon tab, pesan sampul, footer), tema (dua warna + font + sudut + mode awal), **semua teks antarmuka**, kotak panduan, tautan, pengumuman.
- Kelompok mata kuliah, mode pembahasan & urutan soal, angka gamifikasi, tingkat hasil (Grade A dst.), fitur yang bisa dimatikan, kategori pengaduan, interval cek perbaikan soal.
- Pratinjau langsung (HP/desktop) di sisi kanan; tombol **Simpan** menulis sekali. Bila belum ada CMS tersimpan, situs tampil persis seperti bawaan.

## 6c. Hemat pembacaan Firestore
Ringkasan modul disimpan di `settings/public.catalog` dan soal tiap modul dibundel di `bundles/{modul}__{n}`. Beranda ≈ 1–2 pembacaan, memilih modul ≈ 1–3 (di-cache di perangkat per versi), bukan satu per soal. Panel menerbitkan ulang katalog/bundel otomatis ±3 detik setelah ada perubahan soal (lihat chip "Terbit" di pojok atas). **Deploy `firestore.rules` terbaru** (ada aturan `bundles`) lalu buka Panel sekali agar bundel pertama terbit. Tanpa bundel, situs memakai jalur lama (per soal) sebagai cadangan.
Mode Cheatsheet sudah dihapus.

## 6d. Dua bahasa (ID / EN) per soal
Tiap soal boleh punya terjemahan Inggris di objek `en` (`topic, question, options, explanation, mnemonic, note, hint`). Kolom `en` yang kosong otomatis memakai teks Indonesia.
- **Impor Format Iris**: tambahkan baris berakhiran `EN` di blok soal: `Topik EN:`, `Soal EN:`, `A EN:`…`E EN:`, `Pembahasan EN:`, `Penjelasan A EN:`…, `Mnemonic EN:`, `Catatan EN:`, `Hint EN:`. Kunci jawaban tetap satu (`Kunci:`).
- **Edit satu soal**: Panel → Kelola Soal → Edit → bagian *English version*.
- **Pengguna**: tombol **ID | EN** muncul di halaman soal bila sesi punya soal ber-terjemahan; pilihan disimpan di perangkat. Berlaku untuk soal, opsi, pembahasan, mnemonic, catatan, hint, ekspor PDF, dan ekspor soal salah. Teks antarmuka (tombol/judul dari CMS) tetap satu bahasa.
- Tes: `node tests/lang.test.mjs`.

## 7. Perawatan
- **Arsipkan modul** semester lama (Panel → Daftar Modul → Status = Diarsipkan): hilang dari pengguna tapi data aman. Hapus hanya bila perlu; **Ekspor** dulu untuk cadangan JSON.
- Soal yang diarsipkan/diedit menaikkan versi modul, sehingga cache di perangkat pengguna otomatis diperbarui.
- Riwayat perubahan tiap soal terlihat di jendela Edit.

## Catatan keamanan
Kunci jawaban dikirim ke browser (cocok untuk latihan, bukan ujian sungguhan). `apiKey` Firebase dan preset Cloudinary unsigned memang publik; keamanan data dijaga `firestore.rules`.

## Tes
```bash
node tests/core.test.mjs && node tests/iris.test.mjs && node tests/apps-script.test.mjs && node tests/bundle.test.mjs && node tests/cms.test.mjs
```

## Mode offline (PWA)

CBT Iris bisa dibuka dan dipakai tanpa internet (atau saat WiFi memblokir domain) setelah **sekali** dibuka lewat jaringan yang normal.

- `sw.js` — service worker: menyimpan halaman, Firebase SDK, Tailwind, font, dan gambar Cloudinary. Firestore/Auth tidak disentuh.
- `js/offline.js` — cek keterjangkauan server, salinan katalog, antrean statistik, penanda sesi belum terkirim, tombol **Unduh untuk offline**.
- `manifest.webmanifest` + `assets/icon-*.png` — supaya bisa dipasang ke layar utama (HP: menu browser → *Tambahkan ke layar utama*).
- Cara pakai: buka situs lewat hotspot → tekan **Unduh untuk offline** → selesai. Jawaban sesi tetap tersimpan di perangkat dan terkirim otomatis begitu server terjangkau.
- Setiap domain (`cbt-iris.my.id`, `cbt-iris.web.app`) menyimpan datanya sendiri; lakukan langkah di atas pada domain yang akan dibuka di WiFi bermasalah.
- Bila daftar berkas halaman utama berubah (impor baru), tambahkan ke `SHELL` di `sw.js` dan naikkan `SW_VERSION`. `node tests/offline.test.mjs` memeriksanya.
