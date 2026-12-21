const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createLoFoServer } = require('../backend/server.cjs');

const admin = { id: 1, role: 'admin' };
const user = { id: 2, role: 'user' };
const proof = 'Dompet ini milik saya, ada goresan di sudut kanan dan kartu mahasiswa atas nama saya.';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4v5Th/1IGEP6/lAEAMfoGke+6TYoAAAAASUVORK5CYII=', 'base64');

async function serve(t, { session = user, db, uploadsDir } = {}) {
  const server = createLoFoServer({
    sessionReader: async () => session,
    ...(db ? { db } : {}),
    ...(uploadsDir ? { uploadsDir } : {}),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function claimForm(overrides = {}) {
  const form = new FormData();
  form.set('reportId', overrides.reportId ?? '5');
  form.set('proof', overrides.proof ?? proof);
  if (!overrides.noIdentity) form.set('identity', new Blob([overrides.identity ?? png], { type: 'image/png' }), 'kartu-tes.png');
  if (overrides.photo) form.append('photo', new Blob([overrides.photo], { type: 'image/png' }), 'bukti.png');
  if (overrides.extraPhoto) form.append('photo', new Blob([overrides.extraPhoto], { type: 'image/png' }), 'bukti2.png');
  return form;
}

function claimConnection({ report = { id: 5, type: 'temuan', status: 'verified', user_id: 3 }, insertError } = {}) {
  return {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql) {
      if (/FROM reports/.test(sql)) return [report ? [report] : []];
      if (/INSERT INTO claims/.test(sql)) {
        if (insertError) throw insertError;
        return [{ insertId: 9 }];
      }
      throw new Error(`SQL tidak dikenal: ${sql}`);
    },
  };
}

test('pengajuan klaim membutuhkan sesi, asal LoFo, dan multipart', async (t) => {
  const url = await serve(t, { session: null });
  assert.equal((await fetch(`${url}/api/claims`, { method: 'POST', body: claimForm() })).status, 401);
  const userUrl = await serve(t, { session: user, db: { async getConnection() { return claimConnection(); } } });
  const foreign = await fetch(`${userUrl}/api/claims`, {
    method: 'POST', body: claimForm(), headers: { Origin: 'https://example.org' },
  });
  assert.equal(foreign.status, 403);
  assert.equal((await fetch(`${userUrl}/api/claims`, { method: 'POST', body: 'bukan multipart' })).status, 415);
});

test('pengajuan klaim dengan foto identitas berhasil tanpa konfirmasi penyamaran', async (t) => {
  const url = await serve(t, { session: user, db: { async getConnection() { return claimConnection(); } } });
  const response = await fetch(`${url}/api/claims`, { method: 'POST', body: claimForm() });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { claim: { id: 9, status: 'pending' } });
});

test('pengajuan klaim memetakan validasi dan duplikat', async (t) => {
  const url = await serve(t, { session: user, db: { async getConnection() { return claimConnection(); } } });
  for (const options of [{ noIdentity: true }, { identity: Buffer.from('bukan gambar') }]) {
    assert.equal((await fetch(`${url}/api/claims`, { method: 'POST', body: claimForm(options) })).status, 422);
  }
  assert.equal((await fetch(`${url}/api/claims`, {
    method: 'POST', body: claimForm({ proof: 'pendek' }),
  })).status, 422);
  assert.equal((await fetch(`${url}/api/claims`, {
    method: 'POST', body: claimForm({ photo: Buffer.from([1]), extraPhoto: Buffer.from([2]) }),
  })).status, 422);
  const duplicate = await serve(t, {
    session: user,
    db: { async getConnection() {
      return claimConnection({ insertError: Object.assign(new Error('duplikat'), { code: 'ER_DUP_ENTRY' }) });
    } },
  });
  assert.equal((await fetch(`${duplicate}/api/claims`, { method: 'POST', body: claimForm() })).status, 409);
});

test('detail setelah masuk hanya membuka barang terverifikasi atau sudah diklaim', async (t) => {
  let status = 'verified';
  const db = {
    async execute(sql, [, id]) {
      if (/FROM report_photos/.test(sql)) return [[]];
      assert.match(sql, /FROM reports/);
      assert.equal(id, 5);
      return ['verified', 'claimed'].includes(status)
        ? [[{ id: 5, title: 'Dompet', status, type: 'temuan' }]]
        : [[]];
    },
  };
  const url = await serve(t, { session: user, db });
  assert.equal((await fetch(`${url}/api/reports/5`)).status, 200);
  status = 'claimed';
  assert.equal((await fetch(`${url}/api/reports/5`)).status, 200);
  for (const hidden of ['pending', 'rejected', null]) {
    status = hidden;
    assert.equal((await fetch(`${url}/api/reports/5`)).status, 404, String(hidden));
  }
});

test('API klaim dan pengguna hanya untuk admin serta memakai metode yang benar', async (t) => {
  for (const session of [null, user]) {
    const url = await serve(t, { session, db: { async execute() { return [[]]; } } });
    for (const path of ['/api/admin/claims', '/api/admin/claims/5', '/api/admin/claims/5/photo', '/api/admin/claims/5/identity', '/api/admin/users']) {
      assert.equal((await fetch(`${url}${path}`)).status, session ? 403 : 401, path);
    }
  }
  const url = await serve(t, { session: admin, db: { async execute() { return [[]]; } } });
  assert.equal((await fetch(`${url}/api/admin/claims`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${url}/api/admin/users`, { method: 'POST' })).status, 405);
});

test('administrasi klaim memakai filter dan memetakan hasil', async (t) => {
  const db = {
    async execute(sql, [id]) {
      if (/FROM claims/.test(sql) && /JOIN reports/.test(sql) && /LIMIT/.test(sql)) {
        return [[{ id: 4, reportTitle: 'Dompet', claimantName: 'Siti', status: 'pending' }]];
      }
      if (/FROM claims/.test(sql) && /WHERE c.id = \?/.test(sql)) {
        return id === 4 ? [[{ id: 4, reportId: 5, proof, status: 'pending', hasPhoto: 0 }]] : [[]];
      }
      throw new Error(`SQL tidak dikenal: ${sql}`);
    },
  };
  const url = await serve(t, { session: admin, db });
  assert.equal((await fetch(`${url}/api/admin/claims?status=lain`)).status, 400);
  const list = await (await fetch(`${url}/api/admin/claims?status=pending`)).json();
  assert.equal(list.claims[0].id, 4);
  const detail = await (await fetch(`${url}/api/admin/claims/4`)).json();
  assert.equal(detail.claim.id, 4);
  assert.equal((await fetch(`${url}/api/admin/claims/99`)).status, 404);
});

test('bukti klaim disajikan privat lewat ID klaim', async (t) => {
  const uploadsDir = await mkdtemp(join(tmpdir(), 'lofo-claim-route-'));
  t.after(() => rm(uploadsDir, { recursive: true, force: true }));
  const key = `${randomUUID()}.jpg`;
  await writeFile(join(uploadsDir, key), Buffer.from([255, 216, 255, 217]));
  const db = { async execute(sql, [id]) { return [[{ proof_key: id === 4 ? key : null }]]; } };
  const url = await serve(t, { session: admin, db, uploadsDir });
  const response = await fetch(`${url}/api/admin/claims/4/photo`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(`${url}/api/admin/claims/5/photo`)).status, 404);
});

test('keputusan klaim memvalidasi input dan status', async (t) => {
  const db = {
    async getConnection() {
      return {
        async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
        async execute(sql) {
          if (/FROM claims/.test(sql) && /FOR UPDATE/.test(sql)) {
            return [[{ id: 4, reportId: 5, status: 'pending', reportStatus: 'verified' }]];
          }
          return [{ affectedRows: 1 }];
        },
      };
    },
  };
  const url = await serve(t, { session: admin, db });
  const decide = (data, headers = {}) => fetch(`${url}/api/admin/claims/4/decision`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
  assert.equal((await decide({ decision: 'reject' })).status, 422);
  assert.equal((await decide({ decision: 'lain' })).status, 422);
  assert.equal((await decide({ decision: 'approve' }, { Origin: 'https://example.org' })).status, 403);
  const response = await decide({ decision: 'reject', reason: '  Bukti kurang jelas.  ' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { claim: { id: 4, status: 'rejected' }, report: null });
});

test('administrasi pengguna memakai filter dan mengubah status', async (t) => {
  const db = {
    async execute(sql) {
      if (/FROM users/.test(sql) && /LIMIT/.test(sql)) return [[{ id: 2, name: 'Siti', role: 'user', status: 'active' }]];
      throw new Error(`SQL tidak dikenal: ${sql}`);
    },
    async getConnection() {
      return {
        async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
        async execute(sql) {
          if (/SELECT id, role, status FROM users/.test(sql)) return [[{ id: 2, role: 'user', status: 'active' }]];
          return [{ affectedRows: 1 }];
        },
      };
    },
  };
  const url = await serve(t, { session: admin, db });
  assert.equal((await fetch(`${url}/api/admin/users?status=lain`)).status, 400);
  const list = await (await fetch(`${url}/api/admin/users?status=active`)).json();
  assert.equal(list.users[0].id, 2);
  const change = (data) => fetch(`${url}/api/admin/users/2/status`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  assert.equal((await change({ status: 'lain' })).status, 422);
  const response = await change({ status: 'suspended' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { user: { id: 2, status: 'suspended' } });
});
