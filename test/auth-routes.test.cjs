const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createLoFoServer } = require('../backend/server.cjs');
const { hashPassword } = require('../backend/auth.cjs');

function fakeDb(handlers) {
  return {
    async execute(sql, values) {
      for (const [pattern, handler] of handlers) {
        if (pattern.test(sql)) return handler(values);
      }
      throw new Error(`Query tak terduga: ${sql}`);
    },
  };
}

async function withServer(t, dependencies = {}) {
  const server = createLoFoServer(dependencies);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function post(url, path, body, headers = {}) {
  return fetch(url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const registration = { name: 'Fadila', email: 'Fadila@Example.com', password: 'rahasia123', terms: true };

test('registrasi berhasil mengembalikan 201 dan cookie sesi', async (t) => {
  const db = fakeDb([
    [/INSERT INTO users/, () => [{ insertId: 42 }]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, { db });
  const response = await post(url, '/api/register', registration);
  assert.equal(response.status, 201);
  assert.deepEqual((await response.json()).user, {
    id: 42, name: 'Fadila', email: 'fadila@example.com', role: 'user',
  });
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /lofo_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
});

test('registrasi email duplikat mengembalikan 409', async (t) => {
  const db = fakeDb([
    [/INSERT INTO users/, () => { throw Object.assign(new Error('duplikat'), { code: 'ER_DUP_ENTRY' }); }],
  ]);
  const url = await withServer(t, { db });
  const response = await post(url, '/api/register', registration);
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /sudah terdaftar/i);
});

test('registrasi menolak data tidak valid dengan 422', async (t) => {
  const url = await withServer(t, { db: fakeDb([]) });
  const response = await post(url, '/api/register', { ...registration, password: 'pendek', terms: false });
  assert.equal(response.status, 422);
});

test('login berhasil mengembalikan user dan cookie', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, { db });
  const response = await post(url, '/api/login', { email: 'FADILA@example.com', password: 'rahasia123', remember: true });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.role, 'user');
  assert.match(response.headers.get('set-cookie'), /Max-Age=2592000/);
});

test('login salah mengembalikan 401 dengan pesan generik', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]]],
  ]);
  const url = await withServer(t, { db });
  const response = await post(url, '/api/login', { email: 'fadila@example.com', password: 'salah' });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Email atau kata sandi salah.');
});

test('login sukses ke akun lain tidak mereset batas percobaan korban', async (t) => {
  const victimHash = await hashPassword('victimpass');
  const ownHash = await hashPassword('ownpass');
  const db = fakeDb([
    [/FROM users WHERE email/, ([email]) => [[{
      id: email === 'victim@lofo.id' ? 1 : 2,
      name: 'Pengguna',
      email,
      role: 'user',
      password_hash: email === 'victim@lofo.id' ? victimHash : ownHash,
    }]]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, { db });
  for (let attempt = 0; attempt < 9; attempt++) {
    assert.equal((await post(url, '/api/login', { email: 'victim@lofo.id', password: 'salah' })).status, 401);
  }
  assert.equal((await post(url, '/api/login', { email: 'penyerang@lofo.id', password: 'ownpass' })).status, 200);
  assert.equal((await post(url, '/api/login', { email: 'victim@lofo.id', password: 'salah' })).status, 401);
  assert.equal((await post(url, '/api/login', { email: 'victim@lofo.id', password: 'salah' })).status, 429);
});

test('pendaftaran dibatasi per alamat jaringan', async (t) => {
  const db = fakeDb([
    [/INSERT INTO users/, () => [{ insertId: 1 }]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, { db });
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await post(url, '/api/register', { ...registration, email: `baru${attempt}@example.com` });
    assert.equal(response.status, 201, `percobaan ${attempt}`);
  }
  assert.equal((await post(url, '/api/register', { ...registration, email: 'baru10@example.com' })).status, 429);
});

test('cookie sesi memakai Secure di belakang proxy HTTPS tepercaya', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, { db, trustProxy: true });
  const response = await post(url, '/api/login', { email: 'fadila@example.com', password: 'rahasia123' }, { 'X-Forwarded-Proto': 'https' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /; Secure/);
});

test('login dibatasi setelah percobaan berulang', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]]],
  ]);
  const url = await withServer(t, { db });
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await post(url, '/api/login', { email: 'fadila@example.com', password: 'salah' })).status, 401);
  }
  assert.equal((await post(url, '/api/login', { email: 'fadila@example.com', password: 'salah' })).status, 429);
});

test('logout menghapus sesi dan mengosongkan cookie', async (t) => {
  const db = fakeDb([[/DELETE FROM sessions/, () => [{}]]]);
  const url = await withServer(t, { db });
  const response = await fetch(`${url}/api/logout`, {
    method: 'POST', headers: { Cookie: 'lofo_session=token-uji' },
  });
  assert.equal(response.status, 204);
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
});

test('me tanpa cookie mengembalikan 401', async (t) => {
  const url = await withServer(t, { db: fakeDb([]) });
  assert.equal((await fetch(`${url}/api/me`)).status, 401);
});

test('me dengan sesi valid mengembalikan user', async (t) => {
  const user = { id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user' };
  const db = fakeDb([[/FROM sessions/, () => [[user]]]]);
  const url = await withServer(t, { db });
  const response = await fetch(`${url}/api/me`, { headers: { Cookie: 'lofo_session=token-uji' } });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).user, user);
});

test('JSON rusak dan origin lintas situs ditolak', async (t) => {
  const url = await withServer(t, { db: fakeDb([]) });
  assert.equal((await post(url, '/api/login', 'bukan json')).status, 400);
  assert.equal((await post(url, '/api/login', 'null')).status, 400);
  assert.equal((await post(url, '/api/login', { email: 'a@b.com', password: 'x' }, { Origin: 'https://jahat.example' })).status, 403);
});
