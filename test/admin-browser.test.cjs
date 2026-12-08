const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createLoFoServer } = require('../backend/server.cjs');

const playwright = process.env.LOFO_PLAYWRIGHT_MODULE;
const browserOptions = { skip: !playwright, timeout: 20000 };
const report = { id: 1, title: 'Kunci motor', type: 'hilang', category: 'kunci', occurredAt: '2026-12-02', location: 'Parkiran', status: 'pending', description: 'Gantungan hitam', photos: [] };

async function openQueue(t, rows, configure) {
  const { chromium } = require(playwright);
  const server = createLoFoServer({ sessionReader: async () => ({ role: 'admin' }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  await page.route(/\/api\/admin\/reports(?:\?|$)/, route => route.fulfill({ json: { reports: rows, page: 1, hasNext: false } }));
  await page.route(/\/api\/admin\/reports\/\d+$/, route => {
    const id = Number(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill({ json: { report: rows.find(row => row.id === id) } });
  });
  await configure?.(page);
  await page.goto(`http://127.0.0.1:${server.address().port}/dashboard.html#laporan`);
  return page;
}

test('tanggal lama yang tidak valid tidak menyembunyikan laporan di antrean dan detail', browserOptions, async (t) => {
  const page = await openQueue(t, [report, { ...report, id: 2, title: 'Dompet lama', occurredAt: '0000-00-00' }]);
  const oldRow = page.getByRole('row').filter({ hasText: 'Dompet lama' });
  await oldRow.getByText('—', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Tinjau laporan #1' }).waitFor();
  await page.getByRole('link', { name: 'Tinjau laporan #2' }).click();
  await page.getByRole('heading', { name: 'Dompet lama' }).waitFor();
  await page.locator('.fields div').filter({ hasText: 'Tanggal kejadian' }).locator('dd').filter({ hasText: /^—$/ }).waitFor();
});

test('menu kategori dan activity log membuka filter dan detail yang tepat', browserOptions, async (t) => {
  const page = await openQueue(t, [report], async (page) => {
    await page.route('**/api/admin/categories', route => route.fulfill({ json: {
      categories: [{ category: 'kunci', total: 1, pending: 1, verified: 0, rejected: 0 }],
    } }));
    await page.route(/\/api\/admin\/activity-log\?/, route => route.fulfill({ json: {
      entries: new URL(route.request().url()).searchParams.get('action') === 'reject' ? [] : [
        { id: 1, action: 'approve', adminName: 'Admin Tes', reportId: 1, reportTitle: '<Kunci>', createdAt: '2026-12-08T01:00:00Z' },
      ], page: 1, hasNext: false,
    } }));
  });
  await page.getByRole('link', { name: 'Kategori', exact: true }).click();
  const filtered = page.waitForRequest(req => new URL(req.url()).searchParams.get('category') === 'kunci');
  await page.getByRole('link', { name: 'Kunci: 1 laporan menunggu' }).click();
  await filtered;
  await page.getByRole('link', { name: 'Hapus filter kategori' }).waitFor();
  await page.getByRole('link', { name: 'Activity Log', exact: true }).click();
  await page.getByRole('link', { name: 'Ditolak', exact: true }).click();
  await page.getByText('Belum ada aktivitas verifikasi untuk filter ini.').waitFor();
  await page.getByRole('link', { name: 'Disetujui', exact: true }).click();
  await page.getByRole('link', { name: '#1 <Kunci>' }).click();
  await page.getByRole('link', { name: 'Kembali ke Activity Log' }).click();
  assert.equal(new URL(page.url()).hash, '#activity-log?action=approve');
});

for (const status of [200, 500]) {
  test(`hasil keputusan ${status} tidak mengubah halaman setelah Admin menekan Back`, browserOptions, async (t) => {
    const page = await openQueue(t, [report]);
    const received = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route('**/api/admin/reports/1/decision', async route => {
      received.resolve();
      await release.promise;
      await route.fulfill({ status, json: status === 200 ? { report: { id: 1, status: 'verified' } } : { error: 'Keputusan gagal.' } });
    });
    await page.getByRole('link', { name: 'Tinjau laporan #1' }).click();
    await page.getByRole('button', { name: 'Setujui', exact: true }).click();
    await page.getByRole('button', { name: 'Setujui laporan', exact: true }).click();
    let dialogAfterBack;
    try {
      await received.promise;
      await page.goBack();
      await page.getByRole('heading', { name: 'Kelola Laporan', exact: true }).waitFor();
      dialogAfterBack = await page.getByRole('dialog').isVisible();
    } finally {
      release.resolve();
    }
    await page.locator('#submit-decision:not([disabled])').waitFor({ state: 'attached' });
    assert.equal(new URL(page.url()).hash, '#laporan');
    assert.equal(dialogAfterBack, false);
    assert.equal(await page.getByRole('dialog').isVisible(), false);
  });
}
