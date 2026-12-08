const assert = require('node:assert/strict');
const { test } = require('node:test');
const { UserError, adminListUsers, setUserStatus } = require('../backend/users.cjs');

function connectionFor({ user, activeAdmins = 1 } = {}) {
  const calls = [];
  let current = user;
  const connection = {
    async beginTransaction() { calls.push(['begin']); },
    async commit() { calls.push(['commit']); },
    async rollback() { calls.push(['rollback']); },
    release() { calls.push(['release']); },
    async execute(sql, values) {
      calls.push([sql, values]);
      if (/SELECT id, role, status FROM users/.test(sql)) return [user ? [user] : []];
      if (/SELECT COUNT\(\*\)/.test(sql)) return [[{ count: activeAdmins }]];
      if (/UPDATE users/.test(sql)) {
        current = { ...current, status: values[0] };
        return [{ affectedRows: 1 }];
      }
      if (/DELETE FROM sessions/.test(sql)) return [{ affectedRows: 2 }];
      throw new Error(`SQL tidak dikenal: ${sql}`);
    },
  };
  return { connection, calls, current: () => current };
}

test('filter pengguna tidak valid ditolak sebelum menyentuh database', async () => {
  let called = false;
  const db = { async execute() { called = true; return [[]]; } };
  for (const query of ['role=lain', 'status=lain', 'page=0', 'q=' + 'a'.repeat(101)]) {
    assert.equal(await adminListUsers(db, new URLSearchParams(query)), null);
  }
  assert.equal(called, false);
});

test('daftar pengguna mengembalikan satu halaman dan penanda halaman berikutnya', async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ id: index + 1, name: 'Pengguna' }));
  let parameters;
  const db = {
    async execute(sql, values) {
      assert.match(sql, /FROM users/);
      parameters = values;
      return [rows];
    },
  };
  const result = await adminListUsers(db, new URLSearchParams('role=user&status=active&q=siti&page=2'));
  assert.equal(result.page, 2);
  assert.equal(result.hasNext, true);
  assert.equal(result.users.length, 25);
  assert.deepEqual(parameters.slice(-2), [26, 25]);
});

test('admin tidak bisa mengubah status akunnya sendiri', async () => {
  const { connection } = connectionFor({ user: { id: 1, role: 'admin', status: 'active' } });
  await assert.rejects(
    setUserStatus({ async getConnection() { return connection; } }, 1, 'suspended', 1),
    (error) => error instanceof UserError && error.status === 409,
  );
});

test('pengguna yang tidak ada menghasilkan 404', async () => {
  const { connection } = connectionFor({ user: null });
  await assert.rejects(
    setUserStatus({ async getConnection() { return connection; } }, 99, 'suspended', 1),
    (error) => error instanceof UserError && error.status === 404,
  );
});

test('admin aktif terakhir tidak bisa dinonaktifkan', async () => {
  const { connection } = connectionFor({ user: { id: 2, role: 'admin', status: 'active' }, activeAdmins: 0 });
  await assert.rejects(
    setUserStatus({ async getConnection() { return connection; } }, 2, 'suspended', 1),
    (error) => error instanceof UserError && error.status === 409 && /admin aktif/.test(error.message),
  );
});

test('menonaktifkan akun juga menghapus semua sesinya', async () => {
  const { connection, calls, current } = connectionFor({ user: { id: 2, role: 'user', status: 'active' } });
  const result = await setUserStatus({ async getConnection() { return connection; } }, 2, 'suspended', 1);
  assert.deepEqual(result, { user: { id: 2, status: 'suspended' } });
  assert.equal(current().status, 'suspended');
  assert.ok(calls.some(([sql]) => /DELETE FROM sessions/.test(sql)));
  assert.ok(calls.some(([sql]) => sql === 'commit'));
});

test('mengaktifkan kembali akun tidak menghapus sesi baru', async () => {
  const { connection, calls, current } = connectionFor({ user: { id: 2, role: 'user', status: 'suspended' } });
  const result = await setUserStatus({ async getConnection() { return connection; } }, 2, 'active', 1);
  assert.deepEqual(result, { user: { id: 2, status: 'active' } });
  assert.equal(current().status, 'active');
  assert.ok(!calls.some(([sql]) => /DELETE FROM sessions/.test(sql)));
});

test('status yang sama dikembalikan tanpa menulis ulang', async () => {
  const { connection, calls } = connectionFor({ user: { id: 2, role: 'user', status: 'suspended' } });
  const result = await setUserStatus({ async getConnection() { return connection; } }, 2, 'suspended', 1);
  assert.deepEqual(result, { user: { id: 2, status: 'suspended' } });
  assert.ok(!calls.some(([sql]) => /UPDATE users|DELETE FROM sessions/.test(sql)));
});
