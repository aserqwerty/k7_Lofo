const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const { createLoFoServer } = require('../backend/server.cjs');
const { createSession } = require('../backend/auth.cjs');

const user = { id: 7, name: 'Pengguna Tes', role: 'user' };
async function serve(t, { sessionUser = user, ...options } = {}) {
  const server = createLoFoServer({ sessionReader: async () => sessionUser, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
const postDonation = (url, data, headers = {}) => fetch(`${url}/api/donations`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
});

function makeDb() {
  const state = { stored: null, inserts: 0 };
  const db = { async execute(sql, values = []) {
    if (/INSERT IGNORE INTO donations/.test(sql)) {
      state.inserts++;
      if (!state.stored) state.stored = { id: 3, amount: values[3] };
      return [{ affectedRows: state.inserts === 1 ? 1 : 0 }];
    }
    if (/SELECT id, amount FROM donations/.test(sql)) {
      return [state.stored ? [{ id: state.stored.id, amount: state.stored.amount }] : []];
    }
    if (/FROM reports WHERE/.test(sql)) return [values[0] === 24 && values[1] === 7 ? [{ id: 24 }] : []];
    if (/FROM claims WHERE/.test(sql)) return [values[0] === 9 && values[1] === 7 ? [{ id: 9 }] : []];
    throw new Error(`Query tak terduga: ${sql}`);
  } };
  return { db, state };
}

test('panel donasi terpasang di halaman sukses lapor dan klaim', async (t) => {
  const url = await serve(t);
  for (const [page, marker] of [['lapor-hilang.html', 'donasi-lapor'], ['lapor-temuan.html', 'donasi-lapor'], ['klaim.html', 'donasi-klaim']]) {
    const html = await (await fetch(`${url}/${page}`)).text();
    assert.match(html, new RegExp(`id="${marker}"`), page);
    assert.match(html, /assets\/js\/donasi\.js/, page);
  }
  const script = await (await fetch(`${url}/assets/js/donasi.js`)).text();
  assert.match(script, /\/api\/donations/);
  assert.match(script, /Terima kasih/);
  const image = await fetch(`${url}/assets/img/qris-statis.png`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
});

test('donasi: sesi, asal browser, metode, dan validasi ditolak sebelum DB', async (t) => {
  const anonymous = await serve(t, { sessionUser: null, db: makeDb().db });
  assert.equal((await postDonation(anonymous, { contextType: 'report', contextId: 24 })).status, 401);

  const url = await serve(t, { db: makeDb().db });
  assert.equal((await postDonation(url, { contextType: 'report', contextId: 24 }, { Origin: 'https://example.org' })).status, 403);
  assert.equal((await fetch(`${url}/api/donations`)).status, 405);
  for (const data of [
    { contextType: 'lain', contextId: 24 },
    { contextType: 'report', contextId: 0 },
    { contextType: 'report', contextId: 24, amount: 999 },
    { contextType: 'report', contextId: 24, amount: 10000001 },
    { contextType: 'report', contextId: 24, amount: 5000.5 },
  ]) {
    assert.equal((await postDonation(url, data)).status, 422, JSON.stringify(data));
  }
});

test('donasi tercatat sekali per konteks milik pengguna', async (t) => {
  const { db, state } = makeDb();
  const url = await serve(t, { db });
  assert.equal((await postDonation(url, { contextType: 'report', contextId: 99 })).status, 404);
  const first = await postDonation(url, { contextType: 'report', contextId: 24, amount: 10000 });
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), { donation: { id: 3, contextType: 'report', contextId: 24, amount: 10000 } });
  const second = await postDonation(url, { contextType: 'report', contextId: 24, amount: 5000 });
  assert.equal(second.status, 201);
  assert.equal((await second.json()).donation.id, 3);
  assert.equal(state.inserts, 2);
});

test('donasi untuk konteks klaim tanpa nominal', async (t) => {
  const url = await serve(t, { db: makeDb().db });
  const response = await postDonation(url, { contextType: 'claim', contextId: 9 });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { donation: { id: 3, contextType: 'claim', contextId: 9, amount: null } });
});

test('MariaDB: donasi tersimpan satu kali per pengguna dan konteks', {
  skip: process.env.LOFO_MYSQL_TEST !== '1',
}, async (t) => {
  const options = {
    host: process.env.TEST_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? '',
  };
  const conn = await mysql.createConnection({ ...options, multipleStatements: true });
  const schema = `lofo_donation_test_${randomUUID().replaceAll('-', '')}`;
  const db = mysql.createPool({ ...options, database: schema });
  t.after(async () => {
    await db.end();
    await conn.query(`DROP DATABASE \`${schema}\``);
    await conn.end();
  });
  await conn.query(`CREATE DATABASE \`${schema}\``);
  await conn.changeUser({ database: schema });
  await conn.query(await readFile(join(__dirname, '../backend/schema.sql'), 'utf8'));
  await conn.query("INSERT INTO users (name, email, password_hash) VALUES ('Pengguna Tes', 'donasi@example.test', 'test')");
  await conn.query(`INSERT INTO reports (title, description, type, category, location, occurred_at, user_id)
    VALUES ('Dompet cokelat', 'Kulit', 'temuan', 'dompet', 'Perpustakaan', CURRENT_DATE, 1)`);
  await conn.query(`INSERT INTO claims (report_id, claimant_id, proof)
    VALUES (1, 1, 'Ciri dan isi dompet sesuai deskripsi pemilik')`);

  const url = await serve(t, { db, sessionUser: undefined, sessionReader: undefined });
  const cookie = `lofo_session=${(await createSession(db, 1)).token}`;
  const post = (data) => fetch(`${url}/api/donations`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const first = await post({ contextType: 'claim', contextId: 1, amount: 25000 });
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  const second = await post({ contextType: 'claim', contextId: 1, amount: 5000 });
  assert.equal(second.status, 201);
  assert.equal((await second.json()).donation.id, firstBody.donation.id);
  const [[row]] = await db.execute('SELECT amount FROM donations WHERE user_id = 1 AND context_type = ? AND context_id = 1', ['claim']);
  assert.equal(row.amount, 25000);
});
