# Login & Peran Akun — Desain

**Tanggal:** 2026-11-30
**Branch:** `fadilahaulia`

## Tujuan

Membuat login dan pendaftaran benar-benar berfungsi dengan akun tersimpan di database. Pengguna biasa diarahkan ke beranda, admin ke dashboard. Aksi melaporkan dan mengklaim wajib login.

## Peran

- `user` — mendaftar sendiri lewat `daftar.html`.
- `admin` — dibuat manual lewat skrip; tidak ada pendaftaran admin dari web.

## Perilaku halaman

| Halaman | Tanpa login | User | Admin |
|---|---|---|---|
| index, cari, detail, tentang | lihat | lihat | lihat |
| masuk, daftar | form | redirect beranda | redirect dashboard |
| lapor, lapor-hilang, lapor-temuan | redirect masuk | boleh | boleh |
| klaim, laporan-saya, notifikasi | redirect masuk | boleh | boleh |
| dashboard | redirect masuk | redirect beranda | boleh |

## Database

- `users`: id, name, email unik, password_hash, role (`user`/`admin`), created_at.
- `sessions`: id (SHA-256 token), user_id, expires_at, created_at.
- `reports.user_id` nullable + foreign key (data lama tetap valid).

## Backend

- Hash password memakai scrypt bawaan `node:crypto` + salt acak, verifikasi timing-safe.
- Sesi disimpan di database; cookie `lofo_session` bersifat HttpOnly, SameSite=Lax, Secure saat HTTPS.
- "Ingat saya" → cookie 30 hari; tanpa centang → cookie sesi browser (masa berlaku DB 24 jam).
- Endpoint: `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`.
- `POST /api/reports` wajib sesi dan menyimpan `user_id`.
- Rate limit login: 10 percobaan / 15 menit per IP.
- Pesan login gagal selalu generik agar tidak membocorkan email terdaftar.

## Frontend

- Form masuk/daftar aktif, kirim JSON, tampilkan error server, redirect sesuai role.
- Navbar menampilkan nama + tombol Keluar saat login.
- Halaman terkunci dialihkan oleh server, bukan hanya JavaScript.

## Di luar cakupan

OTP WhatsApp, login Google, reset kata sandi, dan backend klaim.
