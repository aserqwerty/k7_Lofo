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

const googleConfig = {
  clientId: 'client-id-test',
  clientSecret: 'client-secret-test',
};

test('captcha wajib untuk login email dan menolak token kosong sebelum cek sandi', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored, status: 'active' }]]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const verifierCalls = [];
  const url = await withServer(t, {
    db,
    captchaSecret: 'turnstile-secret-test',
    captchaVerifier: async (token) => { verifierCalls.push(token); return token === 'token-ok'; },
  });
  const response = await post(url, '/api/login', { email: 'fadila@example.com', password: 'rahasia123' });
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /captcha/i);
  assert.deepEqual(verifierCalls, []);
});

test('login email berhasil bila captcha valid', async (t) => {
  const stored = await hashPassword('rahasia123');
  const db = fakeDb([
    [/FROM users WHERE email/, () => [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored, status: 'active' }]]],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const url = await withServer(t, {
    db,
    captchaSecret: 'turnstile-secret-test',
    captchaVerifier: async (token) => token === 'token-ok',
  });
  const response = await post(url, '/api/login', { email: 'fadila@example.com', password: 'rahasia123', captchaToken: 'token-ok' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /lofo_session=/);
});

test('mulai login Google mengalihkan ke Google dengan state, PKCE, dan next aman', async (t) => {
  const url = await withServer(t, { db: fakeDb([]), googleConfig });
  const response = await fetch(`${url}/api/auth/google?next=${encodeURIComponent('/klaim.html?id=9')}`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location'));
  assert.equal(`${location.origin}${location.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(location.searchParams.get('client_id'), 'client-id-test');
  assert.equal(location.searchParams.get('response_type'), 'code');
  assert.equal(location.searchParams.get('scope'), 'openid email profile');
  assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(location.searchParams.get('code_challenge').length >= 43);
  assert.ok(location.searchParams.get('state').length >= 32);
  assert.equal(location.searchParams.get('redirect_uri'), `${url}/api/auth/google/callback`);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /lofo_oauth=/);
  assert.match(cookie, /HttpOnly/);
  const storedState = decodeURIComponent(cookie.match(/lofo_oauth=([^;]+)/)[1]);
  assert.deepEqual(JSON.parse(storedState), {
    state: location.searchParams.get('state'),
    verifier: JSON.parse(storedState).verifier,
    next: '/klaim.html?id=9',
  });
  assert.ok(JSON.parse(storedState).verifier.length >= 43);
});

test('login Google membuat akun baru dan memberi cookie sesi', async (t) => {
  const queries = [];
  const db = fakeDb([
    [/FROM users WHERE/, (values) => { queries.push(values); return [[]]; }],
    [/INSERT INTO users \(name, email, password_hash, google_sub\)/, (values) => { queries.push(values); return [{ insertId: 11 }]; }],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const googleExchange = async ({ code, codeVerifier, redirectUri }) => {
    assert.equal(code, 'kode-google');
    assert.ok(codeVerifier.length >= 43);
    assert.match(redirectUri, /\/api\/auth\/google\/callback$/);
    return { sub: 'google-sub-1', email: 'Baru@Example.com', email_verified: true, name: 'Pengguna Baru' };
  };
  const url = await withServer(t, { db, googleConfig, googleExchange });
  const start = await fetch(`${url}/api/auth/google?next=${encodeURIComponent('/klaim.html?id=9')}`, { redirect: 'manual' });
  const startLocation = new URL(start.headers.get('location'));
  const oauthCookie = start.headers.get('set-cookie').split(';')[0];
  const response = await fetch(
    `${url}/api/auth/google/callback?code=kode-google&state=${startLocation.searchParams.get('state')}`,
    { headers: { Cookie: oauthCookie }, redirect: 'manual' },
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/klaim.html?id=9');
  assert.match(response.headers.get('set-cookie'), /lofo_session=/);
  assert.deepEqual(queries.at(-1), ['Pengguna Baru', 'baru@example.com', null, 'google-sub-1']);
});

test('login Google dengan email existing menautkan sub tanpa membuat user baru', async (t) => {
  const queries = [];
  const db = fakeDb([
    [/FROM users WHERE google_sub/, (values) => { queries.push(values); return [[]]; }],
    [/FROM users WHERE email/, (values) => { queries.push(values); return [[{ id: 12, name: 'Lama', email: 'lama@example.com', role: 'user', status: 'active', google_sub: null }]]; }],
    [/UPDATE users SET google_sub/, (values) => { queries.push(values); return [{ affectedRows: 1 }]; }],
    [/INSERT INTO sessions/, () => [{}]],
  ]);
  const googleExchange = async () => ({ sub: 'google-sub-2', email: 'lama@example.com', email_verified: true, name: 'Nama Google' });
  const url = await withServer(t, { db, googleConfig, googleExchange });
  const start = await fetch(`${url}/api/auth/google`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const oauthCookie = start.headers.get('set-cookie').split(';')[0];
  const response = await fetch(`${url}/api/auth/google/callback?code=kode&state=${state}`, {
    headers: { Cookie: oauthCookie }, redirect: 'manual',
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/index.html');
  assert.deepEqual(queries[1], ['lama@example.com']);
  assert.deepEqual(queries[2], ['google-sub-2', 12]);
});

test('callback Google menolak state yang tidak cocok', async (t) => {
  const url = await withServer(t, {
    db: fakeDb([]),
    googleConfig,
    googleExchange: async () => { throw new Error('tidak boleh dipanggil'); },
  });
  const start = await fetch(`${url}/api/auth/google`, { redirect: 'manual' });
  const oauthCookie = start.headers.get('set-cookie').split(';')[0];
  const response = await fetch(`${url}/api/auth/google/callback?code=kode&state=salah`, {
    headers: { Cookie: oauthCookie }, redirect: 'manual',
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/masuk.html?error=google');
});

test('callback Google menolak email yang belum terverifikasi', async (t) => {
  const url = await withServer(t, {
    db: fakeDb([]),
    googleConfig,
    googleExchange: async () => ({ sub: 'x', email: 'baru@example.com', email_verified: false, name: 'Baru' }),
  });
  const start = await fetch(`${url}/api/auth/google`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const oauthCookie = start.headers.get('set-cookie').split(';')[0];
  const response = await fetch(`${url}/api/auth/google/callback?code=kode&state=${state}`, {
    headers: { Cookie: oauthCookie }, redirect: 'manual',
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/masuk.html?error=google');
});

test('halaman masuk dan daftar menyediakan Google aktif dan captcha hanya di masuk', async (t) => {
  const url = await withServer(t, { db: fakeDb([]), googleConfig, captchaSiteKey: 'site-key-test' });
  const login = await (await fetch(`${url}/masuk.html`)).text();
  assert.match(login, /href="\/api\/auth\/google"/);
  assert.match(login, /class="cf-turnstile"/);
  assert.match(login, /data-sitekey="site-key-test"/);
  assert.doesNotMatch(login, /btn--google[^>]*disabled/);
  const register = await (await fetch(`${url}/daftar.html`)).text();
  assert.match(register, /href="\/api\/auth\/google"/);
  assert.doesNotMatch(register, /btn--google[^>]*disabled/);
  assert.doesNotMatch(register, /cf-turnstile/);
});
