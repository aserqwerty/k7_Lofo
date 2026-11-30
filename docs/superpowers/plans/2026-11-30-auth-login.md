# Login & Peran Akun Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Login, pendaftaran, sesi, dan proteksi halaman berbasis peran (`user`/`admin`) yang tersimpan di MySQL.

**Architecture:** Modul `backend/auth.cjs` menangani hashing scrypt, validasi, dan sesi berbasis tabel `sessions`. `backend/server.cjs` menambah endpoint auth, membaca sesi dari cookie, memproteksi halaman, dan mewajibkan sesi untuk `POST /api/reports`. Frontend memakai `fetch` untuk form dan navbar.

**Tech Stack:** Node.js 24 (`node:http`, `node:crypto`), mysql2, HTML/CSS/vanilla JS, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-30-auth-login-design.md`

## Global Constraints

- Tanpa dependency baru; hash password memakai `node:crypto` scrypt.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` hanya saat HTTPS.
- Password minimal 8 karakter, maksimal 200; email maksimal 254 dan disimpan lowercase.
- Pesan gagal login: `Email atau kata sandi salah.` (generik).
- Halaman terkunci di-redirect server-side, bukan hanya JS.
- `npm test` harus lulus setelah setiap task.

## Review Focus

- Email duplikat saat register → `409`, bukan `500`.
- Cookie sesi kedaluwarsa/dipalsukan → dianggap belum login.
- `POST /api/reports` tanpa sesi → `401`, bukan tersimpan.
- User non-admin membuka `dashboard.html` → redirect beranda, bukan dashboard.
- Password salah dan email tidak terdaftar memberi pesan yang sama.

---

### Task 1: Skema database & migrasi

**Files:**
- Modify: `backend/schema.sql`
- Create: `backend/migrations/002-auth.sql`

**Interfaces:**
- Produces: tabel `users`, `sessions`, kolom `reports.user_id`.

- [ ] **Step 1: Tulis `backend/migrations/002-auth.sql`**

```sql
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('user', 'admin') NOT NULL DEFAULT 'user',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(64) NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_user (user_id),
  INDEX idx_sessions_expiry (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE reports
  ADD COLUMN user_id INT UNSIGNED DEFAULT NULL,
  ADD CONSTRAINT fk_reports_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL;
```

- [ ] **Step 2: Tambahkan tabel & kolom yang sama ke `backend/schema.sql`** agar instalasi baru langsung lengkap.

- [ ] **Step 3: Terapkan ke database lokal**

Run: `Get-Content -Raw backend/migrations/002-auth.sql | & 'C:\xampp\mysql\bin\mysql.exe' -u root --default-character-set=utf8mb4 lofo`
Expected: tanpa error; `SHOW TABLES` menampilkan `users` dan `sessions`.

- [ ] **Step 4: Grant user aplikasi**

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON lofo.users TO 'lofo_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON lofo.sessions TO 'lofo_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON lofo.users TO 'lofo_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON lofo.sessions TO 'lofo_app'@'localhost';
```

- [ ] **Step 5: Commit**

```bash
git add backend/schema.sql backend/migrations/002-auth.sql
git commit -m "feat: tambah skema users, sessions, dan user_id laporan"
```

---

### Task 2: Modul auth (hashing, validasi, sesi)

**Files:**
- Create: `backend/auth.cjs`
- Test: `test/auth.test.cjs`

**Interfaces:**
- Produces:
  - `class AuthError extends Error` dengan `status`.
  - `hashPassword(password) -> Promise<string>`
  - `verifyPassword(password, stored) -> Promise<boolean>`
  - `validateRegistration({ name, email, password, terms }) -> { name, email, password }`
  - `validateLogin({ email, password }) -> { email, password }`
  - `registerUser(db, data) -> Promise<{ id, name, email, role }>`
  - `authenticateUser(db, { email, password }) -> Promise<{ id, name, email, role }>`
  - `createSession(db, userId, { remember }) -> Promise<{ token, maxAge }>`
  - `readSession(db, request) -> Promise<user|null>`
  - `deleteSession(db, request) -> Promise<void>`
  - `sessionCookie(token, maxAge) -> string`, `clearSessionCookie() -> string`
  - `SESSION_COOKIE = 'lofo_session'`

- [ ] **Step 1: Tulis tes yang gagal** untuk hash/verify, validasi (email, password pendek, terms), dan `verifyPassword` menolak hash rusak.

- [ ] **Step 2: Jalankan** `node --test test/auth.test.cjs` → FAIL karena modul belum ada.

- [ ] **Step 3: Implementasikan `backend/auth.cjs`** dengan scrypt, SHA-256 token sesi, parsing cookie, dan query parameterized.

- [ ] **Step 4: Jalankan** `node --test test/auth.test.cjs` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/auth.cjs test/auth.test.cjs
git commit -m "feat: modul autentikasi scrypt dan sesi database"
```

---

### Task 3: Endpoint register, login, logout, me

**Files:**
- Modify: `backend/server.cjs`
- Test: `test/auth-routes.test.cjs`

**Interfaces:**
- Consumes: semua export `backend/auth.cjs`.
- Produces: endpoint JSON dan cookie sesi.

- [ ] **Step 1: Tulis tes route** memakai DB tiruan: register sukses `201` + `Set-Cookie`; email duplikat `409`; login salah `401`; logout `204`; `/api/me` tanpa cookie `401`.
- [ ] **Step 2: Jalankan tes** → FAIL.
- [ ] **Step 3: Implementasikan** `readJson` (batas 16 KB), origin check, route auth, dan `Set-Cookie`.
- [ ] **Step 4: Jalankan** `npm test` → PASS.
- [ ] **Step 5: Commit**

```bash
git add backend/server.cjs test/auth-routes.test.cjs
git commit -m "feat: endpoint register, login, logout, dan me"
```

---

### Task 4: Proteksi halaman & laporan wajib sesi

**Files:**
- Modify: `backend/server.cjs`
- Modify: `backend/submission.cjs`
- Test: `test/reports.test.cjs`

**Interfaces:**
- `createLoFoServer({ db, uploadsDir, sessionReader = (request) => readSession(db, request) })`
- `saveSubmission(db, uploadsDir, submission, userId)`

- [ ] **Step 1: Update tes** — `withServer` menyuntikkan `sessionReader` default; tambah kasus `POST /api/reports` tanpa sesi → `401`; halaman publik `200`; halaman terkunci → `302` ke `masuk.html`; dashboard untuk user biasa → `302` ke `index.html`.
- [ ] **Step 2: Jalankan** `npm test` → FAIL.
- [ ] **Step 3: Implementasikan** peta proteksi, redirect, `GET /api/me`, dan `user_id` pada laporan.
- [ ] **Step 4: Jalankan** `npm test` → PASS.
- [ ] **Step 5: Commit**

```bash
git add backend/server.cjs backend/submission.cjs test/reports.test.cjs
git commit -m "feat: proteksi halaman dan laporan berbasis sesi"
```

---

### Task 5: Form login/daftar & navbar

**Files:**
- Modify: `web/masuk.html`
- Modify: `web/daftar.html`
- Create: `web/assets/js/auth.js`
- Modify: `web/assets/js/app.js`
- Modify: `backend/server.cjs` (whitelist aset `assets/js/auth.js`)

- [ ] **Step 1: Aktifkan form** — hapus `disabled`, teks simulasi, tambah area error, `data-auth="login"` / `data-auth="register"`.
- [ ] **Step 2: Buat `auth.js`** — submit `fetch` JSON, tampilkan error, redirect `admin → dashboard.html`, `user → index.html`.
- [ ] **Step 3: Update navbar** — `GET /api/me`, tampilkan nama + tombol Keluar; tombol Keluar `POST /api/logout` lalu reload.
- [ ] **Step 4: Verifikasi manual** — login user → beranda; login admin → dashboard; logout kembali menampilkan Masuk/Daftar.
- [ ] **Step 5: Commit**

```bash
git add web/masuk.html web/daftar.html web/assets/js/auth.js web/assets/js/app.js backend/server.cjs
git commit -m "feat: form login dan daftar terhubung ke API"
```

---

### Task 6: Skrip admin manual

**Files:**
- Create: `backend/create-admin.cjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `hashPassword`, `validateRegistration` dari `backend/auth.cjs`.
- Produces: `npm run create-admin -- <email> <password> <nama>`.

- [ ] **Step 1: Buat skrip** yang membaca argumen, memvalidasi, menghitung hash, lalu `INSERT ... role='admin'`; tolak email duplikat dengan pesan jelas.
- [ ] **Step 2: Tambah script** `"create-admin": "node --env-file-if-exists=.env backend/create-admin.cjs"`.
- [ ] **Step 3: Uji** membuat satu admin, lalu login admin → dashboard.
- [ ] **Step 4: Commit**

```bash
git add backend/create-admin.cjs package.json
git commit -m "feat: skrip pembuatan akun admin"
```

---

### Task 7: Verifikasi menyeluruh

- [ ] **Step 1:** `npm test` → semua lulus.
- [ ] **Step 2:** Restart server dan cek `GET /api/reports` → `200`.
- [ ] **Step 3:** Daftar akun baru, login, logout, login admin, akses dashboard, akses `lapor.html` tanpa login → redirect.
- [ ] **Step 4:** Commit perbaikan akhir bila ada.
