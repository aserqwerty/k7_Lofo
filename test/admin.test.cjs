const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const { createLoFoServer } = require('../backend/server.cjs');
const { createSession } = require('../backend/auth.cjs');

const admin = { id: 1, role: 'admin' };
async function serve(t, { user = admin, ...options } = {}) {
  const server = createLoFoServer({ sessionReader: async () => user, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
const reportsPath = '/api/admin/reports';
const post = (url, data, headers = {}) => fetch(`${url}${reportsPath}/4/decision`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
});

test('dashboard menggantikan placeholder tanpa mengubah proteksi halaman', async (t) => {
  const url = await serve(t);
  const response = await fetch(`${url}/dashboard.html`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Kelola Laporan/);
  assert.match(html, /src="assets\/js\/admin\.js"/);
  assert.doesNotMatch(html, /Dashboard belum aktif/);
  for (const asset of ['assets/css/admin.css', 'assets/js/admin.js']) {
    assert.equal((await fetch(`${url}/${asset}`)).status, 200);
  }
});

test('API dashboard, antrean, detail, foto dan keputusan hanya untuk Admin', async (t) => {
  for (const [user, status, destination] of [[null, 401, '/masuk.html?next=%2Fdashboard.html'], [{ role: 'user' }, 403, '/index.html']]) {
    const url = await serve(t, { user });
    const page = await fetch(`${url}/dashboard.html`, { redirect: 'manual' });
    assert.equal(page.headers.get('location'), destination);
    for (const path of ['/api/admin/dashboard', reportsPath, `${reportsPath}/4`, `${reportsPath}/4/photos/2`]) {
      const response = await fetch(`${url}${path}`);
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await post(url, { decision: 'approve' })).status, status);
  }
});

test('validasi keputusan dan filter dilakukan sebelum DB', async (t) => {
  const url = await serve(t);
  for (const data of [{ decision: 'reject' }, { decision: 'reject', reason: ' \n ' }, { decision: 'reject', reason: 'x'.repeat(501) }, { decision: 'lain' }]) {
    assert.equal((await post(url, data)).status, 422);
  }
  assert.equal((await post(url, { decision: 'approve' }, { Origin: 'https://example.org' })).status, 403);
  for (const query of ['status=lain', 'type=lain', 'page=0', 'q=' + 'a'.repeat(101)]) {
    assert.equal((await fetch(`${url}${reportsPath}?${query}`)).status, 400);
  }
});

test('keputusan hanya mengubah pending; alasan disimpan dan konflik tidak menimpa', async (t) => {
  let status = 'pending';
  let reason = null;
  const db = { async execute(sql, values) {
    if (/UPDATE reports/.test(sql)) {
      assert.match(sql, /WHERE id = \? AND status = 'pending'/);
      if (status !== 'pending') return [{ affectedRows: 0 }];
      const [newStatus, newReason, id] = values;
      assert.equal(id, 4);
      status = newStatus;
      reason = newReason;
      return [{ affectedRows: 1 }];
    }
    assert.match(sql, /SELECT id FROM reports/);
    return [[{ id: 4 }]];
  } };
  const url = await serve(t, { db });
  const response = await post(url, { decision: 'reject', reason: '  Lokasi belum jelas.  ' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { report: { id: 4, status: 'rejected', rejectionReason: 'Lokasi belum jelas.' } });
  assert.equal((await post(url, { decision: 'approve' })).status, 409);
  assert.equal(reason, 'Lokasi belum jelas.');
});

test('foto hanya bisa dibaca melalui pasangan ID laporan/foto; nama penyimpanan tidak keluar', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lofo-admin-photo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storageKey = '11111111-1111-4111-8111-111111111111.jpg';
  await writeFile(join(dir, storageKey), Buffer.from([255, 216, 255, 217]));
  const db = { async execute(sql, values) {
    if (/SELECT storage_key/.test(sql)) {
      assert.match(sql, /WHERE report_id = \? AND id = \?/);
      const [report, photo] = values;
      return [report === 4 && photo === 2 ? [{ storage_key: storageKey }] : []];
    }
    if (/FROM report_photos/.test(sql)) return [[{ id: 2 }]];
    return [[{ id: 4, dropoff: 'pos-satpam' }]];
  } };
  const url = await serve(t, { db, uploadsDir: dir });
  const detail = await (await fetch(`${url}${reportsPath}/4`)).json();
  assert.equal(detail.report.dropoff, 'pos-satpam');
  assert.deepEqual(detail.report.photos, [{ id: 2, url: `${reportsPath}/4/photos/2` }]);
  assert.doesNotMatch(JSON.stringify(detail), /storage_key|\.jpg/);
  const response = await fetch(`${url}${detail.report.photos[0].url}`);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(`${url}${reportsPath}/5/photos/2`)).status, 404);
  assert.equal((await fetch(`${url}/uploads/${storageKey}`)).status, 404);
});

test('MariaDB: sesi asli, migrasi lama, keputusan tunggal, dan visibilitas publik', {
  skip: process.env.LOFO_MYSQL_TEST !== '1',
}, async (t) => {
  const options = {
    host: process.env.TEST_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? '',
  };
  const conn = await mysql.createConnection({ ...options, multipleStatements: true });
  const schema = `lofo_admin_test_${randomUUID().replaceAll('-', '')}`;
  const schemaSql = (await readFile(join(__dirname, '../backend/schema.sql'), 'utf8')).replace(/\r\n/g, '\n');
  await conn.query(`CREATE DATABASE \`${schema}\``);
  const db = mysql.createPool({ ...options, database: schema });
  t.after(async () => {
    await db.end();
    await conn.query(`DROP DATABASE \`${schema}\``);
    await conn.end();
  });
  await conn.changeUser({ database: schema });
  const oldSchema = schemaSql
    .replace("status ENUM('pending', 'verified', 'rejected', 'claimed')", "status ENUM('pending', 'verified')")
    .replace(/  (?:rejection_reason|INDEX idx_reports_status_date)[^\n]+\n/g, '')
    .replace(/,\n  status ENUM\('active', 'suspended'\)[^\n]+\n/, ',\n')
    .replace(/,\n  INDEX idx_users_status \(status\)/, '')
    .replace(/CREATE TABLE IF NOT EXISTS claims \([\s\S]*?\) ENGINE=InnoDB[^\n]*\n/, '');
  await conn.query(oldSchema);
  await conn.query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin Tes', 'admin@example.test', 'test', 'admin'), ('Pelapor Tes', 'user@example.test', 'test', 'user'), ('Pengklaim Tes', 'claimant@example.test', 'test', 'user')");
  await conn.query(`INSERT INTO reports (title, description, type, category, location, occurred_at, dropoff, user_id) VALUES
    ('Dompet cokelat', 'Kulit', 'temuan', 'dompet', 'Perpustakaan', CURRENT_DATE, 'pos-satpam', 2),
    ('Kunci motor', 'Gantungan hitam', 'hilang', 'kunci', 'Parkiran', CURRENT_DATE, NULL, 2)`);
  await conn.query(await readFile(join(__dirname, '../backend/migrations/003-admin-verification.sql'), 'utf8'));
  await conn.query(await readFile(join(__dirname, '../backend/migrations/004-claims-users-status.sql'), 'utf8'));

  const url = await serve(t, { db, sessionReader: undefined });
  const adminCookie = `lofo_session=${(await createSession(db, 1)).token}`;
  const userCookie = `lofo_session=${(await createSession(db, 2)).token}`;
  const claimantCookie = `lofo_session=${(await createSession(db, 3)).token}`;
  const get = (path, cookie = adminCookie) => fetch(url + path, { headers: { Cookie: cookie } });
  const decide = (id, decision, reason) => fetch(`${url}${reportsPath}/${id}/decision`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, reason }),
  });
  const decideClaim = (id, decision, reason) => fetch(`${url}/api/admin/claims/${id}/decision`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, reason }),
  });
  const submitClaim = (cookie, id, proof) => {
    const form = new FormData();
    form.set('reportId', String(id));
    form.set('proof', proof);
    return fetch(`${url}/api/claims`, { method: 'POST', headers: { Cookie: cookie }, body: form });
  };
  assert.equal((await get('/api/admin/dashboard', userCookie)).status, 403);
  const overview = await (await get('/api/admin/dashboard')).json();
  assert.equal(overview.stats.pendingReports, 2);
  assert.equal(overview.stats.pendingClaims, 0);
  assert.equal(overview.stats.activeUsers, 3);
  assert.equal(overview.trend.length, 7);
  assert.equal(overview.trend.at(-1).count, 2);
  assert.equal(overview.recentReports[0].reporterName, 'Pelapor Tes');
  const filtered = await (await get(`${reportsPath}?type=temuan&q=%231`)).json();
  assert.deepEqual(filtered.reports.map(r => r.id), [1]);
  assert.deepEqual((await (await get('/api/reports')).json()).reports, []);
  const competing = await Promise.all([decide(1, 'approve'), decide(1, 'approve')]);
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409]);
  assert.equal((await decide(2, 'reject', 'Lokasi belum jelas')).status, 200);
  assert.equal((await decide(123, 'approve')).status, 404);
  const { report } = await (await get(`${reportsPath}/2`)).json();
  assert.equal(report.rejectionReason, 'Lokasi belum jelas');
  assert.equal(report.status, 'rejected');
  assert.deepEqual((await (await get('/api/reports')).json()).reports.map(r => r.id), [1]);

  const created = await submitClaim(claimantCookie, 1, 'Ada goresan kecil di sudut kiri dan kartu perpustakaan di dalamnya.');
  assert.equal(created.status, 201);
  const { claim } = await created.json();
  assert.equal(claim.status, 'pending');
  assert.equal((await submitClaim(claimantCookie, 1, 'Klaim kedua dengan bukti yang berbeda.')).status, 409);
  assert.equal((await (await get('/api/admin/dashboard')).json()).stats.pendingClaims, 1);
  const claimList = await (await get('/api/admin/claims?status=pending')).json();
  assert.deepEqual(claimList.claims.map(c => c.id), [claim.id]);
  const approved = await decideClaim(claim.id, 'approve');
  assert.equal(approved.status, 200);
  assert.deepEqual(await approved.json(), { claim: { id: claim.id, status: 'approved' }, report: { id: 1, status: 'claimed' } });
  assert.deepEqual((await (await get('/api/reports')).json()).reports, []);
  assert.equal((await (await get(`${reportsPath}/1`)).json()).report.status, 'claimed');
  assert.equal((await decideClaim(claim.id, 'approve')).status, 409);

  const suspended = await fetch(`${url}/api/admin/users/3/status`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'suspended' }),
  });
  assert.equal(suspended.status, 200);
  assert.equal((await get('/api/me', claimantCookie)).status, 401);
  assert.equal((await fetch(`${url}/api/admin/users/1/status`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'suspended' }),
  })).status, 409);
  assert.equal((await fetch(`${url}/api/admin/users/3/status`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'active' }),
  })).status, 200);
  assert.equal((await (await get('/api/admin/dashboard')).json()).recentReports.length, 0);
});
