const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const { createLoFoServer } = require('../backend/server.cjs');
const { readSession } = require('../backend/auth.cjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4v5Th/1IGEP6/lAEAMfoGke+6TYoAAAAASUVORK5CYII=', 'base64');
function reportForm(type, photos = []) {
  const form = new FormData();
  for (const [name, value] of Object.entries({ type, title: 'Botol biru', category: 'lainnya', location: 'Gedung A', description: 'Tutup putih', occurredAt: '2025-05-01' })) form.set(name, value);
  for (const photo of photos) form.append('photos', new Blob([photo], { type: 'image/png' }), 'foto.png');
  return form;
}

const defaultSession = { id: 1, name: 'Tes', email: 'tes@lofo.id', role: 'user' };

async function withServer(t, dependencies = {}) {
  const server = createLoFoServer({ sessionReader: async () => defaultSession, ...dependencies });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('jenis di luar daftar ditolak sebelum membaca database', async (t) => {
  const url = await withServer(t);
  const response = await fetch(`${url}/api/reports?type=lain`);
  assert.equal(response.status, 400);
  assert.equal(typeof (await response.json()).error, 'string');
});

test('tamu hanya menerima nama dan tautan; detail mempertahankan tujuan setelah masuk', async (t) => {
  const url = await withServer(t, { sessionReader: async () => null, db: {
    async execute(sql) {
      assert.doesNotMatch(sql, /description|location|report_photos/);
      return [[{ id: 4, title: 'Kunci', description: 'Privat', location: 'Gedung A' }]];
    },
  } });
  const list = await fetch(`${url}/api/reports?q=Kunci`);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await list.json(), { reports: [{ id: 4, title: 'Kunci' }], authenticated: false });
  assert.equal((await fetch(`${url}/api/reports?location=Gedung+A`)).status, 403);
  const detail = await fetch(`${url}/detail.html?id=4`, { redirect: 'manual' });
  assert.equal(detail.headers.get('location'), '/masuk.html?next=%2Fdetail.html%3Fid%3D4');
  for (const path of ['/api/reports/4', '/api/reports/4/photos/1']) {
    const response = await fetch(url + path);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('pengiriman menolak foto yang bukan gambar, foto terlalu besar, dan jumlah berlebih', async (t) => {
  const url = `${await withServer(t)}/api/reports`;
  for (const [photos, expected] of [[[Buffer.from('bukan gambar')], 422], [[png.subarray(0, 45)], 422], [[Buffer.alloc(5 * 1024 * 1024 + 1)], 413], [[png, png], 422]]) {
    const response = await fetch(url, { method: 'POST', body: reportForm('hilang', photos) });
    assert.equal(response.status, expected);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('pengiriman menolak permintaan browser lintas situs dan tanggal tidak valid', async (t) => {
  const url = `${await withServer(t)}/api/reports`;
  const foreign = await fetch(url, { method: 'POST', body: reportForm('hilang'), headers: { Origin: 'https://example.org' } });
  assert.equal(foreign.status, 403);
  const form = reportForm('hilang');
  form.set('occurredAt', '2025-02-30');
  assert.equal((await fetch(url, { method: 'POST', body: form })).status, 422);
  assert.equal((await fetch(url, { method: 'POST', body: 'bukan multipart' })).status, 415);
  const invalidDropoff = reportForm('hilang');
  invalidDropoff.set('dropoff', 'pos-satpam');
  assert.equal((await fetch(url, { method: 'POST', body: invalidDropoff })).status, 422);
});

test('laporan menerima deskripsi 2.000 karakter dengan baris baru', async (t) => {
  let values;
  const connection = {
    async beginTransaction() {}, async commit() {}, release() {},
    async execute(sql, parameters) { values = parameters; return [{ insertId: 1 }]; },
  };
  const url = await withServer(t, { db: { async getConnection() { return connection; } } });
  const form = reportForm('hilang');
  const description = `${'a'.repeat(1000)}\n${'b'.repeat(999)}`;
  form.set('description', description);
  assert.equal((await fetch(`${url}/api/reports`, { method: 'POST', body: form })).status, 201);
  assert.equal(values[1], description);
});

test('unggahan dibersihkan jika commit dibatalkan karena deadlock, bukan jika hasil commit tidak diketahui', async (t) => {
  for (const known of [true, false]) {
    const uploadsDir = await mkdtemp(join(tmpdir(), 'lofo-commit-test-'));
    t.after(() => rm(uploadsDir, { recursive: true, force: true }));
    const commitError = known ? { code: 'ER_LOCK_DEADLOCK' } : { code: 'PROTOCOL_CONNECTION_LOST' };
    const connection = {
      async beginTransaction() {}, async execute() { return [{ insertId: 1 }]; },
      async commit() { throw Object.assign(new Error('Simulasi commit'), commitError); },
      async rollback() {}, release() {},
    };
    const url = await withServer(t, { uploadsDir, db: { async getConnection() { return connection; } } });
    assert.equal((await fetch(`${url}/api/reports`, { method: 'POST', body: reportForm('hilang', [png]) })).status, 500);
    assert.equal((await readdir(uploadsDir)).length, known ? 0 : 1);
  }
});

test('server menyajikan halaman dan aset tanpa membuka file internal', async (t) => {
  const url = await withServer(t);
  for (const path of ['/', '/cari.html', '/detail.html', '/klaim.html', '/lapor.html', '/lapor-hilang.html', '/lapor-temuan.html', '/laporan-saya.html', '/tentang.html', '/assets/css/style.css', '/assets/js/app.js', '/assets/js/auth.js', '/assets/js/cari.js', '/assets/js/beranda.js', '/assets/js/lapor.js', '/assets/js/detail.js', '/assets/js/klaim.js']) {
    assert.equal((await fetch(url + path)).status, 200, path);
  }
  for (const path of ['/backend/schema.sql', '/backend/lofo.db', '/.env']) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
});

test('form autentikasi memakai field yang dikenali API', async (t) => {
  const url = await withServer(t, { sessionReader: async () => null });
  const register = await (await fetch(`${url}/daftar.html`)).text();
  assert.match(register, /data-auth="register"/);
  assert.match(register, /name="name"/);
  assert.match(register, /name="terms"/);
  assert.doesNotMatch(register, /pw-meter/);
  assert.doesNotMatch(register, /data-pw/);
  const login = await (await fetch(`${url}/masuk.html`)).text();
  assert.match(login, /data-auth="login"/);
  assert.match(login, /name="remember"/);
});

test('halaman terkunci mengalihkan pengunjung tanpa login ke halaman masuk', async (t) => {
  const url = await withServer(t, { sessionReader: async () => null });
  for (const path of ['/lapor.html', '/lapor-hilang.html', '/lapor-temuan.html', '/klaim.html', '/laporan-saya.html', '/notifikasi.html', '/dashboard.html']) {
    const response = await fetch(url + path, { redirect: 'manual' });
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), `/masuk.html?next=${encodeURIComponent(path)}`, path);
  }
  const claim = await fetch(`${url}/klaim.html?id=9`, { redirect: 'manual' });
  assert.equal(claim.headers.get('location'), `/masuk.html?next=${encodeURIComponent('/klaim.html?id=9')}`);
});

test('dashboard hanya dapat dibuka admin', async (t) => {
  const userUrl = await withServer(t, { sessionReader: async () => ({ id: 1, name: 'User', email: 'user@lofo.id', role: 'user' }) });
  const denied = await fetch(`${userUrl}/dashboard.html`, { redirect: 'manual' });
  assert.equal(denied.status, 302);
  assert.equal(denied.headers.get('location'), '/index.html');

  const adminUrl = await withServer(t, { sessionReader: async () => ({ id: 2, name: 'Admin', email: 'admin@lofo.id', role: 'admin' }) });
  assert.equal((await fetch(`${adminUrl}/dashboard.html`)).status, 200);
});

test('halaman masuk dan daftar dialihkan bila sudah login', async (t) => {
  const userUrl = await withServer(t, { sessionReader: async () => ({ id: 1, name: 'User', email: 'user@lofo.id', role: 'user' }) });
  const userResponse = await fetch(`${userUrl}/masuk.html`, { redirect: 'manual' });
  assert.equal(userResponse.status, 302);
  assert.equal(userResponse.headers.get('location'), '/index.html');
  assert.equal((await fetch(`${userUrl}/daftar.html`, { redirect: 'manual' })).headers.get('location'), '/index.html');

  const adminUrl = await withServer(t, { sessionReader: async () => ({ id: 2, name: 'Admin', email: 'admin@lofo.id', role: 'admin' }) });
  assert.equal((await fetch(`${adminUrl}/masuk.html`, { redirect: 'manual' })).headers.get('location'), '/dashboard.html');

  const nextResponse = await fetch(`${userUrl}/masuk.html?next=${encodeURIComponent('/klaim.html?id=9')}`, { redirect: 'manual' });
  assert.equal(nextResponse.headers.get('location'), '/klaim.html?id=9');
  for (const next of ['https://example.org', '//example.org', '/\\example.org', '/masuk.html']) {
    const response = await fetch(`${userUrl}/masuk.html?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
    assert.equal(response.headers.get('location'), '/index.html', next);
  }
});

test('pengiriman laporan tanpa sesi ditolak 401', async (t) => {
  const url = await withServer(t, { sessionReader: async () => null });
  const response = await fetch(`${url}/api/reports`, { method: 'POST', body: reportForm('hilang') });
  assert.equal(response.status, 401);
  assert.equal(typeof (await response.json()).error, 'string');
});

test('halaman prototipe tidak menampilkan data akun dan laporan contoh', async (t) => {
  const url = await withServer(t, { sessionReader: async () => ({ id: 2, name: 'Admin', email: 'admin@lofo.id', role: 'admin' }) });
  for (const path of ['/detail.html', '/dashboard.html', '/klaim.html', '/notifikasi.html', '/masuk.html']) {
    const html = await (await fetch(url + path)).text();
    assert.doesNotMatch(html, /iPhone 13 Pro|Achmad Ghozali|achmad@lofo\.id|lofopassword/, path);
  }
});

test('API membaca database MySQL kosong dan menerapkan filter pada data tes terisolasi', {
  skip: process.env.LOFO_MYSQL_TEST !== '1',
}, async (t) => {
  const options = {
    host: process.env.TEST_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? '',
  };
  const admin = await mysql.createConnection({ ...options, multipleStatements: true });
  t.after(() => admin.end());
  const schema = `lofo_test_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  try {
    await admin.changeUser({ database: schema });
    await admin.query(await readFile(join(__dirname, '../backend/schema.sql'), 'utf8'));
    await admin.execute("INSERT INTO users (id, name, email, password_hash) VALUES (1, 'Tes', 'tes@lofo.id', 'scrypt$uji$uji')");
    const uploadsDir = await mkdtemp(join(tmpdir(), 'lofo-uploads-'));
    const pool = mysql.createPool({ ...options, database: schema });
    t.after(async () => {
      await pool.end();
      await rm(uploadsDir, { recursive: true, force: true });
    });
    const url = await withServer(t, { db: pool, uploadsDir });
    const get = async (query = '') => {
      const response = await fetch(`${url}/api/reports${query}`);
      assert.equal(response.status, 200);
      return (await response.json()).reports;
    };
    assert.deepEqual(await get(), []);

    const submit = async (type, photos, dropoff = '') => {
      const form = reportForm(type, photos);
      if (dropoff) form.set('dropoff', dropoff);
      const response = await fetch(`${url}/api/reports`, { method: 'POST', body: form });
      assert.equal(response.status, 201);
      const { report } = await response.json();
      assert.equal(report.status, 'pending');
      assert.ok(Number.isInteger(report.id));
      return report.id;
    };
    const foundId = await submit('temuan', [png, png, png], 'pos-satpam');
    await submit('hilang', [png]);
    await submit('hilang', []);
    const [[{ count }]] = await admin.query("SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'");
    assert.equal(count, 3);
    const [[found]] = await admin.execute('SELECT dropoff, user_id FROM reports WHERE id = ?', [foundId]);
    assert.equal(found.dropoff, 'pos-satpam');
    assert.equal(found.user_id, 1);
    const expiredToken = 'token-kedaluwarsa';
    await admin.execute("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, 1, DATE_SUB(NOW(), INTERVAL 1 HOUR))", [createHash('sha256').update(expiredToken).digest('hex')]);
    assert.equal(await readSession(pool, { headers: { cookie: `lofo_session=${expiredToken}` } }), null);
    const [photos] = await admin.execute('SELECT storage_key, byte_size FROM report_photos WHERE report_id = ?', [foundId]);
    assert.equal(photos.length, 3);
    const files = await readdir(uploadsDir);
    assert.equal(files.length, 4);
    for (const { storage_key: key, byte_size: size } of photos) {
      const photo = await readFile(join(uploadsDir, key));
      assert.equal(photo.length, size);
      assert.equal(photo.readUInt16BE(), 0xffd8);
      assert.equal((await fetch(`${url}/uploads/${key}`)).status, 404);
    }
    assert.deepEqual(await get('?q=Botol'), []);

    await admin.query("CREATE TRIGGER reject_test_photo BEFORE INSERT ON report_photos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Simulasi gagal menyimpan metadata'");
    const failed = await fetch(`${url}/api/reports`, { method: 'POST', body: reportForm('hilang', [png]) });
    assert.equal(failed.status, 500);
    assert.equal((await failed.json()).report, undefined);
    assert.deepEqual(await readdir(uploadsDir), files);
    const [[afterFailure]] = await admin.query('SELECT COUNT(*) AS count FROM reports');
    assert.equal(afterFailure.count, 3);
    await admin.query('DROP TRIGGER reject_test_photo');

    const insert = `INSERT INTO reports (title, description, type, category, location, occurred_at, status)
                    VALUES (?, ?, ?, ?, ?, ?, 'verified')`;
    await admin.execute(insert, ['Ponsel Android', 'Casing gelap', 'temuan', 'elektronik', 'Ruang Baca', '2026-10-06']);
    await admin.execute(insert, ['iPhone 13 Pro', 'Ditemukan di kantin', 'temuan', 'elektronik', 'Kantin Gedung A', '2026-10-10']);
    await admin.execute(insert, ['Dompet Coklat', 'Kulit asli', 'hilang', 'dompet', 'Perpustakaan', '2026-10-12']);
    const [phone] = await get('?q=IPHONE&type=temuan&category=elektronik&location=Kantin+Gedung+A');
    assert.equal(phone.title, 'iPhone 13 Pro');
    assert.equal(phone.occurredAt, '2026-10-10');
    assert.deepEqual(await get('?q=IPHONE&type=hilang'), []);
    assert.deepEqual((await get('?category=elektronik&sort=oldest')).map(({ title }) => title), ['Ponsel Android', 'iPhone 13 Pro']);
    assert.equal((await get())[0].title, 'Dompet Coklat');
    assert.deepEqual(await get('?q=%25'), []);
    const photoId = (await admin.execute('SELECT MIN(id) AS id FROM report_photos WHERE report_id = ?', [foundId]))[0][0].id;
    const photoUrl = `/api/reports/${foundId}/photos/${photoId}`;
    assert.equal((await fetch(url + photoUrl)).status, 404);
    await admin.execute("UPDATE reports SET status = 'verified' WHERE id = ?", [foundId]);
    const [card] = await get('?q=Botol&type=temuan');
    assert.equal(card.photoUrl, photoUrl);
    const { report } = await (await fetch(`${url}/api/reports/${foundId}`)).json();
    assert.equal(report.photos.length, 3);
    assert.equal(report.photos[0].url, photoUrl);
    const image = await fetch(url + photoUrl);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('cache-control'), 'no-store');
    assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal((await fetch(`${url}/api/reports/${foundId + 1}/photos/${photoId}`)).status, 404);
    for (const status of ['claimed', 'rejected']) {
      await admin.execute('UPDATE reports SET status = ? WHERE id = ?', [status, foundId]);
      assert.equal((await fetch(url + photoUrl)).status, 404);
    }
  } finally {
    await admin.query(`DROP DATABASE \`${schema}\``);
  }
});
