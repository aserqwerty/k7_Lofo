const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  AuthError, hashPassword, verifyPassword, validateRegistration, validateLogin,
  registerUser, authenticateUser, createSession, readSession, deleteSession,
  sessionCookie, clearSessionCookie, SESSION_COOKIE,
} = require('../backend/auth.cjs');

const valid = { name: 'Fadila Aulia', email: 'Fadila@Example.com ', password: 'rahasia123', terms: true };

test('hash password tidak menyimpan kata sandi asli dan bisa diverifikasi', async () => {
  const stored = await hashPassword('rahasia123');
  assert.match(stored, /^scrypt\$/);
  assert.ok(!stored.includes('rahasia123'));
  assert.equal(await verifyPassword('rahasia123', stored), true);
  assert.equal(await verifyPassword('salah', stored), false);
});

test('verifikasi menolak hash yang rusak atau kosong', async () => {
  assert.equal(await verifyPassword('apa pun', ''), false);
  assert.equal(await verifyPassword('apa pun', 'bcrypt$abc$def'), false);
  assert.equal(await verifyPassword('apa pun', 'scrypt$bukan-base64$xx'), false);
});

test('registrasi menormalkan email dan menerima data valid', () => {
  const result = validateRegistration(valid);
  assert.deepEqual(result, { name: 'Fadila Aulia', email: 'fadila@example.com', password: 'rahasia123' });
});

test('registrasi menolak email tidak valid', () => {
  assert.throws(() => validateRegistration({ ...valid, email: 'bukan-email' }), (error) => error instanceof AuthError && error.status === 422);
});

test('registrasi menolak kata sandi kurang dari 8 karakter', () => {
  assert.throws(() => validateRegistration({ ...valid, password: 'pendek' }), (error) => error instanceof AuthError && error.status === 422);
});

test('registrasi menolak persetujuan syarat yang belum dicentang', () => {
  assert.throws(() => validateRegistration({ ...valid, terms: false }), (error) => error instanceof AuthError && error.status === 422);
});

test('registrasi menolak nama kosong atau terlalu panjang', () => {
  assert.throws(() => validateRegistration({ ...valid, name: '   ' }), AuthError);
  assert.throws(() => validateRegistration({ ...valid, name: 'a'.repeat(101) }), AuthError);
});

test('login mewajibkan email dan kata sandi', () => {
  assert.throws(() => validateLogin({ email: '', password: '' }), (error) => error instanceof AuthError && error.status === 422);
  assert.deepEqual(validateLogin({ email: ' A@B.com ', password: 'x' }), { email: 'a@b.com', password: 'x' });
});

test('registrasi menyimpan hash dan mengembalikan role user', async () => {
  let parameters;
  const db = {
    async execute(sql, values) {
      parameters = values;
      assert.match(sql, /INSERT INTO users/);
      return [{ insertId: 7 }];
    },
  };
  const user = await registerUser(db, { name: 'Fadila', email: 'fadila@example.com', password: 'rahasia123' });
  assert.deepEqual(user, { id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user' });
  assert.equal(parameters[0], 'Fadila');
  assert.equal(parameters[1], 'fadila@example.com');
  assert.equal(await verifyPassword('rahasia123', parameters[2]), true);
});

test('registrasi email duplikat menghasilkan 409', async () => {
  const db = {
    async execute() {
      throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
    },
  };
  await assert.rejects(registerUser(db, { name: 'Fadila', email: 'fadila@example.com', password: 'rahasia123' }),
    (error) => error instanceof AuthError && error.status === 409);
});

test('login berhasil mengembalikan data user tanpa hash', async () => {
  const stored = await hashPassword('rahasia123');
  const db = {
    async execute(sql, [email]) {
      assert.equal(email, 'fadila@example.com');
      return [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]];
    },
  };
  const user = await authenticateUser(db, { email: 'fadila@example.com', password: 'rahasia123' });
  assert.deepEqual(user, { id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user' });
});

test('login gagal memakai pesan generik untuk email tidak dikenal dan sandi salah', async () => {
  const stored = await hashPassword('rahasia123');
  const wrongPassword = {
    async execute() { return [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', password_hash: stored }]]; },
  };
  const unknownEmail = { async execute() { return [[]]; } };
  for (const db of [wrongPassword, unknownEmail]) {
    await assert.rejects(authenticateUser(db, { email: 'fadila@example.com', password: 'salah' }),
      (error) => error instanceof AuthError && error.status === 401 && error.message === 'Email atau kata sandi salah.');
  }
});

test('sesi menyimpan hash token dan bisa dibaca kembali', async () => {
  let stored;
  const user = { id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user' };
  const db = {
    async execute(sql, values) {
      if (/INSERT INTO sessions/.test(sql)) { stored = values; return [{}]; }
      assert.match(sql, /FROM sessions/);
      return [[user]];
    },
  };
  const { token, maxAge } = await createSession(db, 7, { remember: true });
  assert.equal(maxAge, 30 * 24 * 60 * 60);
  assert.equal(stored[0].length, 64);
  assert.notEqual(stored[0], token);
  const request = { headers: { cookie: `${SESSION_COOKIE}=${token}` } };
  assert.deepEqual(await readSession(db, request), user);
});

test('login menolak akun yang dinonaktifkan', async () => {
  const stored = await hashPassword('rahasia123');
  const db = {
    async execute() {
      return [[{ id: 7, name: 'Fadila', email: 'fadila@example.com', role: 'user', status: 'suspended', password_hash: stored }]];
    },
  };
  await assert.rejects(authenticateUser(db, { email: 'fadila@example.com', password: 'rahasia123' }),
    (error) => error instanceof AuthError && error.status === 403 && /dinonaktifkan/.test(error.message));
});

test('sesi hanya membaca akun aktif', async () => {
  let statement;
  const db = { async execute(sql) { statement = sql; return [[]]; } };
  await readSession(db, { headers: { cookie: `${SESSION_COOKIE}=token` } });
  assert.match(statement, /u\.status = 'active'/);
});

test('sesi tanpa cookie atau yang tidak ditemukan dianggap belum login', async () => {
  const db = { async execute() { return [[]]; } };
  assert.equal(await readSession(db, { headers: {} }), null);
  assert.equal(await readSession(db, { headers: { cookie: `${SESSION_COOKIE}=hilang` } }), null);
});

test('logout menghapus sesi berdasarkan hash cookie', async () => {
  let deleted;
  const db = { async execute(sql, values) { deleted = values; return [{}]; } };
  await deleteSession(db, { headers: { cookie: `${SESSION_COOKIE}=token-uji` } });
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].length, 64);
});

test('cookie sesi memakai atribut keamanan dan bisa dihapus', () => {
  const cookie = sessionCookie('abc', 3600);
  assert.match(cookie, /^lofo_session=abc/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=3600/);
  assert.doesNotMatch(sessionCookie('abc', null), /Max-Age/);
  assert.match(clearSessionCookie(), /Max-Age=0/);
});
