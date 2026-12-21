<div align="center">

# 🟠 LoFo

### Sistem Informasi Pelaporan & Pengembalian Barang Hilang

Platform *lost & found* berbasis web untuk lingkungan **Politeknik Negeri Padang** — melaporkan, mencari, mencocokkan, dan mengklaim barang hilang dalam satu tempat.

![Status](https://img.shields.io/badge/status-backend%20%26%20frontend-2EA043)
![Kelompok](https://img.shields.io/badge/Kelompok-7-FB923C)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)

</div>

---

## 📖 Tentang Proyek

**LoFo (Lost & Found)** adalah sistem informasi yang membantu sivitas akademika Politeknik Negeri Padang melaporkan, menelusuri, dan mengambil kembali barang yang hilang di lingkungan kampus.

Sebelumnya, proses ini berjalan manual: laporan tersebar di grup WhatsApp, barang temuan menumpuk di pos satpam tanpa data yang terpusat, dan klaim kepemilikan sering kali tidak dapat diverifikasi. LoFo menyatukan seluruh proses tersebut ke dalam satu platform yang terstruktur, transparan, dan mudah diakses dari HP maupun laptop.

**Masalah yang diselesaikan:**

- Laporan barang hilang/temuan tersebar dan cepat tenggelam di grup chat.
- Tidak ada pencocokan otomatis antara barang hilang dan barang temuan.
- Klaim kepemilikan rawan salah orang karena tidak ada verifikasi bukti.
- Data barang di pos satpam tidak tercatat rapi dan sulit ditelusuri.

**Solusi yang ditawarkan:**

- Satu pusat laporan barang hilang dan temuan kampus.
- Pencarian dengan kata kunci, kategori, dan status.
- Pengajuan klaim dengan bukti kepemilikan yang diverifikasi admin.
- Notifikasi perkembangan laporan dan klaim.
- Rencana pencocokan otomatis (*auto-matching*) dan donasi sukarela QRIS.

---

## ✨ Fitur Utama

### Untuk Pengguna

| Fitur | Deskripsi |
|---|---|
| Registrasi akun | Daftar dengan nama, email, dan kata sandi. |
| Login & logout | Masuk menggunakan email dan kata sandi. |
| Lapor barang hilang | Terbitkan laporan kehilangan berisi ciri barang, lokasi, waktu, dan foto. |
| Lapor barang temuan | Laporkan barang yang ditemukan beserta pos penitipan (*drop-off*) resmi. |
| Cari & filter barang | Telusuri barang berdasarkan kata kunci, kategori, dan status (hilang/temuan). |
| Detail barang | Lihat deskripsi, lokasi, status, dan ajukan klaim. Foto laporan tetap privat untuk Admin. |
| Ajukan klaim | Klaim kepemilikan barang temuan dengan ciri khusus dan foto bukti opsional. |
| Kelola laporan saya | Pantau riwayat laporan dan status klaim. |
| Notifikasi | Terima pembaruan status laporan, klaim, dan rekomendasi kecocokan barang. |
| Profil & kata sandi | Perbarui data akun dan ganti kata sandi. |

### Untuk Admin

| Fitur | Deskripsi |
|---|---|
| Dashboard analitik | Ringkasan total laporan, klaim masuk, pengguna aktif, tren laporan, dan antrean tindakan. |
| Verifikasi klaim | Tinjau bukti kepemilikan lalu setujui atau tolak klaim. Persetujuan menandai barang sudah diklaim dan menolak klaim pesaing. |
| Kelola laporan | Verifikasi atau tolak laporan yang masuk sebelum tampil di Cari Barang. |
| Kelola pengguna | Tangguhkan (*suspend*) atau pulihkan akun pengguna. Akun yang ditangguhkan langsung kehilangan semua sesinya. |

### Fitur Sistem (rencana pengembangan)

- **Auto-matching** laporan hilang dan temuan berdasarkan kategori, lokasi, waktu, dan kemiripan deskripsi (ambang kecocokan ≥ 70%).
- **Donasi sukarela QRIS** pasca lapor/klaim dengan alur 2-state (scan → terima kasih), sepenuhnya opsional.
- **Verifikasi OTP WhatsApp** 6 digit saat registrasi (berlaku 5 menit).

---

## 🔄 Bagaimana LoFo Bekerja

1. **Laporkan barang** — tulis deskripsi lengkap, ciri khusus, lokasi terakhir, dan lampirkan foto.
2. **Cari & verifikasi** — pengguna mencari barang, Admin memverifikasi laporan sebelum tampil publik.
3. **Klaim & ambil** — ajukan klaim dengan bukti kepemilikan, tunggu keputusan Admin, lalu ambil barang di pos penitipan.

---

## 🚀 Cara Menjalankan

Aplikasi membutuhkan **Node.js 24+** dan **MySQL** (XAMPP). Login, laporan, dan pencarian berjalan lewat server Node. Membuka file HTML langsung atau memakai Live Server tidak akan menghubungkan API.

1. Ikuti langkah database dan `GRANT` pada **`.env.example`**.
2. Salin `.env.example` menjadi `.env`, lalu isi `DB_PASSWORD`.
3. Jalankan dari root repository:

```bash
npm ci
npm start
```

4. Buka **http://127.0.0.1:3000/**.
5. Daftar akun lewat halaman **Daftar**, atau buat admin:

```bash
npm run create-admin -- admin@lofo.id "adminlofo123" "Nama Admin"
```

> Database lama: jalankan migrasi yang belum diterapkan **sekali** secara berurutan: `001-report-submission.sql`, `002-auth.sql`, `003-admin-verification.sql`, `004-admin-activity-log.sql`, lalu `004-claims-users-status.sql`. Lihat hak akses terbaru di `.env.example`. Untuk instalasi baru, cukup impor `backend/schema.sql`.

### Pengujian

```bash
npm test
```

Tes MySQL asli dijalankan dengan `LOFO_MYSQL_TEST=1 npm test` (PowerShell: `$env:LOFO_MYSQL_TEST='1'; npm test`). Tes browser memerlukan Playwright dan diaktifkan lewat `LOFO_PLAYWRIGHT_MODULE`.

---

## 🔐 Login & Peran Akun

Autentikasi memakai sesi database dan cookie `HttpOnly`. Kata sandi di-hash dengan **scrypt** bawaan Node.js. Tidak ada akun demo bawaan.

### Pengguna biasa

Daftar di **`daftar.html`** (nama, email, kata sandi minimal 8 karakter), lalu masuk di **`masuk.html`**. Setelah masuk, pengguna diarahkan ke beranda.

### Admin

Admin tidak bisa mendaftar dari web. Buat lewat terminal:

```bash
npm run create-admin -- admin@lofo.id "adminlofo123" "Nama Admin"
```

Login admin diarahkan ke **`dashboard.html`**. Pengguna biasa yang membuka dashboard dialihkan ke beranda.

Menu **Kategori** menampilkan jumlah laporan per status dan membuka antrean sesuai kategori. **Activity Log** menampilkan keputusan verifikasi admin sejak fitur diaktifkan.

### Halaman yang perlu login

`lapor.html`, `lapor-hilang.html`, `lapor-temuan.html`, `klaim.html`, `laporan-saya.html`, dan `notifikasi.html`. Pengunjung tanpa sesi dialihkan ke `masuk.html`; setelah masuk, server mengembalikan mereka ke halaman yang dituju (misalnya detail klaim barang).

### Batas percobaan

Login dibatasi 10 percobaan per 15 menit untuk kombinasi IP + email. Pendaftaran dibatasi 10 akun per jam per IP.

### Lupa kata sandi

Belum tersedia pada versi ini.

---

## 🗂️ Halaman Aplikasi

| File | Halaman | Fungsi |
|---|---|---|
| `index.html` | Beranda | Hero, statistik, 3 langkah kerja, kategori populer, laporan terbaru. |
| `masuk.html` | Login | Form masuk pengguna dengan opsi "Ingat saya". |
| `daftar.html` | Registrasi | Form pendaftaran akun. |
| `cari.html` | Cari Barang | Pencarian real-time, filter kategori & status, kartu hasil. |
| `detail.html` | Detail Barang | Deskripsi, informasi barang, status, dan tombol klaim. Foto laporan tidak ditampilkan publik. |
| `lapor-hilang.html` | Lapor Hilang | Formulir pelaporan barang hilang. |
| `lapor-temuan.html` | Lapor Temuan | Formulir pelaporan barang temuan + lokasi drop-off. |
| `klaim.html` | Ajukan Klaim | Form klaim kepemilikan dengan bukti teks 20–2.000 karakter + satu foto opsional. |
| `dashboard.html` | Dashboard Admin | Statistik laporan, klaim, tren 7 hari, antrean tindakan. |
| `notifikasi.html` | Notifikasi | Daftar pemberitahuan dan aksi "tandai sudah dibaca". |

---

## 🧰 Teknologi

**Saat ini:**

- Frontend HTML5 semantik, CSS3 responsif, dan JavaScript vanilla tanpa framework.
- Backend Node.js 24+ memakai server HTTP bawaan, tanpa framework web.
- Database MySQL/MariaDB melalui `mysql2`.
- Sesi database dengan cookie `HttpOnly`; kata sandi di-hash memakai **scrypt**.
- `sharp` menormalisasi foto laporan dan bukti klaim menjadi JPEG tanpa metadata.
- Foto laporan dan bukti klaim disimpan privat di `uploads/` dan hanya disajikan lewat API Admin.
- Pengujian `node:test`; tes MySQL diaktifkan dengan `LOFO_MYSQL_TEST=1`, tes browser opsional dengan `LOFO_PLAYWRIGHT_MODULE`.

**Rencana pengembangan:**

- WhatsApp Gateway (Fonnte/Twilio) untuk OTP.
- Auto-matching laporan hilang dan temuan.
- Integrasi QRIS untuk donasi sukarela.

---

## 📁 Struktur Proyek

```text
k7_Lofo/
├─ backend/
│  ├─ server.cjs          # Routing HTTP, halaman, aset, dan sesi
│  ├─ auth.cjs            # Registrasi, login, sesi, scrypt
│  ├─ reports.cjs         # Pencarian dan detail publik
│  ├─ claims.cjs          # Pengajuan dan keputusan klaim
│  ├─ users.cjs           # Daftar dan status pengguna
│  ├─ admin.cjs           # API dashboard, laporan, klaim, pengguna
│  ├─ schema.sql          # Skema instalasi baru
│  ├─ API.md              # Dokumentasi API
│  └─ migrations/         # Migrasi database lama
├─ test/                  # Unit, integrasi, dan tes browser opsional
├─ web/
│  ├─ index.html          # Beranda
│  ├─ masuk.html          # Login
│  ├─ daftar.html         # Registrasi
│  ├─ cari.html           # Pencarian & filter
│  ├─ detail.html         # Detail barang + tombol klaim
│  ├─ lapor-hilang.html   # Form laporan kehilangan
│  ├─ lapor-temuan.html   # Form laporan temuan
│  ├─ klaim.html          # Form klaim kepemilikan
│  ├─ dashboard.html      # Dashboard admin
│  ├─ notifikasi.html     # Pusat notifikasi
│  └─ assets/
│     ├─ css/style.css    # Styling aplikasi
│     ├─ css/admin.css    # Styling dashboard admin
│     └─ js/              # Perilaku halaman dan API
├─ .gitignore
└─ README.md
```

---

## 📌 Status Proyek

| Komponen | Status |
|---|---|
| UI 10 halaman (desktop & mobile) | ✅ Selesai |
| Pencarian & filter kategori/status | ✅ Berjalan (database) |
| Validasi form | ✅ Berjalan (client + server) |
| Login & registrasi | ✅ Berjalan (sesi database, scrypt) |
| Backend & database | ✅ Berjalan (laporan, klaim, pengguna) |
| Verifikasi klaim | ✅ Berjalan (setujui/tolak + bukti privat) |
| Kelola pengguna | ✅ Berjalan (tangguhkan/pulihkan) |
| Foto laporan & bukti klaim privat | ✅ Berjalan (API Admin) |
| OTP WhatsApp | ⬜ Belum |
| Auto-matching | ⬜ Belum |
| Donasi QRIS | ✅ Berjalan (statis, catatan klaim pengguna) |
| Proteksi role admin | ✅ Berjalan (sesi + role) |

---

## 🗺️ Roadmap

- [x] Desain dan implementasi antarmuka 10 halaman
- [x] Navbar, bottom navigation, dan footer responsif
- [x] Pencarian real-time dan filter kategori/status
- [x] Validasi form dan toast
- [x] API backend dan skema database (`users`, `sessions`, `reports`, `report_photos`, `claims`)
- [x] Autentikasi sesi database, scrypt, dan proteksi halaman berbasis role
- [x] Unggah foto laporan (maks. 5 MB per foto)
- [x] Verifikasi klaim, penolakan otomatis klaim pesaing, dan status barang diklaim
- [x] Kelola pengguna: tangguhkan/pulihkan, hapus sesi, dan lindungi admin terakhir
- [x] Bukti klaim privat dan hanya dapat dibaca Admin
- [ ] OTP WhatsApp 6 digit
- [ ] Auto-matching dengan ambang kecocokan ≥ 70%
- [x] Donasi sukarela QRIS 2-state pasca lapor/klaim (catatan klaim pengguna, belum terverifikasi pembayaran)
- [x] Pengujian unit dan integrasi (`node:test`)
- [ ] Uji browser otomatis (Playwright opsional)

---

## 👥 Tim Pengembang

### Kelompok 7

| Nama | NIM |
|---|---|
| Achmad Ghozali | 2411083001 |
| Fadilah Aulia | 2411081007 |
| Amelia Amanatul Islam | 2411082002 |

**Mata Kuliah:** Proyek
**Program Studi:** Teknologi Rekayasa Perangkat Lunak
**Jurusan:** Teknologi Informasi — Politeknik Negeri Padang

---

## 📄 Lisensi

Proyek ini dibuat untuk keperluan akademik mata kuliah Proyek di Politeknik Negeri Padang. Belum dilisensikan untuk penggunaan komersial.
