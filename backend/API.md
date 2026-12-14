# API laporan LoFo

## `GET /api/reports`

Mengembalikan `{"reports":[]}` jika tidak ada laporan **terverifikasi** yang cocok. Filter opsional: `q` (kata kunci), `type`, `category`, `location` (teks persis), dan `sort` (`newest` atau `oldest`). Tidak mengembalikan foto, status penitipan, atau laporan yang menunggu verifikasi.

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

Kesalahan memakai bentuk `{"error":"…"}`. `400` multipart rusak, `401` sesi tidak aktif, `403` asal browser ditolak, `413` ukuran melampaui batas, `415` bukan multipart, `422` isi tidak valid, `503` server sibuk. `500` atau koneksi terputus berarti penyimpanan belum dapat dikonfirmasi; jangan anggap laporan pasti gagal karena pengiriman ulang bisa membuat duplikat.

## API Admin

Semua rute di bawah memerlukan sesi dengan peran `admin`. Tanpa sesi: `401`; pengguna biasa: `403`. Respons tidak disimpan di cache (`Cache-Control: no-store`). Format galat: `{"error":"Pesan untuk pengguna"}`.

| Rute | Hasil |
| --- | --- |
| `GET /api/admin/dashboard` | `200`: `stats` berisi `totalReports`, `pendingReports`, `verifiedReports`, `rejectedReports`; `trend` berisi tujuh `{date,count}` menurut tanggal kejadian, termasuk hari kosong; `categories` berisi `{category,count}`; `recentReports` berisi hingga lima laporan menunggu. Statistik klaim dan pengguna aktif belum tersedia. |
| `GET /api/admin/categories` | `200`: `{categories}` dengan entri `{category,total,pending,verified,rejected}`. Kategori bawaan tetap ditampilkan walau belum memiliki laporan. Kategori hanya ditampilkan untuk pemantauan, bukan untuk diubah. |
| `GET /api/admin/activity-log` | `200`: `{entries,page,hasNext}`. Entri berisi `id`, `adminName`, `reportId`, `reportTitle`, `action` (`approve` atau `reject`), dan `createdAt` (ISO 8601 UTC). Urutan terbaru berdasarkan ID log. Filter opsional `action` dan `page` (1–100000; 25 entri per halaman); filter tidak valid: `400`. Log tidak berlaku surut untuk keputusan sebelum fitur aktif. |
| `GET /api/admin/reports` | `200`: `{reports,page,hasNext}`. Filter opsional `status` (`pending` sebagai default, `verified`, `rejected`), `q` (kata kunci judul atau ID persis, maks. 100 karakter), `type` (`hilang`, `temuan`), `category` (nama kategori persis, maks. 50 karakter), `page` (1–100000; 25 laporan per halaman). Urutan tanggal kejadian lalu ID terbaru. Filter tidak valid: `400`. |
| `GET /api/admin/reports/:id` | `200`: `{report}` dengan deskripsi, `dropoff`, `rejectionReason`, dan `photos` (`[{id,url}]`). ID tidak ditemukan: `404`. |
| `GET /api/admin/reports/:id/photos/:photoId` | `200`: `image/jpeg` privat. ID foto harus milik laporan tersebut. Foto atau berkas tidak ada: `404`. URL privat tetap privat setelah persetujuan. |
| `POST /api/admin/reports/:id/decision` | JSON `{"decision":"approve"}` atau `{"decision":"reject","reason":"Lokasi penemuan perlu diperjelas."}`. Alasan penolakan setelah dipangkas wajib 1–500 karakter. `200`: `{"report":{"id":1,"status":"rejected","rejectionReason":"Lokasi penemuan perlu diperjelas."}}`. Input tidak valid: `422`; format selain JSON: `415`; lintas situs: `403`; laporan tidak ada: `404`; sudah diputuskan: `409`. |

Ringkasan laporan berisi `id`, `title`, `type`, `category`, `location`, `occurredAt`, `status`, dan `reporterName` (bisa `null`). `dropoff: "pos-satpam"` menunjukkan penitipan fisik, bukan verifikasi. Keputusan hanya berlaku dari status `pending`; persetujuan menjadi `verified`, satu-satunya status yang muncul di `Cari Barang`.

Keputusan yang berhasil dan entri Activity Log disimpan dalam transaksi yang sama. Respons `404` dan `409` tidak membuat entri log.
