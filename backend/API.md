# API LoFo

Semua respons memakai JSON. Galat memakai bentuk `{"error":"Pesan untuk pengguna"}`. Permintaan yang mengubah data harus berasal dari halaman LoFo; permintaan lintas situs ditolak dengan `403`.

## `GET /api/reports`

Mengembalikan `{"reports":[]}` jika tidak ada laporan **terverifikasi** yang cocok. Laporan yang sudah diklaim tidak muncul lagi. Filter opsional: `q` (kata kunci), `type`, `category`, `location` (teks persis), dan `sort` (`newest` atau `oldest`). Tidak mengembalikan foto, status penitipan, atau laporan yang menunggu verifikasi.

## `GET /api/reports/:id`

Detail publik untuk laporan berstatus `verified` atau `claimed`. Respons `200`: `{"report":{"id","title","description","type","category","location","occurredAt","status","dropoff"}}`. Tidak ada foto laporan, data pelapor, atau bukti klaim. Laporan `pending`, `rejected`, atau yang tidak ada: `404`.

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
| `photos` | Opsional, satu berkas per bagian. Maksimal 1 untuk `hilang` atau 3 untuk `temuan`. Format JPG, PNG, atau WebP, maksimal 5 MiB dan 32 megapiksel per berkas. |

Setelah laporan, foto, dan referensi foto tersimpan: HTTP `201`, contoh `{"report":{"id":24,"status":"pending"}}`. Foto dinormalisasi ke JPEG tanpa metadata dan hanya disajikan melalui API Admin.

Kesalahan: `400` multipart rusak, `401` sesi tidak aktif, `403` asal browser ditolak, `413` ukuran melampaui batas, `415` bukan multipart, `422` isi tidak valid, `503` server sibuk. `500` atau koneksi terputus berarti penyimpanan belum dapat dikonfirmasi; jangan anggap laporan pasti gagal karena pengiriman ulang bisa membuat duplikat.

## `POST /api/claims`

Membutuhkan sesi pengguna. Kirim `multipart/form-data`.

| Kolom | Isi |
| --- | --- |
| `reportId` | ID laporan barang temuan yang sudah terverifikasi |
| `proof` | Bukti kepemilikan, 20–2.000 karakter |
| `photo` | Opsional, satu foto JPG, PNG, atau WebP maksimal 5 MiB dan 32 megapiksel |

Aturan: laporan harus bertipe `temuan` dan berstatus `verified`; pengguna tidak dapat mengklaim laporannya sendiri; satu pengguna hanya dapat mengajukan satu klaim per barang. Teks dan foto bukti bersifat privat dan hanya dapat dibaca Admin.

Respons `201`: `{"claim":{"id":7,"status":"pending"}}`. Galat: `401` belum masuk, `403` asal browser ditolak, `404` barang tidak ada, `409` barang sudah tidak dapat diklaim atau pengguna sudah pernah mengklaim, `413`/`415`/`422` unggahan atau isi tidak valid.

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
| `GET /api/admin/claims/:id` | `200`: `{claim}` berisi bukti teks, status, alasan penolakan, data barang, data pengklaim, dan `photoUrl` bila ada foto. Nama berkas bukti tidak pernah diekspos. ID tidak ditemukan: `404`. |
| `GET /api/admin/claims/:id/photo` | `200`: `image/jpeg` privat. Hanya untuk klaim yang memiliki foto. Tidak ada: `404`. |
| `POST /api/admin/claims/:id/decision` | JSON `{"decision":"approve"}` atau `{"decision":"reject","reason":"Bukti kurang spesifik."}`. Alasan penolakan wajib 1–500 karakter. Persetujuan menandai klaim `approved`, menandai barang menjadi `claimed`, menghilangkannya dari pencarian publik, dan otomatis menolak klaim pending lain untuk barang yang sama. `200`: `{"claim":{"id":7,"status":"approved"},"report":{"id":9,"status":"claimed"}}`. Input tidak valid: `422`; lintas situs: `403`; klaim tidak ada: `404`; klaim sudah diputuskan atau barang tidak lagi dapat diklaim: `409`. |
| `GET /api/admin/users` | `200`: `{users,page,hasNext}`. Filter opsional `q` (nama/email/ID), `role` (`user`, `admin`), `status` (`active`, `suspended`), `page` (25 pengguna per halaman). Setiap pengguna berisi jumlah laporan. Filter tidak valid: `400`. |
| `POST /api/admin/users/:id/status` | JSON `{"status":"suspended"}` atau `{"status":"active"}`. Menonaktifkan akun menghapus semua sesinya dan mencegah login berikutnya. Admin tidak dapat menonaktifkan akun sendiri atau admin aktif terakhir. `200`: `{"user":{"id":2,"status":"suspended"}}`. Status tidak valid: `422`; lintas situs: `403`; pengguna tidak ada: `404`; konflik aturan admin: `409`. |

Ringkasan laporan berisi `id`, `title`, `type`, `category`, `location`, `occurredAt`, `status`, dan `reporterName` (bisa `null`). `dropoff: "pos-satpam"` menunjukkan penitipan fisik, bukan verifikasi. Verifikasi laporan hanya berlaku dari status `pending`; persetujuan menjadi `verified`, satu-satunya status laporan yang muncul di Cari Barang sampai barang tersebut diklaim.

Keputusan laporan yang berhasil dan entri Activity Log disimpan dalam transaksi yang sama. Respons `404` dan `409` tidak membuat entri log.
