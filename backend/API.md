# API LoFo

Respons data memakai JSON, kecuali rute foto. Galat memakai bentuk `{"error":"Pesan untuk pengguna"}`. Permintaan yang mengubah data harus berasal dari halaman LoFo; permintaan lintas situs ditolak dengan `403`.

## `GET /api/reports`

Respons `200`: `{reports,authenticated}` dengan `Cache-Control: no-store`. Hanya laporan `verified`, tanpa barang yang sudah diklaim. Tamu menerima `{id,title}` dan bisa memakai `q` (nama barang) dan `sort` (`newest` atau `oldest`). Dengan sesi aktif, tiap laporan memuat deskripsi, kategori, jenis, lokasi, tanggal, dan `photoUrl` (foto pertama atau `null`). Sesi diperlukan untuk filter `type`, `category`, dan `location`; tanpa sesi filter itu menghasilkan `403`.

## `GET /api/reports/:id`

Detail untuk sesi aktif; tanpa sesi: `401`. Respons `200`: `{report}` berisi `id`, `title`, `description`, `type`, `category`, `location`, `occurredAt`, `status`, `dropoff`, `canReportFound`, dan `photos` (`[{id,url}]` untuk `verified`, kosong untuk `claimed`). `canReportFound` hanya benar pada laporan hilang terverifikasi yang dimiliki akun lain. Laporan `pending`, `rejected`, atau yang tidak ada: `404`. Tidak mengirim identitas, kontak pelapor, atau bukti klaim.

## Autentikasi Google (OAuth 2.0)

Tombol "Masuk/Daftar dengan Google" di `masuk.html` dan `daftar.html` mengarah ke `GET /api/auth/google?next=<jalur-aman-opsional>`. Server mengalihkan ke Google (scope `openid email profile`, `state` + PKCE S256 disimpan di cookie `lofo_oauth` sementara), lalu Google kembali ke `GET /api/auth/google/callback?code=...&state=...`. Server menukar kode, mengambil profil, menolak email yang belum terverifikasi Google, lalu mencari/membuat akun (`users.google_sub`) dan menerbitkan sesi yang sama dengan login email. Kegagalan mengalihkan ke `/masuk.html?error=google`. Butuh `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` di `.env`; redirect URI lokal: `http://127.0.0.1:3000/api/auth/google/callback`. Login Google tidak memerlukan captcha dan tidak membuat akun admin.

Captcha login email memakai Cloudflare Turnstile: `POST /api/login` menerima `captchaToken` yang diverifikasi di server (`TURNSTILE_SECRET_KEY`) sebelum kata sandi dicek. Token kosong/tidak valid: `422`. Login Google tidak memakai captcha.

## `GET /api/reports/:id/photos/:photoId`

Sesi aktif diperlukan (`401` tanpa sesi). `200`: `image/jpeg`, `Cache-Control: no-store`. Foto tidak ada, bukan dari laporan tersebut, atau status laporan bukan `verified`: `404`.

## `POST /api/reports`

Kirim `multipart/form-data` dari halaman LoFo dengan sesi yang masih aktif.

| Kolom | Isi |
| --- | --- |
| `type` | `hilang` atau `temuan` |
| `title` | Nama barang, maksimal 160 karakter |
| `description` | Ciri barang, maksimal 2.000 karakter |
| `category` | `elektronik`, `dompet`, `kunci`, `dokumen`, `pakaian`, atau `lainnya` |
| `location` | Lokasi, maksimal 100 karakter |
| `occurredAt` | Tanggal valid `YYYY-MM-DD` |
| `dropoff` | Opsional, `pos-satpam` hanya untuk `temuan` |
| `lostReportId` | Opsional, hanya untuk `temuan`: ID laporan `hilang` terverifikasi milik akun lain. Jika ditautkan, isi `whatsapp` atau pilih `pos-satpam`. |
| `whatsapp`, `whatsappConsent` | Opsional, hanya untuk `temuan`: nomor Indonesia (`08…` atau `+62…`) dan persetujuan `yes` wajib jika nomor diisi. Nomor disimpan dalam format `62…`. |
| `photos` | Opsional, satu berkas per bagian. Maksimal 1 untuk `hilang` atau 3 untuk `temuan`. Format JPG, PNG, atau WebP, maksimal 5 MiB dan 32 megapiksel per berkas. |

Setelah laporan, foto, dan referensi foto tersimpan: HTTP `201`, contoh `{"report":{"id":24,"status":"pending"}}`. Foto dinormalisasi ke JPEG tanpa metadata. Pengguna dengan sesi aktif baru bisa melihat foto setelah laporan diverifikasi, sampai barang diklaim.

Kesalahan: `400` multipart rusak, `401` sesi tidak aktif, `403` asal browser ditolak, `413` ukuran melampaui batas, `415` bukan multipart, `422` isi tidak valid, `503` server sibuk. `500` atau koneksi terputus berarti penyimpanan belum dapat dikonfirmasi; jangan anggap laporan pasti gagal karena pengiriman ulang bisa membuat duplikat.

## `POST /api/donations`

Mencatat donasi sukarela yang diklaim pengguna setelah mengirim laporan atau klaim. Membutuhkan sesi pengguna dan permintaan JSON dari halaman LoFo. Isi: `contextType` (`report` atau `claim`), `contextId` (ID laporan/klaim milik akun yang login), dan `amount` opsional dalam rupiah (bilangan bulat 1000–10000000, atau kosong). Berhasil: HTTP `201`, contoh `{"donation":{"id":3,"contextType":"report","contextId":24,"amount":10000}}`. Satu catatan per pengguna dan konteks; pengiriman ulang mengembalikan catatan yang sama. Kesalahan: `401` sesi tidak aktif, `403` asal browser ditolak, `404` konteks tidak ditemukan atau bukan milik akun, `405` metode selain POST, `415` bukan JSON, `422` isi tidak valid.

Catatan bersifat klaim pengguna: pembayaran terjadi di luar sistem melalui QRIS statis dan tidak diverifikasi server. Donasi tidak memengaruhi verifikasi laporan atau klaim.

## `POST /api/claims`

Membutuhkan sesi pengguna. Kirim `multipart/form-data`.

| Kolom | Isi |
| --- | --- |
| `reportId` | ID laporan barang temuan yang sudah terverifikasi |
| `proof` | Bukti kepemilikan, 20–2.000 karakter |
| `photo` | Opsional, satu foto JPG, PNG, atau WebP maksimal 5 MiB dan 32 megapiksel |
| `identity` | Wajib, satu foto bagian depan KTM atau KTP yang jelas dan tidak buram, dengan batas format dan ukuran yang sama |

Aturan: laporan harus bertipe `temuan` dan berstatus `verified`; pengguna tidak dapat mengklaim laporannya sendiri; satu pengguna hanya dapat mengajukan satu klaim per barang. Teks dan foto bukti bersifat privat dan hanya dapat dibaca Admin.

Server memvalidasi format dan ukuran foto, bukan keterbacaan atau keabsahan kartu. Foto identitas hanya tersedia untuk Admin selama klaim `pending` dan belum lewat 30 hari. Foto dihapus dari data aktif saat keputusan (termasuk penolakan otomatis). Foto kedaluwarsa dibersihkan saat server mulai, lalu tiap jam saat server aktif. Backup DB perlu retensi dan pembatasan akses tersendiri. Klaim lama tanpa kartu atau klaim dengan kartu kedaluwarsa tidak bisa disetujui (`422`); penolakan tetap tersedia.

Respons `201`: `{"claim":{"id":7,"status":"pending"}}`. Galat: `401` belum masuk, `403` asal browser ditolak, `404` barang tidak ada, `409` barang sudah tidak dapat diklaim atau pengguna sudah pernah mengklaim, `413`/`415`/`422` unggahan atau isi tidak valid.

## `GET /api/me/activity`

Riwayat privat milik akun dalam sesi. Tanpa sesi: `401`. Respons `200`: `{items,page,hasNext}` dan `Cache-Control: no-store`. Parameter `page` (1–100000, 25 entri per halaman) dan `view` (`reports` sebagai default, `claims`, atau `updates`); filter tidak valid: `400`.

- `reports`: `{id,title,type,location,occurredAt,status,dropoff,rejectionReason}`.
- `claims`: `{id,reportId,title,status,rejectionReason}`. Klaim `approved` juga memuat `dropoff`, `receivedAt` (`null` sampai diterima), dan `whatsapp` jika penemu memberi izin dan barang belum diterima. Nomor tidak dikirim di endpoint lain.
- `updates`: `{kind,id,title,status,rejectionReason}`, terbaru dulu. `kind` adalah `report`, `claim`, atau `match`. `match` berisi ID dan judul temuan terverifikasi yang masih bisa diklaim dan ditautkan ke laporan hilang terverifikasi milik akun dalam sesi. Tidak ada status baca atau notifikasi eksternal.

Foto, bukti klaim, dan identitas pihak lain tidak dikirim.

## `POST /api/me/claims/:id/received`

Konfirmasi penerimaan oleh pengklaim yang disetujui; tanpa body. Respons `200`: `{"received":true}`. Pengulangan tidak mengubah waktu penerimaan. Jika temuan tertaut ke laporan hilang milik pengklaim, laporan hilang itu dikeluarkan dari pencarian saat penerimaan dikonfirmasi. `401` tanpa sesi, `403` lintas situs, `404` klaim tidak ditemukan atau bukan milik akun, `409` klaim belum disetujui. Tidak mengirim pembayaran atau membuka halaman donasi.

## API Admin

Semua rute di bawah memerlukan sesi dengan peran `admin`. Tanpa sesi: `401`; pengguna biasa: `403`. Respons tidak disimpan di cache (`Cache-Control: no-store`).

| Rute | Hasil |
| --- | --- |
| `GET /api/admin/dashboard` | `200`: `stats` berisi `totalReports`, `pendingReports`, `verifiedReports`, `rejectedReports`, `pendingClaims`, dan `activeUsers`; `trend` berisi tujuh `{date,count}` menurut tanggal kejadian, termasuk hari kosong; `categories` berisi `{category,count}`; `recentReports` berisi hingga lima laporan menunggu. |
| `GET /api/admin/categories` | `200`: `{categories}` dengan entri `{category,total,pending,verified,rejected,claimed}`. Kategori bawaan tetap ditampilkan walau belum memiliki laporan. Kategori hanya ditampilkan untuk pemantauan, bukan untuk diubah. |
| `GET /api/admin/activity-log` | `200`: `{entries,page,hasNext}`. Entri berisi `id`, `adminName`, `reportId`, `reportTitle`, `action` (`approve` atau `reject`), dan `createdAt` (ISO 8601 UTC). Urutan terbaru berdasarkan ID log. Filter opsional `action` dan `page` (1–100000; 25 entri per halaman); filter tidak valid: `400`. Log tidak berlaku surut untuk keputusan sebelum fitur aktif. |
| `GET /api/admin/reports` | `200`: `{reports,page,hasNext}`. Filter opsional `status` (`pending` sebagai default, `verified`, `rejected`, `claimed`), `q` (kata kunci judul atau ID persis, maks. 100 karakter), `type` (`hilang`, `temuan`), `category` (nama kategori persis, maks. 50 karakter), `page` (1–100000; 25 laporan per halaman). Urutan tanggal kejadian lalu ID terbaru. Filter tidak valid: `400`. |
| `GET /api/admin/reports/:id` | `200`: `{report}` dengan deskripsi, `dropoff`, `rejectionReason`, dan `photos` (`[{id,url}]`). ID tidak ditemukan: `404`. |
| `GET /api/admin/reports/:id/photos/:photoId` | `200`: `image/jpeg` privat. ID foto harus milik laporan tersebut. Foto atau berkas tidak ada: `404`. |
| `POST /api/admin/reports/:id/decision` | JSON `{"decision":"approve"}` atau `{"decision":"reject","reason":"Lokasi penemuan perlu diperjelas."}`. Alasan penolakan setelah dipangkas wajib 1–500 karakter. `200`: `{"report":{"id":1,"status":"rejected","rejectionReason":"Lokasi penemuan perlu diperjelas."}}`. Input tidak valid: `422`; format selain JSON: `415`; lintas situs: `403`; laporan tidak ada: `404`; sudah diputuskan: `409`. |
| `GET /api/admin/claims` | `200`: `{claims,page,hasNext}`. Filter opsional `status` (`pending` sebagai default, `approved`, `rejected`), `q` (judul barang, nama/email pengklaim, atau ID klaim persis), `page` (25 klaim per halaman). Filter tidak valid: `400`. |
| `GET /api/admin/claims/:id` | `200`: `{claim}` berisi bukti teks, status, alasan penolakan, data barang, data pengklaim, `photoUrl` bila ada foto, dan `identityUrl` bila kartu tersedia. Nama berkas bukti tidak pernah diekspos. ID tidak ditemukan: `404`. |
| `GET /api/admin/claims/:id/photo` | `200`: `image/jpeg` privat. Hanya untuk klaim yang memiliki foto. Tidak ada: `404`. |
| `GET /api/admin/claims/:id/identity` | `200`: `image/jpeg` privat. Hanya untuk kartu yang tersedia dan belum kedaluwarsa pada klaim `pending`; selain itu `404`. |
| `POST /api/admin/claims/:id/decision` | JSON `{"decision":"approve"}` atau `{"decision":"reject","reason":"Bukti kurang spesifik."}`. Alasan penolakan wajib 1–500 karakter. Persetujuan menandai klaim `approved`, menandai barang menjadi `claimed`, menghilangkannya dari pencarian publik, dan otomatis menolak klaim pending lain untuk barang yang sama. `200`: `{"claim":{"id":7,"status":"approved"},"report":{"id":9,"status":"claimed"}}`. Input tidak valid: `422`; lintas situs: `403`; klaim tidak ada: `404`; klaim sudah diputuskan atau barang tidak lagi dapat diklaim: `409`. |
| `GET /api/admin/users` | `200`: `{users,page,hasNext}`. Filter opsional `q` (nama/email/ID), `role` (`user`, `admin`), `status` (`active`, `suspended`), `page` (25 pengguna per halaman). Setiap pengguna berisi jumlah laporan. Filter tidak valid: `400`. |
| `POST /api/admin/users/:id/status` | JSON `{"status":"suspended"}` atau `{"status":"active"}`. Menonaktifkan akun menghapus semua sesinya dan mencegah login berikutnya. Admin tidak dapat menonaktifkan akun sendiri atau admin aktif terakhir. `200`: `{"user":{"id":2,"status":"suspended"}}`. Status tidak valid: `422`; lintas situs: `403`; pengguna tidak ada: `404`; konflik aturan admin: `409`. |

Ringkasan laporan berisi `id`, `title`, `type`, `category`, `location`, `occurredAt`, `status`, dan `reporterName` (bisa `null`). `dropoff: "pos-satpam"` menunjukkan penitipan fisik, bukan verifikasi. Verifikasi laporan hanya berlaku dari status `pending`; persetujuan menjadi `verified`, satu-satunya status laporan yang muncul di Cari Barang sampai barang tersebut diklaim.

Keputusan laporan yang berhasil dan entri Activity Log disimpan dalam transaksi yang sama. Respons `404` dan `409` tidak membuat entri log.
