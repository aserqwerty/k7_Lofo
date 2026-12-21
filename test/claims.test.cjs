const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const {
  ClaimError, adminClaimDetail, adminListClaims, adminReadProof, decideClaim, saveClaim,
} = require('../backend/claims.cjs');

const proof = 'Dompet ini milik saya, ada goresan di sudut kanan dan kartu mahasiswa atas nama saya.';
const identity = Buffer.from([255, 216, 255, 217]);

test('skema menyimpan klaim, status akun, dan status barang diklaim', async () => {
  const schema = await readFile(join(__dirname, '../backend/schema.sql'), 'utf8');
  assert.match(schema, /status ENUM\('active', 'suspended'\)/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS claims/);
  assert.match(schema, /status ENUM\('pending', 'verified', 'rejected', 'claimed'\)/);
  assert.match(schema, /UNIQUE KEY uq_claims_report_user/);
});

test('migrasi 004 menambahkan kolom dan tabel tanpa menghapus data lama', async () => {
  const migration = await readFile(join(__dirname, '../backend/migrations/004-claims-users-status.sql'), 'utf8');
  assert.match(migration, /ALTER TABLE users/);
  assert.match(migration, /ADD COLUMN status ENUM\('active', 'suspended'\)/);
  assert.match(migration, /ALTER TABLE reports/);
  assert.match(migration, /'claimed'/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS claims/);
});

function connectionFor({ report, claim, updates = [], insertError } = {}) {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push(['begin']); },
    async commit() { calls.push(['commit']); },
    async rollback() { calls.push(['rollback']); },
    release() { calls.push(['release']); },
    async execute(sql, values) {
      calls.push([sql, values]);
      if (/FROM reports/.test(sql) && /FOR UPDATE/.test(sql)) return [report ? [report] : []];
      if (/FROM claims/.test(sql) && /FOR UPDATE/.test(sql)) return [claim ? [claim] : []];
      if (/INSERT INTO claims/.test(sql)) {
        if (insertError) throw insertError;
        return [{ insertId: 9 }];
      }
      if (/UPDATE claims|UPDATE reports|DELETE FROM sessions/.test(sql)) {
        const update = updates.shift();
        return [{ affectedRows: update ?? 1 }];
      }
      throw new Error(`SQL tidak dikenal: ${sql}`);
    },
  };
  return { connection, calls };
}

test('klaim hanya untuk barang temuan terverifikasi milik orang lain', async () => {
  const cases = [
    [{ report: { id: 5, type: 'hilang', status: 'verified', user_id: 2 } }, 422],
    [{ report: { id: 5, type: 'temuan', status: 'pending', user_id: 2 } }, 409],
    [{ report: { id: 5, type: 'temuan', status: 'verified', user_id: 1 } }, 422],
  ];
  for (const [options, status] of cases) {
    const { connection, calls } = connectionFor(options);
    await assert.rejects(
      saveClaim({ async getConnection() { return connection; } }, 'uploads', { reportId: 5, proof }, 1),
      (error) => error instanceof ClaimError && error.status === status,
    );
    assert.ok(calls.some(([sql]) => sql === 'rollback'));
    assert.ok(!calls.some(([sql]) => /INSERT INTO claims/.test(sql)));
  }
});

test('klaim tersimpan pending dan duplikat ditolak 409', async () => {
  const { connection, calls } = connectionFor({ report: { id: 5, type: 'temuan', status: 'verified', user_id: 2 } });
  const result = await saveClaim({ async getConnection() { return connection; } }, 'uploads', { reportId: 5, proof, identity }, 1);
  assert.deepEqual(result, { id: 9, status: 'pending' });
  const insert = calls.find(([sql]) => /INSERT INTO claims/.test(sql));
  assert.ok(insert);
  assert.deepEqual(insert[1], [5, 1, proof, null, null, identity]);

  const duplicate = connectionFor({
    report: { id: 5, type: 'temuan', status: 'verified', user_id: 2 },
    insertError: Object.assign(new Error('duplikat'), { code: 'ER_DUP_ENTRY' }),
  });
  await assert.rejects(
    saveClaim({ async getConnection() { return duplicate.connection; } }, 'uploads', { reportId: 5, proof }, 1),
    (error) => error instanceof ClaimError && error.status === 409,
  );
});

test('foto bukti klaim ditulis privat dan dibersihkan bila transaksi gagal', async () => {
  const uploadsDir = await mkdtemp(join(tmpdir(), 'lofo-claim-photo-'));
  const { connection } = connectionFor({ report: { id: 5, type: 'temuan', status: 'verified', user_id: 2 } });
  connection.commit = async () => { throw Object.assign(new Error('commit'), { code: 'ER_LOCK_DEADLOCK' }); };
  await assert.rejects(
    saveClaim({ async getConnection() { return connection; } }, uploadsDir, { reportId: 5, proof, photo: Buffer.from([255, 216, 255, 217]) }, 1),
    ClaimError,
  );
  assert.deepEqual(await readdir(uploadsDir), []);
  await rm(uploadsDir, { recursive: true, force: true });
});

test('filter klaim tidak valid ditolak sebelum menyentuh database', async () => {
  let called = false;
  const db = { async execute() { called = true; return [[]]; } };
  for (const query of ['status=lain', 'page=0', 'q=' + 'a'.repeat(101)]) {
    assert.equal(await adminListClaims(db, new URLSearchParams(query)), null);
  }
  assert.equal(called, false);
});

test('daftar klaim mengembalikan satu halaman dan penanda halaman berikutnya', async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ id: index + 1, reportTitle: 'Dompet' }));
  let parameters;
  const db = {
    async execute(sql, values) {
      assert.match(sql, /FROM claims/);
      parameters = values;
      return [rows];
    },
  };
  const result = await adminListClaims(db, new URLSearchParams('status=pending&q=dompet&page=2'));
  assert.equal(result.page, 2);
  assert.equal(result.hasNext, true);
  assert.equal(result.claims.length, 25);
  assert.deepEqual(parameters.slice(-2), [26, 25]);
});

test('detail klaim tidak membocorkan nama berkas bukti', async () => {
  const db = {
    async execute(sql, [id]) {
      assert.match(sql, /FROM claims/);
      assert.equal(id, 4);
      return [[{
        id: 4, reportId: 9, proof, status: 'pending', reportTitle: 'Dompet',
        claimantName: 'Siti', claimantEmail: 'siti@example.com', hasPhoto: 1,
      }]];
    },
  };
  const claim = await adminClaimDetail(db, 4);
  assert.equal(claim.photoUrl, '/api/admin/claims/4/photo');
  assert.doesNotMatch(JSON.stringify(claim), /proof_key|proofKey|\.jpg/);
});

test('bukti foto hanya dibaca dari nama berkas yang aman', async () => {
  const uploadsDir = await mkdtemp(join(tmpdir(), 'lofo-claim-read-'));
  const key = `${randomUUID()}.jpg`;
  await writeFile(join(uploadsDir, key), Buffer.from([1, 2, 3]));
  const db = { async execute(sql, [id]) { return [[id === 4 ? { proof_key: key } : { proof_key: '../rahasia.jpg' }]]; } };
  assert.deepEqual(await adminReadProof(db, uploadsDir, 4), Buffer.from([1, 2, 3]));
  assert.equal(await adminReadProof(db, uploadsDir, 5), null);
  assert.equal(await adminReadProof(db, uploadsDir, 6), null);
  await rm(uploadsDir, { recursive: true, force: true });
});

test('keputusan klaim menolak alasan kosong dan status yang sudah diputuskan', async () => {
  const { connection } = connectionFor({ claim: { id: 4, reportId: 9, status: 'pending', reportStatus: 'verified' } });
  const db = { async getConnection() { return connection; } };
  await assert.rejects(decideClaim(db, 4, 'rejected', '  ', 1),
    (error) => error instanceof ClaimError && error.status === 422);
  const decided = connectionFor({ claim: { id: 4, reportId: 9, status: 'approved', reportStatus: 'claimed' } });
  await assert.rejects(decideClaim({ async getConnection() { return decided.connection; } }, 4, 'approve', null, 1),
    (error) => error instanceof ClaimError && error.status === 409);
});

test('persetujuan klaim mengunci, menyetujui satu, menolak pesaing, dan menandai barang diklaim', async () => {
  const { connection, calls } = connectionFor({
    claim: { id: 4, reportId: 9, status: 'pending', reportStatus: 'verified', hasIdentity: 1 },
  });
  const result = await decideClaim({ async getConnection() { return connection; } }, 4, 'approve', null, 2);
  assert.deepEqual(result, {
    claim: { id: 4, status: 'approved' },
    report: { id: 9, status: 'claimed' },
  });
  const statements = calls.filter(([sql]) => /^UPDATE/.test(sql));
  assert.match(statements[0][0], /UPDATE claims SET status = 'approved'/);
  assert.match(statements[1][0], /UPDATE claims SET status = 'rejected'/);
  assert.match(statements[2][0], /UPDATE reports SET status = 'claimed'/);
  assert.equal(statements[1][1][0], 'Barang sudah diklaim oleh pengguna lain.');
  assert.ok(calls.some(([sql]) => sql === 'commit'));
});

test('penolakan klaim menyimpan alasan yang sudah dipangkas', async () => {
  const { connection, calls } = connectionFor({
    claim: { id: 4, reportId: 9, status: 'pending', reportStatus: 'verified' },
  });
  const result = await decideClaim({ async getConnection() { return connection; } }, 4, 'rejected', '  Bukti kurang jelas.  ', 2);
  assert.deepEqual(result, { claim: { id: 4, status: 'rejected' }, report: null });
  const update = calls.find(([sql]) => /UPDATE claims/.test(sql));
  assert.equal(update[1][0], 'Bukti kurang jelas.');
});
