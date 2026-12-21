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
const { purgeExpiredIdentity } = require('../backend/claims.cjs');

const admin = { id: 1, name: 'Admin Tes', role: 'admin' };
async function serve(t, { user = admin, ...options } = {}) {
  const server = createLoFoServer({ sessionReader: async () => user, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
const reportsPath = '/api/admin/reports';
const myActivity = '/api/me/activity';
const testIdentity = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4v5Th/1IGEP6/lAEAMfoGke+6TYoAAAAASUVORK5CYII=', 'base64');
const post = (url, data, headers = {}) => fetch(`${url}${reportsPath}/4/decision`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
});

test('dashboard menggantikan placeholder tanpa mengubah proteksi halaman', async (t) => {
  const url = await serve(t);
  const response = await fetch(`${url}/dashboard.html`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Kelola Laporan/);
  assert.match(html, /href="#kategori"/);
  assert.match(html, /href="#activity-log"/);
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
    for (const path of ['/api/admin/dashboard', '/api/admin/categories', '/api/admin/activity-log', reportsPath, `${reportsPath}/4`, `${reportsPath}/4/photos/2`]) {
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
  for (const query of ['status=lain', 'type=lain', 'page=0', 'q=' + 'a'.repeat(101), 'category=' + 'a'.repeat(51)]) {
    assert.equal((await fetch(`${url}${reportsPath}?${query}`)).status, 400);
  }
  for (const query of ['action=lain', 'page=0', 'page=100001']) {
    assert.equal((await fetch(`${url}/api/admin/activity-log?${query}`)).status, 400);
  }
});

test('keputusan hanya mengubah pending; alasan disimpan dan konflik tidak menimpa', async (t) => {
  let status = 'pending';
  let reason = null;
  const log = [];
  let commits = 0;
  let rollbacks = 0;
  const conn = { async beginTransaction() {}, async commit() { commits++; }, async rollback() { rollbacks++; }, release() {}, async execute(sql, values) {
    if (/UPDATE reports/.test(sql)) {
      assert.match(sql, /WHERE id = \? AND status = 'pending'/);
      if (status !== 'pending') return [{ affectedRows: 0 }];
      const [newStatus, newReason, id] = values;
      assert.equal(id, 4);
      status = newStatus;
      reason = newReason;
      return [{ affectedRows: 1 }];
    }
    if (/INSERT INTO admin_activity_log/.test(sql)) {
      log.push(values);
      return [{ affectedRows: 1 }];
    }
    assert.match(sql, /SELECT id FROM reports/);
    return [[{ id: 4 }]];
  } };
  const db = { async getConnection() { return conn; } };
  const url = await serve(t, { db });
  const response = await post(url, { decision: 'reject', reason: '  Lokasi belum jelas.  ' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { report: { id: 4, status: 'rejected', rejectionReason: 'Lokasi belum jelas.' } });
  assert.equal((await post(url, { decision: 'approve' })).status, 409);
  assert.equal(reason, 'Lokasi belum jelas.');
  assert.deepEqual(log, [[1, 'Admin Tes', 'reject', 4]]);
  assert.equal(commits, 1);
  assert.equal(rollbacks, 1);
});

test('keputusan dibatalkan jika penulisan activity log gagal', async (t) => {
  const calls = [];
  const conn = {
    async beginTransaction() { calls.push('begin'); },
    async execute(sql) {
      if (/UPDATE reports/.test(sql)) return [{ affectedRows: 1 }];
      assert.match(sql, /INSERT INTO admin_activity_log/);
      throw new Error('DB log gagal');
    },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    release() { calls.push('release'); },
  };
  const url = await serve(t, { db: { async getConnection() { return conn; } } });
  assert.equal((await post(url, { decision: 'approve' })).status, 500);
  assert.deepEqual(calls, ['begin', 'rollback', 'release']);
});

test('kategori memuat semua status dan kategori bawaan tanpa laporan', async (t) => {
  const db = { async execute(sql) {
    assert.match(sql, /GROUP BY category, status/);
    return [[{ category: 'dompet', status: 'pending', count: 2 }, { category: 'dompet', status: 'verified', count: 1 }, { category: 'dompet', status: 'claimed', count: 1 }]];
  } };
  const url = await serve(t, { db });
  const response = await fetch(`${url}/api/admin/categories`);
  assert.equal(response.status, 200);
  const { categories } = await response.json();
  assert.deepEqual(categories.find(row => row.category === 'dompet'), { category: 'dompet', total: 4, pending: 2, verified: 1, rejected: 0, claimed: 1 });
  assert.deepEqual(categories.find(row => row.category === 'kunci'), { category: 'kunci', total: 0, pending: 0, verified: 0, rejected: 0, claimed: 0 });
});

test('activity log memfilter keputusan dan membatasi halaman', async (t) => {
  const db = { async execute(sql, params) {
    assert.match(sql, /WHERE action = \? ORDER BY id DESC LIMIT \? OFFSET \?/);
    assert.deepEqual(params, ['reject', 26, 25]);
    return [Array.from({ length: 26 }, (_, i) => ({ id: 100 - i, action: 'reject' }))];
  } };
  const url = await serve(t, { db });
  const response = await fetch(`${url}/api/admin/activity-log?action=reject&page=2`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.page, 2);
  assert.equal(data.entries.length, 25);
  assert.equal(data.hasNext, true);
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

test('riwayat privat menolak permintaan tanpa sesi dan filter tidak valid', async (t) => {
  const guest = await serve(t, { user: null });
  const member = await serve(t, { user: { id: 2, role: 'user' } });
  const unauthorized = await fetch(guest + myActivity);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
  for (const query of ['view=all', 'page=0', 'page=1.5', 'page=100001']) {
    assert.equal((await fetch(`${member}${myActivity}?${query}`)).status, 400);
  }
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
    .replace(/  (?:rejection_reason|INDEX idx_reports_status_date|lost_report_id|whatsapp)[^\n]+\n/g, '')
    .replace(/,\n  CONSTRAINT fk_reports_lost[^\n]+/, '')
    .replace(/,\n  status ENUM\('active', 'suspended'\)[^\n]+\n/, ',\n')
    .replace(/,\n  INDEX idx_users_status \(status\)/, '')
    .split('CREATE TABLE IF NOT EXISTS admin_activity_log')[0];
  await conn.query(oldSchema);
  await conn.query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin Tes', 'admin@example.test', 'test', 'admin'), ('Pelapor Tes', 'user@example.test', 'test', 'user'), ('Pengklaim Tes', 'claimant@example.test', 'test', 'user')");
  await conn.query(`INSERT INTO reports (title, description, type, category, location, occurred_at, dropoff, user_id) VALUES
    ('Dompet cokelat', 'Kulit', 'temuan', 'dompet', 'Perpustakaan', CURRENT_DATE, 'pos-satpam', 2),
    ('Kunci motor', 'Gantungan hitam', 'hilang', 'kunci', 'Parkiran', CURRENT_DATE, NULL, 2)`);
  await conn.query(await readFile(join(__dirname, '../backend/migrations/003-admin-verification.sql'), 'utf8'));
  await conn.query(await readFile(join(__dirname, '../backend/migrations/004-admin-activity-log.sql'), 'utf8'));
  await conn.query(await readFile(join(__dirname, '../backend/migrations/004-claims-users-status.sql'), 'utf8'));
  await conn.query(await readFile(join(__dirname, '../backend/migrations/005-claim-identity.sql'), 'utf8'));
  await conn.query(await readFile(join(__dirname, '../backend/migrations/006-report-handoff.sql'), 'utf8'));

  const url = await serve(t, { db, sessionReader: undefined });
  const adminCookie = `lofo_session=${(await createSession(db, 1)).token}`;
  const userCookie = `lofo_session=${(await createSession(db, 2)).token}`;
  const claimantCookie = `lofo_session=${(await createSession(db, 3)).token}`;
  const get = (path, cookie = adminCookie) => fetch(url + path, { headers: { Cookie: cookie } });
  const activity = async (view, cookie, page = 1) => {
    const response = await get(`${myActivity}?view=${view}&page=${page}&userId=2`, cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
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
    form.set('identity', new Blob([testIdentity], { type: 'image/png' }), 'kartu-tes.png');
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
  const filtered = await (await get(`${reportsPath}?type=temuan&q=%231&category=dompet`)).json();
  assert.deepEqual(filtered.reports.map(r => r.id), [1]);
  assert.deepEqual((await (await get(`${reportsPath}?category=dokumen`)).json()).reports, []);
  assert.deepEqual((await (await get('/api/admin/activity-log')).json()).entries, []);
  assert.deepEqual((await (await get('/api/reports')).json()).reports, []);
  assert.deepEqual((await activity('reports', userCookie)).items.map(({ id, status }) => [id, status]), [[2, 'pending'], [1, 'pending']]);
  assert.deepEqual((await activity('updates', userCookie)).items, []);
  const competing = await Promise.all([decide(1, 'approve'), decide(1, 'approve')]);
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409]);
  assert.equal((await decide(2, 'reject', 'Lokasi belum jelas')).status, 200);
  assert.equal((await decide(123, 'approve')).status, 404);
  const { report } = await (await get(`${reportsPath}/2`)).json();
  assert.equal(report.rejectionReason, 'Lokasi belum jelas');
  assert.equal(report.status, 'rejected');
  assert.deepEqual((await (await get('/api/reports')).json()).reports.map(r => r.id), [1]);
  const ownReports = await activity('reports', userCookie);
  assert.deepEqual(ownReports.items.map(({ id, status, rejectionReason }) => [id, status, rejectionReason]), [
    [2, 'rejected', 'Lokasi belum jelas'], [1, 'verified', null],
  ]);
  assert.equal(ownReports.items[1].dropoff, 'pos-satpam');
  assert.deepEqual(await activity('reports', claimantCookie), { items: [], page: 1, hasNext: false });

  const created = await submitClaim(claimantCookie, 1, 'Ada goresan kecil di sudut kiri dan kartu perpustakaan di dalamnya.');
  assert.equal(created.status, 201);
  const { claim } = await created.json();
  assert.equal(claim.status, 'pending');
  assert.deepEqual((await activity('claims', claimantCookie)).items, [{
    id: claim.id, reportId: 1, title: 'Dompet cokelat', status: 'pending', rejectionReason: null,
  }]);
  assert.deepEqual((await activity('claims', userCookie)).items, []);
  const [{ insertId: otherId }] = await conn.execute("INSERT INTO users (name, email, password_hash) VALUES ('Pengklaim Lain', 'other@example.test', 'test')");
  const otherCookie = `lofo_session=${(await createSession(db, otherId)).token}`;
  const rival = await submitClaim(otherCookie, 1, 'Kartu perpustakaan berada di saku kanan bagian dalam.');
  assert.equal(rival.status, 201);
  assert.equal((await submitClaim(claimantCookie, 1, 'Klaim kedua dengan bukti yang berbeda.')).status, 409);
  assert.equal((await (await get('/api/admin/dashboard')).json()).stats.pendingClaims, 2);
  const claimList = await (await get('/api/admin/claims?status=pending')).json();
  assert.equal(claimList.claims.length, 2);
  assert.ok(claimList.claims.some(c => c.id === claim.id));
  const claimPath = `/api/admin/claims/${claim.id}`;
  const { claim: claimDetail } = await (await get(claimPath)).json();
  assert.equal(claimDetail.identityUrl, `${claimPath}/identity`);
  assert.doesNotMatch(JSON.stringify(claimDetail), /identity_photo|kartu-tes/);
  const identity = await get(claimDetail.identityUrl);
  assert.equal(identity.status, 200);
  assert.equal(identity.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await identity.arrayBuffer()).readUInt16BE(), 0xffd8);
  assert.equal((await get(claimDetail.identityUrl, claimantCookie)).status, 403);
  const rivalId = (await rival.json()).claim.id;
  await conn.execute('UPDATE claims SET identity_expires_at = UTC_TIMESTAMP() WHERE id = ?', [rivalId]);
  assert.equal((await get(`/api/admin/claims/${rivalId}/identity`)).status, 404);
  assert.equal((await decideClaim(rivalId, 'approve')).status, 422);
  await purgeExpiredIdentity(db);
  const [[{ ids }]] = await conn.query('SELECT GROUP_CONCAT(id) AS ids FROM claims WHERE identity_photo IS NOT NULL');
  assert.equal(ids, String(claim.id));
  const approved = await decideClaim(claim.id, 'approve');
  assert.equal(approved.status, 200);
  assert.deepEqual(await approved.json(), { claim: { id: claim.id, status: 'approved' }, report: { id: 1, status: 'claimed' } });
  assert.deepEqual((await (await get('/api/reports')).json()).reports, []);
  assert.equal((await (await get(`${reportsPath}/1`)).json()).report.status, 'claimed');
  assert.equal((await decideClaim(claim.id, 'approve')).status, 409);
  assert.equal((await get(claimDetail.identityUrl)).status, 404);
  const [[retained]] = await conn.query('SELECT COUNT(*) AS count FROM claims WHERE identity_photo IS NOT NULL');
  assert.equal(retained.count, 0);
  const winnerUpdates = (await activity('updates', claimantCookie)).items;
  assert.deepEqual(winnerUpdates.map(({ kind, id, status }) => [kind, id, status]), [['claim', claim.id, 'approved']]);
  const otherUpdates = (await activity('updates', otherCookie)).items;
  assert.equal(otherUpdates.length, 1);
  assert.equal(otherUpdates[0].status, 'rejected');
  assert.ok(otherUpdates[0].rejectionReason);
  const ownerUpdates = (await activity('updates', userCookie)).items;
  assert.deepEqual(ownerUpdates.map(({ kind, id, status }) => [kind, id, status]).sort(), [
    ['report', 1, 'claimed'], ['report', 1, 'verified'], ['report', 2, 'rejected'],
  ]);
  assert.doesNotMatch(JSON.stringify([...winnerUpdates, ...otherUpdates, ...ownerUpdates]), /@example|goresan kecil|proof|storage_key/);
  assert.deepEqual(await activity('updates', claimantCookie, 2), { items: [], page: 2, hasNext: false });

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
  const { entries } = await (await get('/api/admin/activity-log')).json();
  assert.deepEqual(entries.map(({ adminName, action, reportId, reportTitle }) => [adminName, action, reportId, reportTitle]), [
    ['Admin Tes', 'reject', 2, 'Kunci motor'], ['Admin Tes', 'approve', 1, 'Dompet cokelat'],
  ]);
  assert.match(entries[0].createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  const { categories } = await (await get('/api/admin/categories')).json();
  assert.equal(categories.find(row => row.category === 'dompet').verified, 0);
  assert.equal(categories.find(row => row.category === 'dompet').claimed, 1);
  assert.equal(categories.find(row => row.category === 'kunci').rejected, 1);

  await t.test('temuan tertaut memberi tahu pemilik, membatasi WhatsApp, dan mencatat penerimaan', async () => {
    const ownerCookie = `lofo_session=${(await createSession(db, 3)).token}`;
    const [{ insertId: lostId }] = await conn.execute(`INSERT INTO reports
      (title, description, type, category, location, occurred_at, status, user_id)
      VALUES ('Tas hilang', 'Biru', 'hilang', 'dompet', 'Kantin', CURRENT_DATE, 'verified', 3)`);
    const detailPath = `/api/reports/${lostId}`;
    assert.equal((await (await get(detailPath, userCookie)).json()).report.canReportFound, true);
    assert.equal((await (await get(detailPath, ownerCookie)).json()).report.canReportFound, false);

    const submitFound = (lostReportId, consent = 'yes', cookie = userCookie) => {
      const body = new FormData();
      for (const [key, value] of Object.entries({ type: 'temuan', title: 'Tas ditemukan', description: 'Biru',
        category: 'dompet', location: 'Kantin', occurredAt: '2026-12-16', lostReportId, whatsapp: '081234567890', whatsappConsent: consent })) body.set(key, String(value));
      return fetch(`${url}/api/reports`, { method: 'POST', headers: { Cookie: cookie }, body });
    };
    assert.equal((await submitFound(2)).status, 422);
    assert.equal((await submitFound(lostId, 'yes', ownerCookie)).status, 422);
    assert.equal((await submitFound(lostId, '')).status, 422);
    const found = await submitFound(lostId);
    assert.equal(found.status, 201);
    const { report: { id: foundId } } = await found.json();
    const matches = async cookie => (await activity('updates', cookie)).items.filter(item => item.kind === 'match');
    assert.deepEqual(await matches(ownerCookie), []);
    assert.equal((await decide(foundId, 'approve')).status, 200);
    assert.deepEqual((await matches(ownerCookie)).map(item => item.id), [foundId]);
    assert.deepEqual(await matches(otherCookie), []);
    assert.doesNotMatch(await (await get(`/api/reports/${foundId}`, otherCookie)).text(), /6281234567890|whatsapp/i);

    const application = await submitClaim(ownerCookie, foundId, 'Tas biru dengan ritsleting kecil di dalam.');
    assert.equal(application.status, 201);
    const { claim: { id: handoffId } } = await application.json();
    const confirm = (cookie, origin) => fetch(`${url}/api/me/claims/${handoffId}/received`, {
      method: 'POST', headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) },
    });
    const history = async () => (await activity('claims', ownerCookie)).items.find(item => item.id === handoffId);
    assert.equal((await confirm(ownerCookie)).status, 409);
    assert.equal((await history()).whatsapp, undefined);
    assert.equal((await decideClaim(handoffId, 'approve')).status, 200);
    assert.equal((await history()).whatsapp, '6281234567890');
    assert.equal((await history()).receivedAt, null);
    assert.equal((await (await get(detailPath, ownerCookie)).json()).report.status, 'verified');
    assert.equal((await confirm(otherCookie)).status, 404);
    assert.equal((await confirm(ownerCookie, 'https://example.test')).status, 403);
    assert.equal((await confirm(ownerCookie)).status, 200);
    const receipt = await history();
    assert.ok(receipt.receivedAt);
    assert.equal(receipt.whatsapp, undefined);
    assert.equal((await confirm(ownerCookie)).status, 200);
    assert.equal((await history()).receivedAt, receipt.receivedAt);
    assert.equal((await (await get(detailPath, ownerCookie)).json()).report.status, 'claimed');
  });
});
