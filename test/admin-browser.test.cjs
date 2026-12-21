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
  // Tes lokal tidak bergantung pada unduhan font dari internet.
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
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
  assert.equal(await page.getByRole('link', { name: 'Tinjau laporan #2' }).getAttribute('class'), 'button primary');
  await page.getByRole('link', { name: 'Tinjau laporan #2' }).click();
  await page.getByRole('heading', { name: 'Dompet lama' }).waitFor();
  await page.locator('.fields div').filter({ hasText: 'Tanggal kejadian' }).locator('dd').filter({ hasText: /^—$/ }).waitFor();
  const review = page.getByRole('region', { name: 'Keputusan Verifikasi' });
  await review.getByRole('button', { name: 'Setujui' }).waitFor();
  await page.getByText('Tidak ada foto terlampir.').waitFor();
  await page.setViewportSize({ width: 375, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});

test('Admin: galeri Detail Laporan bergeser tanpa menumpuk foto di desktop dan HP', browserOptions, async (t) => {
  const page = await openQueue(t, [
    { ...report, type: 'temuan', photos: [{ id: 3 }, { id: 4 }, { id: 5 }] },
    { ...report, id: 2, photos: [{ id: 6 }] },
  ], async (page) => {
    await page.route(/\/api\/admin\/reports\/\d+\/photos\/[3456]$/, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="navy"/></svg>',
    }));
  });
  await page.getByRole('link', { name: 'Tinjau laporan #1' }).click();
  const information = page.getByRole('heading', { name: 'Informasi barang' });
  const gallery = page.getByRole('region', { name: 'Foto barang', exact: true });
  const counter = gallery.getByRole('status');
  await gallery.getByText('1 / 3', { exact: true }).waitFor();
  assert.ok((await gallery.boundingBox()).x > (await information.boundingBox()).x);
  assert.equal(await gallery.getByRole('img', { name: /^Foto barang \d$/ }).count(), 1);
  await gallery.getByRole('button', { name: 'Foto berikutnya' }).click();
  await gallery.getByText('2 / 3', { exact: true }).waitFor();
  await gallery.getByRole('button', { name: 'Tampilkan foto 3' }).click();
  await gallery.getByText('3 / 3', { exact: true }).waitFor();

  await page.setViewportSize({ width: 320, height: 800 });
  const photoBox = await gallery.boundingBox();
  assert.ok(photoBox.y + photoBox.height <= (await information.boundingBox()).y);
  await gallery.locator('.report-photo-track').evaluate(track => { track.scrollLeft = 0; });
  await gallery.getByText('1 / 3', { exact: true }).waitFor();
  assert.equal(await counter.innerText(), '1 / 3');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole('button', { name: 'Setujui', exact: true }).waitFor();

  await page.getByRole('link', { name: 'Kembali ke antrean' }).click();
  await page.getByRole('link', { name: 'Tinjau laporan #2' }).click();
  await gallery.getByRole('img', { name: 'Foto barang 1' }).waitFor();
  assert.equal(await gallery.getByRole('button').count(), 0);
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

test('HP: riwayat klaim membuka notifikasi dan menampilkan alasan penolakan dengan aman', browserOptions, async (t) => {
  const { chromium } = require(playwright);
  const user = { id: 2, name: 'Pengguna Tes', role: 'user' };
  const server = createLoFoServer({ sessionReader: async () => user });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
  page.setDefaultTimeout(3500);
  const claim = { id: 3, reportId: 1, title: '<img src="x">', status: 'rejected', rejectionReason: 'Bukti kurang jelas.' };
  await page.route(/\/api\/me\/activity\?/, route => {
    const view = new URL(route.request().url()).searchParams.get('view');
    const items = view === 'updates' ? [{ ...claim, kind: 'claim' }] : view === 'claims' ? [claim] : [];
    return route.fulfill({ json: { items, page: 1, hasNext: false } });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/laporan-saya.html`);
  await page.getByRole('link', { name: 'Riwayat Klaim' }).click();
  await page.getByRole('heading', { name: claim.title }).waitFor();
  await page.getByText(`Alasan: ${claim.rejectionReason}`).waitFor();
  await page.getByRole('link', { name: 'Notifikasi', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('heading', { name: 'Notifikasi', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Lihat riwayat klaim' }).click();
  await page.getByRole('heading', { name: claim.title }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'claims');
  assert.equal(await page.locator('main img').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});

test('Pengguna: tautkan temuan, buka notifikasi, dan konfirmasi serah terima', browserOptions, async (t) => {
  let received = false;
  const page = await openQueue(t, [], async (page) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.route('**/api/reports/1', route => route.fulfill({ json: { report: { ...report, status: 'verified', canReportFound: true } } }));
    await page.route('**/api/reports', route => route.fulfill({ status: 201, json: { report: { id: 9, status: 'pending' } } }));
    await page.route(/\/api\/me\/activity\?/, route => {
      const items = new URL(route.request().url()).searchParams.get('view') === 'updates'
        ? [{ id: 9, title: 'Kunci ditemukan', kind: 'match', status: 'verified' }]
        : [{ id: 7, reportId: 9, title: 'Kunci ditemukan', status: 'approved', receivedAt: received ? '2026-12-16T00:00:00Z' : null,
          whatsapp: received ? null : '6281234567890' }];
      return route.fulfill({ json: { items, page: 1, hasNext: false } });
    });
    await page.route('**/api/me/claims/7/received', route => {
      assert.equal(route.request().method(), 'POST');
      received = true;
      return route.fulfill({ json: { received: true } });
    });
  });
  const base = new URL(page.url()).origin;
  await page.goto(`${base}/detail.html?id=1`);
  await page.getByRole('link', { name: 'Saya Menemukan Barang Ini' }).click();
  assert.equal(new URL(page.url()).searchParams.get('lostReportId'), '1');
  await page.getByText('Terkait laporan hilang: Kunci motor').waitFor();
  await page.getByLabel(/Nama Barang/).fill('Kunci ditemukan');
  await page.getByLabel(/Kategori/).selectOption('kunci');
  await page.getByLabel(/Deskripsi Kondisi Barang/).fill('Gantungan hitam');
  await page.getByLabel(/Lokasi Ditemukan/).fill('Parkiran');
  await page.getByLabel(/Tanggal Ditemukan/).fill('2026-12-16');
  await page.getByLabel('Nomor WhatsApp').fill('081234567890');
  await page.getByRole('checkbox', { name: /izinkan nomor/i }).check();
  const submitted = page.waitForRequest(req => req.url() === `${base}/api/reports` && req.method() === 'POST');
  await page.getByRole('button', { name: 'Kirim Laporan' }).click();
  const request = await submitted;
  const form = await new Response(request.postDataBuffer(), { headers: { 'Content-Type': request.headers()['content-type'] } }).formData();
  assert.equal(form.get('lostReportId'), '1');
  assert.equal(form.get('whatsapp'), '081234567890');
  assert.equal(form.get('whatsappConsent'), 'yes');
  await page.getByRole('heading', { name: 'Laporan tersimpan' }).waitFor();
  await page.goto(`${base}/notifikasi.html`);
  assert.equal(await page.getByRole('link', { name: 'Lihat temuan' }).getAttribute('href'), 'detail.html?id=9');
  await page.goto(`${base}/laporan-saya.html?view=claims`);
  const whatsapp = page.getByRole('link', { name: 'Hubungi via WhatsApp' });
  assert.equal(await whatsapp.getAttribute('href'), 'https://wa.me/6281234567890');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Barang Sudah Diterima' }).click();
  await page.getByText('Pengembalian selesai', { exact: true }).waitFor();
  assert.equal(await whatsapp.count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});

test('Admin: tombol Tinjau klaim sama dengan Tinjau laporan', browserOptions, async (t) => {
  const page = await openQueue(t, [report], async (page) => {
    await page.route(/\/api\/admin\/claims\?/, route => route.fulfill({ json: {
      claims: [{ id: 4, reportTitle: 'Dompet', reportType: 'temuan', claimantName: 'Pengguna Tes', status: 'pending' }], page: 1, hasNext: false,
    } }));
  });
  const reportAction = await page.getByRole('link', { name: 'Tinjau laporan #1' }).getAttribute('class');
  await page.getByRole('link', { name: 'Verifikasi Klaim', exact: true }).click();
  assert.equal(await page.getByRole('link', { name: 'Tinjau klaim #4' }).getAttribute('class'), reportAction);
});

test('HP: tamu hanya melihat nama; sesi aktif membuka foto dan form meminta identitas', browserOptions, async (t) => {
  const { chromium } = require(playwright);
  const item = { ...report, type: 'temuan', status: 'verified' };
  const db = { async execute(sql) {
    if (/SELECT storage_key/.test(sql)) return [[]];
    if (/FROM report_photos WHERE report_id = \? ORDER BY id/.test(sql)) return [[{ id: 3 }, { id: 4 }, { id: 5 }]];
    return [[{ ...item, photoId: 3 }]];
  } };
  const server = createLoFoServer({ db, sessionReader: async req => {
    const role = req.headers['x-test-session'];
    return role ? { id: 2, name: 'Pengguna LoFo dengan Nama Panjang', role } : null;
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
  page.setDefaultTimeout(4000);
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.goto(`${base}/cari.html`);
  const dashboard = page.getByRole('link', { name: 'Dashboard Admin', exact: true });
  assert.equal(await dashboard.count(), 0);
  const guestCard = page.getByRole('link', { name: 'Masuk untuk melihat Kunci motor' });
  assert.equal(await guestCard.innerText(), 'Kunci motor');
  assert.equal(await guestCard.locator('svg').count(), 1);
  assert.equal(await guestCard.locator('img').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Filter Lanjutan' }).isVisible(), false);
  await guestCard.click();
  assert.equal(new URL(page.url()).searchParams.get('next'), '/detail.html?id=1');

  await page.setExtraHTTPHeaders({ 'x-test-session': 'user' });
  const photo = '/api/reports/1/photos/3';
  await page.route(/\/api\/reports\/1\/photos\/[345]$/, route => route.fulfill({
    contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4v5Th/1IGEP6/lAEAMfoGke+6TYoAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.goto(`${base}/cari.html`);
  await page.getByRole('button', { name: 'Keluar', exact: true }).waitFor();
  assert.equal(await dashboard.count(), 0);
  const card = page.getByRole('link', { name: 'Lihat detail Kunci motor' });
  assert.equal(await card.locator('img').getAttribute('src'), photo);
  await card.click();
  await page.getByRole('img', { name: 'Foto barang 1' }).waitFor();
  await page.getByText('1 / 3', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Foto berikutnya' }).click();
  await page.getByText('2 / 3', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Tampilkan foto 3' }).click();
  await page.getByText('3 / 3', { exact: true }).waitFor();
  await page.getByRole('region', { name: 'Galeri foto barang' }).locator('.detail-photo__track').evaluate(track => { track.scrollLeft = 0; });
  await page.getByText('1 / 3', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole('link', { name: 'Klaim Barang Ini' }).click();
  assert.equal(await page.getByLabel('Foto KTM atau KTP').getAttribute('required'), '');
  assert.equal(await page.locator('#claim-form').getByRole('checkbox').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  await page.setExtraHTTPHeaders({ 'x-test-session': 'admin' });
  await page.goto(`${base}/detail.html?id=1`);
  await dashboard.waitFor();
  const logout = page.getByRole('button', { name: 'Keluar', exact: true });
  for (const width of [320, 375, 1024, 1120]) {
    await page.setViewportSize({ width, height: 800 });
    const box = await logout.boundingBox();
    assert.ok(box.x + box.width <= width, `Header Admin melebar pada ${width}px: ${box.x + box.width}px`);
  }
  await dashboard.click();
  assert.equal(new URL(page.url()).pathname, '/dashboard.html');
});
