'use strict';

const $ = (id) => document.getElementById(id);
const screen = $('screen');
const dialog = $('decision-dialog');
const labels = {
  pending: 'Menunggu', verified: 'Disetujui', rejected: 'Ditolak', claimed: 'Diklaim',
  approved: 'Disetujui', active: 'Aktif', suspended: 'Nonaktif',
  hilang: 'Hilang', temuan: 'Temuan', user: 'Pengguna', admin: 'Admin',
};
const categoryLabels = { elektronik: 'Elektronik', dompet: 'Dompet & Tas', kunci: 'Kunci', dokumen: 'Dokumen', pakaian: 'Pakaian', lainnya: 'Lainnya' };
const chartColors = ['#ff9238', '#007f64', '#514aba', '#226c9a', '#a63452', '#6d5544'];
const statIcons = [
  'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  'M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6z',
  'M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  'M3 21v-3c0-2 2-4 4-4h4c2 0 4 2 4 4v3 M21 21v-3c0-2-1-3-3-4 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M17 3a4 4 0 0 1 0 8',
];
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat('id-ID', { weekday: 'short', timeZone: 'UTC' });
const activityDateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const activityLabels = { approve: 'Disetujui', reject: 'Ditolak' };
const apiBase = '/api/admin';
let requestVersion = 0;
let currentRequest;
let activeDecision;
let submitting = false;
let activeDetail;
let activeQueue;
let activeClaimQueue;
let activeUserQueue;
let viewer = null;
const viewerReady = fetch('/api/me', { headers: { Accept: 'application/json' } })
  .then(response => response.ok ? response.json() : null)
  .then(data => data?.user ?? null)
  .catch(() => null);

const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function date(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return '—';
  return dateFormat.format(parsed);
}
const category = (value) => Object.hasOwn(categoryLabels, value) ? categoryLabels[value] : value;
const pill = (value) => `<span class="pill ${escape(value)}">${escape(labels[value] ?? value)}</span>`;

async function api(path, options, isCurrent = () => !options?.signal?.aborted) {
  const response = await fetch(path, options);
  if (response.status === 401 || response.status === 403) {
    if (isCurrent()) location.replace(response.status === 401 ? '/masuk.html' : '/index.html');
    throw new Error('Sesi Admin tidak tersedia.');
  }
  if (response.status === 204) return null;
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || 'Terjadi kesalahan.'), { status: response.status });
  return body;
}

function notice(message = '', error = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
}

function queueHash({ status = 'pending', q = '', type = '', category = '', page = 1 } = {}) {
  const params = new URLSearchParams();
  if (status !== 'pending') params.set('status', status);
  if (q) params.set('q', q);
  if (type) params.set('type', type);
  if (category) params.set('category', category);
  if (page > 1) params.set('page', page);
  return `#laporan${params.size ? `?${params}` : ''}`;
}

function claimHash({ status = 'pending', q = '', page = 1 } = {}) {
  const params = new URLSearchParams();
  if (status !== 'pending') params.set('status', status);
  if (q) params.set('q', q);
  if (page > 1) params.set('page', page);
  return `#klaim${params.size ? `?${params}` : ''}`;
}

function userHash({ q = '', role = '', status = '', page = 1 } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (role) params.set('role', role);
  if (status) params.set('status', status);
  if (page > 1) params.set('page', page);
  return `#pengguna${params.size ? `?${params}` : ''}`;
}

function queueOptions(params) {
  const status = params.get('status');
  const type = params.get('type');
  return {
    status: ['pending', 'verified', 'rejected', 'claimed'].includes(status) ? status : 'pending',
    type: ['hilang', 'temuan'].includes(type) ? type : '',
    category: (params.get('category') || '').slice(0, 50),
    q: (params.get('q') || '').slice(0, 100),
    page: Math.min(100000, Math.max(1, Number.parseInt(params.get('page'), 10) || 1)),
  };
}

function claimOptions(params) {
  const status = params.get('status');
  return {
    status: ['pending', 'approved', 'rejected'].includes(status) ? status : 'pending',
    q: (params.get('q') || '').slice(0, 100),
    page: Math.min(100000, Math.max(1, Number.parseInt(params.get('page'), 10) || 1)),
  };
}

function userOptions(params) {
  const role = params.get('role');
  const status = params.get('status');
  return {
    q: (params.get('q') || '').slice(0, 100),
    role: ['user', 'admin'].includes(role) ? role : '',
    status: ['active', 'suspended'].includes(status) ? status : '',
    page: Math.min(100000, Math.max(1, Number.parseInt(params.get('page'), 10) || 1)),
  };
}

function reportTable(reports, recent = false, back = '#laporan') {
  const headers = ['ID', 'Barang', recent ? 'Kategori' : 'Jenis', recent ? 'Pelapor' : 'Lokasi', 'Tanggal', 'Status', 'Aksi'];
  return `<table class="reports-table" aria-label="${recent ? 'Laporan terbaru menunggu verifikasi' : 'Antrean laporan'}">
    <thead><tr>${headers.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${reports.map(report => `<tr>${[
      `#${escape(report.id)}`, `<strong>${escape(report.title)}</strong>`,
      recent ? escape(category(report.category)) : pill(report.type),
      escape(recent ? report.reporterName : report.location), escape(date(report.occurredAt)), pill(report.status),
      `<a class="button ${report.status === 'pending' ? 'primary' : ''}" href="#laporan/${Number(report.id)}?${escape(new URLSearchParams({ back }))}" aria-label="${report.status === 'pending' ? 'Tinjau' : 'Lihat'} laporan #${escape(report.id)}">${report.status === 'pending' ? 'Tinjau' : 'Lihat'}</a>`,
    ].map((value, i) => `<td data-label="${headers[i]}">${value}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function showDashboard({ stats, trend, categories, recentReports }) {
  const statsCards = [
    ['Total laporan', stats.totalReports],
    ['Klaim masuk', stats.pendingClaims],
    ['Menunggu verifikasi', stats.pendingReports],
    ['Pengguna aktif', stats.activeUsers],
  ];
  const highest = Math.max(1, ...trend.map(row => row.count));
  const total = categories.reduce((n, row) => n + row.count, 0);
  let offset = 0;
  const slices = categories.map(({ count }, i) => {
    const start = offset;
    offset += 100 * count / total;
    return `${chartColors[i % chartColors.length]} ${start}% ${offset}%`;
  });
  screen.innerHTML = `
    <section class="stats" aria-label="Statistik LoFo">${statsCards.map(([label, value], i) => `<div class="stat"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${statIcons[i]}"/></svg><strong>${Number(value ?? 0)}</strong><span>${label}</span></div>`).join('')}</section>
    <div class="charts">
      <section class="panel"><h2>Tren laporan 7 hari terakhir</h2><p class="muted">Berdasarkan tanggal kejadian</p>
        <div class="bars">${trend.map(({ date: day, count }) => `<figure><div class="bar-track" aria-hidden="true"><div class="bar" style="height:${100 * count / highest}%"></div></div><figcaption title="${escape(date(day))}">${weekdayFormat.format(new Date(`${day}T00:00:00Z`))}<small>${Number(count)}</small></figcaption></figure>`).join('')}</div>
      </section>
      <section class="panel"><div class="section-header"><h2>Laporan per kategori</h2><a class="button" href="#kategori">Lihat Kategori</a></div><div class="breakdown">
        <div class="donut" aria-hidden="true" style="background:${total ? `conic-gradient(${slices.join(',')})` : '#dce5ed'}"><strong>${total}</strong></div>
        ${total ? `<ul class="legend">${categories.map((row, i) => `<li><span class="dot" style="background:${chartColors[i % chartColors.length]}"></span>${escape(category(row.category))}<strong>${Number(row.count)}</strong></li>`).join('')}</ul>` : '<p class="muted">Belum ada laporan.</p>'}
      </div></section>
    </div>
    <section class="panel"><div class="section-header"><h2>Laporan terbaru menunggu verifikasi</h2><a class="button" href="#laporan">Lihat Semua</a></div>
    ${recentReports.length ? reportTable(recentReports, true) : '<p class="empty">Belum ada laporan yang perlu diperiksa.</p>'}</section>`;
}

function showQueue({ reports, page, hasNext }, options) {
  activeQueue = options;
  const empty = options.q || options.type || options.category ? 'Tidak ada laporan yang cocok dengan filter.' : `Belum ada laporan berstatus ${labels[options.status].toLowerCase()}.`;
  screen.innerHTML = `<section class="panel">
    <nav class="tabs" aria-label="Status laporan">${['pending', 'verified', 'rejected', 'claimed'].map(status => `<a class="button" ${status === options.status ? 'aria-current="page"' : ''} href="${escape(queueHash({ ...options, status, page: 1 }))}">${labels[status]}</a>`).join('')}</nav>
    <form class="filters" id="report-filters">
      <label>Cari barang atau ID<input name="q" type="search" maxlength="100" value="${escape(options.q)}" placeholder="Contoh: dompet atau #2040"></label>
      <label>Jenis laporan<select name="type"><option value="">Semua jenis</option>${['hilang', 'temuan'].map(type => `<option value="${type}" ${type === options.type ? 'selected' : ''}>${labels[type]}</option>`).join('')}</select></label>
      <button type="submit">Cari</button>
    </form>
    ${options.category ? `<div class="section-header"><p>Kategori: <strong>${escape(category(options.category))}</strong></p><a class="button" href="${escape(queueHash({ ...options, category: '', page: 1 }))}">Hapus filter kategori</a></div>` : ''}
    ${reports.length ? reportTable(reports, false, queueHash(options)) : `<p class="empty">${empty}</p>`}
    <div class="pagination"><span class="muted">Halaman ${page}</span><div class="actions">
      ${page > 1 ? `<a class="button" href="${escape(queueHash({ ...options, page: page - 1 }))}">Sebelumnya</a>` : ''}
      ${hasNext && page < 100000 ? `<a class="button" href="${escape(queueHash({ ...options, page: page + 1 }))}">Berikutnya</a>` : ''}
    </div></div></section>`;
}

function summaryTable(title, headers, rows) {
  return `<table class="reports-table" aria-label="${escape(title)}">
    <thead><tr>${headers.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map((value, i) => `<td data-label="${headers[i]}">${value}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function showCategories({ categories }) {
  const table = summaryTable('Jumlah laporan per kategori', ['Kategori', 'Total', 'Menunggu', 'Disetujui', 'Ditolak', 'Diklaim'], categories.map(row => [
    `<strong>${escape(category(row.category))}</strong>`, Number(row.total),
    ...['pending', 'verified', 'rejected', 'claimed'].map(status => row[status]
      ? `<a class="report-link" href="${escape(queueHash({ category: row.category, status }))}" aria-label="${escape(category(row.category))}: ${Number(row[status])} laporan ${labels[status].toLowerCase()}">${Number(row[status])}</a>`
      : '0'),
  ]));
  screen.innerHTML = `<section class="panel info"><h2>Laporan per kategori</h2><p class="muted">Pilih jumlah pada kolom status untuk membuka antrean laporan.</p>${table}</section>`;
}

function activityHash(action = '', page = 1) {
  const params = new URLSearchParams();
  if (action) params.set('action', action);
  if (page > 1) params.set('page', page);
  return `#activity-log${params.size ? `?${params}` : ''}`;
}

function showActivity({ entries, page, hasNext }, action) {
  const table = summaryTable('Riwayat keputusan admin', ['Waktu (WIB)', 'Admin', 'Keputusan', 'Laporan'], entries.map(row => {
    const time = new Date(row.createdAt);
    const back = new URLSearchParams({ back: activityHash(action, page) });
    return [
      Number.isFinite(time.getTime()) ? escape(activityDateFormat.format(time)) : '—',
      escape(row.adminName), pill(row.action === 'approve' ? 'verified' : 'rejected'),
      `<a class="report-link" href="#laporan/${Number(row.reportId)}?${escape(back)}">#${Number(row.reportId)} ${escape(row.reportTitle)}</a>`,
    ];
  }));
  screen.innerHTML = `<section class="panel">
    <nav class="tabs" aria-label="Filter keputusan">${['', 'approve', 'reject'].map(value => `<a class="button" ${value === action ? 'aria-current="page"' : ''} href="${escape(activityHash(value))}">${activityLabels[value] || 'Semua'}</a>`).join('')}</nav>
    ${entries.length ? table : '<p class="empty">Belum ada aktivitas verifikasi untuk filter ini.</p>'}
    <div class="pagination"><span class="muted">Halaman ${Number(page)}</span><div class="actions">
      ${page > 1 ? `<a class="button" href="${escape(activityHash(action, page - 1))}">Sebelumnya</a>` : ''}
      ${hasNext && page < 100000 ? `<a class="button" href="${escape(activityHash(action, page + 1))}">Berikutnya</a>` : ''}
    </div></div></section>`;
}

function reportPhotos(report) {
  const urls = report.photos.map(({ id }) => `${apiBase}/reports/${Number(report.id)}/photos/${Number(id)}`);
  const multiple = urls.length > 1;
  return `<section class="panel photos" aria-labelledby="report-photo-title">
    <h2 id="report-photo-title">Foto barang</h2>
    ${urls.length ? `<p class="muted">${report.status === 'verified' ? 'Bisa dilihat pengguna yang sudah masuk.' : 'Hanya bisa dilihat Admin.'}</p>
      <div class="report-photo-track" ${multiple ? 'tabindex="0" role="group" aria-label="Gunakan tombol panah untuk berpindah foto"' : ''}>
        ${urls.map((url, i) => `<div class="report-photo-slide" aria-hidden="${i !== 0}"><img src="${url}" alt="Foto barang ${i + 1}" draggable="false"></div>`).join('')}
      </div>` : '<p class="muted">Tidak ada foto terlampir.</p>'}
    ${multiple ? `<div class="report-photo-controls">
      <button type="button" data-step="-1" aria-label="Foto sebelumnya" aria-disabled="true">‹</button>
      ${urls.map((url, i) => `<button type="button" data-photo="${i}" aria-label="Tampilkan foto ${i + 1}" ${i ? '' : 'aria-current="true"'}><img src="${url}" alt="" draggable="false"></button>`).join('')}
      <button type="button" data-step="1" aria-label="Foto berikutnya" aria-disabled="false">›</button>
    </div><p class="report-photo-count muted" role="status">1 / ${urls.length}</p>` : ''}</section>`;
}

function bindReportPhotos() {
  const gallery = $('report-photo-title').parentElement;
  gallery.querySelectorAll('img').forEach(img => {
    const unavailable = () => {
      const message = document.createElement('span');
      message.className = 'error';
      message.textContent = img.alt ? `${img.alt} tidak dapat dimuat.` : Number(img.parentElement.dataset.photo) + 1;
      img.replaceWith(message);
    };
    img.addEventListener('error', unavailable, { once: true });
    if (img.complete && !img.naturalWidth) unavailable();
  });
  const count = gallery.querySelector('.report-photo-count');
  if (!count) return;

  const track = gallery.querySelector('.report-photo-track');
  const slides = [...track.children];
  const thumbs = [...gallery.querySelectorAll('[data-photo]')];
  const [previous, next] = gallery.querySelectorAll('[data-step]');
  let active = 0;
  const goTo = index => {
    if (slides[index]) track.scrollTo({ left: index * track.clientWidth });
  };
  track.addEventListener('scroll', () => {
    const index = Math.round(track.scrollLeft / track.clientWidth);
    if (index === active || !slides[index]) return;
    slides[active].setAttribute('aria-hidden', 'true');
    thumbs[active].removeAttribute('aria-current');
    active = index;
    slides[active].setAttribute('aria-hidden', 'false');
    thumbs[active].setAttribute('aria-current', 'true');
    previous.setAttribute('aria-disabled', String(active === 0));
    next.setAttribute('aria-disabled', String(active === slides.length - 1));
    count.textContent = `${active + 1} / ${slides.length}`;
  }, { passive: true });
  previous.addEventListener('click', () => goTo(active - 1));
  next.addEventListener('click', () => goTo(active + 1));
  thumbs.forEach((thumb, i) => thumb.addEventListener('click', () => goTo(i)));
  track.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    goTo(active + (event.key === 'ArrowLeft' ? -1 : 1));
  });
}

function showDetail(report, back) {
  activeDetail = report;
  const fields = [['Kategori', category(report.category)], ['Tanggal kejadian', date(report.occurredAt)], ['Lokasi', report.location], ['Pelapor', report.reporterName]];
  screen.innerHTML = `<a class="back" href="${escape(back)}">${back.startsWith('#activity-log') ? 'Kembali ke Activity Log' : 'Kembali ke antrean'}</a>
    <section class="panel"><div class="badges"><strong>#${escape(report.id)}</strong>${pill(report.type)}${pill(report.status)}</div>
      <h2 class="detail-heading">${escape(report.title)}</h2></section>
    <div class="detail-grid report-detail-grid">${reportPhotos(report)}<div class="info">
      <section class="panel info"><h2>Informasi barang</h2><dl class="fields">${fields.map(([key, value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        <h2>Deskripsi</h2><p class="description">${escape(report.description)}</p></section>
      ${report.type === 'temuan' ? `<section class="panel info"><h2>Penitipan fisik</h2><p>${report.dropoff === 'pos-satpam' ? 'Dititipkan di pos Satpam.' : 'Tidak dititipkan di pos Satpam.'}</p><p class="muted">Satpam menerima titipan. Admin memverifikasi laporan.</p></section>` : ''}
      ${report.rejectionReason ? `<section class="panel info"><h2>Alasan penolakan</h2><p class="description">${escape(report.rejectionReason)}</p></section>` : ''}
    </div>
    ${report.status === 'pending' ? `<section class="panel info review-panel" aria-labelledby="report-review-title">
        <div class="badges"><span class="pill">Menunggu verifikasi</span></div>
        <h2 id="report-review-title">Keputusan Verifikasi</h2><p class="muted">Periksa informasi barang dan foto sebelum mengambil keputusan. Isi alasan jika laporan ditolak.</p>
        <div class="actions"><button data-decision="reject" type="button" class="danger">Tolak</button><button data-decision="approve" type="button" class="primary">Setujui</button></div>
    </section>` : ''}</div>`;
  bindReportPhotos();
}

function claimTable(claims) {
  const headers = ['ID', 'Barang', 'Pengklaim', 'Tanggal', 'Status', 'Aksi'];
  return `<table class="reports-table" aria-label="Antrean klaim">
    <thead><tr>${headers.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${claims.map(claim => `<tr>${[
      `#${escape(claim.id)}`,
      `<strong>${escape(claim.reportTitle)}</strong><div class="muted">${pill(claim.reportType)}</div>`,
      `${escape(claim.claimantName)}<div class="muted">${escape(claim.claimantEmail)}</div>`,
      escape(date(claim.createdAt)), pill(claim.status),
      `<a class="button ${claim.status === 'pending' ? 'primary' : ''}" href="#klaim/${Number(claim.id)}?${escape(new URLSearchParams({ back: claimHash(activeClaimQueue) }))}" aria-label="${claim.status === 'pending' ? 'Tinjau' : 'Lihat'} klaim #${escape(claim.id)}">${claim.status === 'pending' ? 'Tinjau' : 'Lihat'}</a>`,
    ].map((value, i) => `<td data-label="${headers[i]}">${value}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function showClaims({ claims, page, hasNext }, options) {
  activeClaimQueue = options;
  const empty = options.q ? 'Tidak ada klaim yang cocok dengan pencarian.' : `Belum ada klaim berstatus ${labels[options.status].toLowerCase()}.`;
  screen.innerHTML = `<section class="panel">
    <nav class="tabs" aria-label="Status klaim">${['pending', 'approved', 'rejected'].map(status => `<a class="button" ${status === options.status ? 'aria-current="page"' : ''} href="${escape(claimHash({ ...options, status, page: 1 }))}">${labels[status]}</a>`).join('')}</nav>
    <form class="filters" id="claim-filters">
      <label>Cari barang, pengklaim, atau ID<input name="q" type="search" maxlength="100" value="${escape(options.q)}" placeholder="Contoh: dompet atau #12"></label>
      <button type="submit">Cari</button>
    </form>
    ${claims.length ? claimTable(claims) : `<p class="empty">${empty}</p>`}
    <div class="pagination"><span class="muted">Halaman ${page}</span><div class="actions">
      ${page > 1 ? `<a class="button" href="${escape(claimHash({ ...options, page: page - 1 }))}">Sebelumnya</a>` : ''}
      ${hasNext && page < 100000 ? `<a class="button" href="${escape(claimHash({ ...options, page: page + 1 }))}">Berikutnya</a>` : ''}
    </div></div></section>`;
}

function showClaimDetail(claim, back) {
  activeDetail = claim;
  const fields = [
    ['Jenis', labels[claim.reportType] ?? claim.reportType],
    ['Kategori', category(claim.category)],
    ['Lokasi', claim.location],
    ['Tanggal kejadian', date(claim.occurredAt)],
    ['Diajukan', date(claim.createdAt)],
    ['Pengklaim', `${claim.claimantName} <${claim.claimantEmail}>`],
  ];
  screen.innerHTML = `<a class="back" href="${escape(back)}">Kembali ke antrean klaim</a>
    <section class="panel"><div class="badges"><strong>Klaim #${escape(claim.id)}</strong>${pill(claim.status)}</div>
      <h2 class="detail-heading">${escape(claim.reportTitle)}</h2></section>
    <div class="detail-grid"><div class="info">
      <section class="panel info"><h2>Informasi barang</h2><dl class="fields">${fields.map(([key, value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        <h2>Deskripsi laporan</h2><p class="description">${escape(claim.reportDescription)}</p></section>
      <section class="panel info"><h2>Bukti kepemilikan</h2><p class="proof-text">${escape(claim.proof)}</p></section>
      ${claim.rejectionReason ? `<section class="panel info"><h2>Alasan penolakan</h2><p class="description">${escape(claim.rejectionReason)}</p></section>` : ''}
      ${claim.reviewedAt ? `<p class="muted">Diputuskan ${escape(date(claim.reviewedAt))}${claim.reviewerName ? ` oleh ${escape(claim.reviewerName)}` : ''}.</p>` : ''}
    </div><div class="info"><section class="panel photos"><h2>Foto bukti — Privat</h2>
      ${claim.photoUrl ? `<figure><img loading="lazy" src="${escape(claim.photoUrl)}" alt="Foto bukti klaim ${escape(claim.id)}"><figcaption class="muted">Bukti dari pengklaim.</figcaption></figure>` : '<p class="muted">Tidak ada foto bukti terlampir.</p>'}
    </section>${claim.status === 'pending' ? `<section class="panel photos"><h2>KTM atau KTP — Privat</h2>
      ${claim.identityUrl ? `<img loading="lazy" src="${apiBase}/claims/${Number(claim.id)}/identity" alt="Kartu identitas pengklaim"><p class="muted">Periksa apakah bagian depan kartu terbaca dan cocokkan nama. Kartu bukan bukti kepemilikan barang.</p>` : '<p class="muted">Kartu tidak tersedia atau sudah kedaluwarsa. Klaim tidak bisa disetujui.</p>'}
    </section>` : ''}</div></div>
    ${claim.status === 'pending' ? `<div class="panel actions"><button data-claim-decision="reject" type="button" class="danger">Tolak</button><button data-claim-decision="approve" type="button" class="primary" ${claim.identityUrl ? '' : 'disabled'}>Setujui</button></div>` : ''}`;
  screen.querySelectorAll('.photos img').forEach(img => img.addEventListener('error', () => {
    const message = document.createElement('p');
    message.className = 'error';
    message.textContent = `${img.alt} tidak dapat dimuat.`;
    if (img.alt === 'Kartu identitas pengklaim') screen.querySelector('[data-claim-decision="approve"]').disabled = true;
    img.replaceWith(message);
  }));
}

function showUsers({ users, page, hasNext }, options) {
  activeUserQueue = options;
  const empty = options.q || options.role || options.status ? 'Tidak ada pengguna yang cocok dengan filter.' : 'Belum ada pengguna.';
  screen.innerHTML = `<section class="panel">
    <form class="filters" id="user-filters">
      <label>Cari nama, email, atau ID<input name="q" type="search" maxlength="100" value="${escape(options.q)}" placeholder="Contoh: Siti atau #12"></label>
      <label>Role<select name="role"><option value="">Semua role</option><option value="user" ${options.role === 'user' ? 'selected' : ''}>Pengguna</option><option value="admin" ${options.role === 'admin' ? 'selected' : ''}>Admin</option></select></label>
      <label>Status<select name="status"><option value="">Semua status</option><option value="active" ${options.status === 'active' ? 'selected' : ''}>Aktif</option><option value="suspended" ${options.status === 'suspended' ? 'selected' : ''}>Nonaktif</option></select></label>
      <button type="submit">Cari</button>
    </form>
    ${users.length ? `<table class="reports-table" aria-label="Daftar pengguna">
      <thead><tr>${['Nama', 'Email', 'Role', 'Status', 'Laporan', 'Terdaftar', 'Aksi'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
      <tbody>${users.map(user => {
        const self = viewer && Number(viewer.id) === Number(user.id);
        return `<tr>${[
          `<strong>${escape(user.name)}</strong><div class="muted">#${escape(user.id)}</div>`,
          escape(user.email), pill(user.role), pill(user.status), Number(user.reportCount),
          escape(date(user.createdAt)),
          self
            ? '<span class="muted">Akun kamu</span>'
            : `<button type="button" class="${user.status === 'active' ? 'danger' : 'primary'} button--small" data-user-status="${user.status === 'active' ? 'suspended' : 'active'}" data-user-id="${Number(user.id)}" data-user-name="${escape(user.name)}" aria-label="${user.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'} ${escape(user.name)}">${user.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}</button>`,
        ].map((value, i) => `<td data-label="${['Nama', 'Email', 'Role', 'Status', 'Laporan', 'Terdaftar', 'Aksi'][i]}">${value}</td>`).join('')}</tr>`;
      }).join('')}</tbody></table>` : `<p class="empty">${empty}</p>`}
    <div class="pagination"><span class="muted">Halaman ${page}</span><div class="actions">
      ${page > 1 ? `<a class="button" href="${escape(userHash({ ...options, page: page - 1 }))}">Sebelumnya</a>` : ''}
      ${hasNext && page < 100000 ? `<a class="button" href="${escape(userHash({ ...options, page: page + 1 }))}">Berikutnya</a>` : ''}
    </div></div></section>`;
}

async function render({ focus = false, keepNotice = false } = {}) {
  const version = ++requestVersion;
  currentRequest?.abort();
  currentRequest = new AbortController();
  const { signal } = currentRequest;
  if (!keepNotice) notice();
  activeDetail = null;
  activeQueue = null;
  activeClaimQueue = null;
  activeUserQueue = null;
  const [view, ...query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query.join('?'));
  const reportDetailId = /^laporan\/([1-9]\d{0,9})$/.exec(view)?.[1];
  const claimDetailId = /^klaim\/([1-9]\d{0,9})$/.exec(view)?.[1];
  const sections = {
    dashboard: ['Dashboard', 'Ringkasan aktivitas sistem LoFo'],
    laporan: ['Kelola Laporan', 'Verifikasi laporan barang hilang dan temuan'],
    klaim: ['Verifikasi Klaim', 'Tinjau bukti kepemilikan dan putuskan klaim'],
    pengguna: ['Kelola Pengguna', 'Kelola akses dan status akun pengguna'],
    kategori: ['Kategori', 'Pantau laporan berdasarkan kategori dan status'],
    'activity-log': ['Activity Log', 'Riwayat persetujuan dan penolakan laporan'],
  };
  const section = reportDetailId || view === 'laporan' ? 'laporan'
    : claimDetailId || view === 'klaim' ? 'klaim'
      : Object.hasOwn(sections, view) ? view : 'dashboard';
  $('page-title').textContent = reportDetailId ? 'Detail Laporan' : claimDetailId ? 'Detail Klaim' : sections[section][0];
  $('page-subtitle').textContent = sections[section][1];
  document.querySelectorAll('[data-section]').forEach(link => {
    if (link.dataset.section === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  screen.innerHTML = '<p class="panel" role="status">Memuat…</p>';
  if (focus) $('page-title').focus();
  if (!viewer) viewer = await viewerReady;
  if (version !== requestVersion) return;
  try {
    if (reportDetailId) {
      const { report } = await api(`${apiBase}/reports/${reportDetailId}`, { signal });
      const candidate = params.get('back') || '';
      const back = /^#(?:laporan|activity-log)(?:\?|$)/.test(candidate) ? candidate : '#laporan';
      if (version === requestVersion) showDetail(report, back);
    } else if (claimDetailId) {
      const { claim } = await api(`${apiBase}/claims/${claimDetailId}`, { signal });
      const candidate = params.get('back') || '';
      const back = /^#klaim(?:\?|$)/.test(candidate) ? candidate : '#klaim';
      if (version === requestVersion) showClaimDetail(claim, back);
    } else if (section === 'laporan') {
      const options = queueOptions(params);
      const data = await api(`${apiBase}/reports?${new URLSearchParams(options)}`, { signal });
      if (version === requestVersion) showQueue(data, options);
    } else if (section === 'klaim') {
      const options = claimOptions(params);
      const data = await api(`${apiBase}/claims?${new URLSearchParams(options)}`, { signal });
      if (version === requestVersion) showClaims(data, options);
    } else if (section === 'pengguna') {
      const options = userOptions(params);
      const data = await api(`${apiBase}/users?${new URLSearchParams(options)}`, { signal });
      if (version === requestVersion) showUsers(data, options);
    } else if (section === 'kategori') {
      const data = await api(`${apiBase}/categories`, { signal });
      if (version === requestVersion) showCategories(data);
    } else if (section === 'activity-log') {
      const action = params.get('action');
      const filter = Object.hasOwn(activityLabels, action) ? action : '';
      const page = Math.min(100000, Math.max(1, Number.parseInt(params.get('page'), 10) || 1));
      const data = await api(`${apiBase}/activity-log?${new URLSearchParams({ action: filter, page })}`, { signal });
      if (version === requestVersion) showActivity(data, filter);
    } else {
      const data = await api(`${apiBase}/dashboard`, { signal });
      if (version === requestVersion) showDashboard(data);
    }
  } catch (error) {
    if (version !== requestVersion || signal.aborted) return;
    screen.innerHTML = '<section class="panel info"><h2>Data tidak bisa dimuat</h2><p role="alert" class="error"></p><div><button type="button" id="retry-data">Coba lagi</button></div></section>';
    screen.querySelector('[role="alert"]').textContent = error.status === 404 ? 'Data tidak ditemukan.' : 'Periksa koneksi server dan coba lagi.';
  }
}

screen.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'report-filters' && activeQueue) {
    event.preventDefault();
    const data = new FormData(form);
    const hash = queueHash({ ...activeQueue, q: data.get('q').trim(), type: data.get('type'), page: 1 });
    if (location.hash === hash) render(); else location.hash = hash;
  } else if (form.id === 'claim-filters' && activeClaimQueue) {
    event.preventDefault();
    const data = new FormData(form);
    const hash = claimHash({ ...activeClaimQueue, q: data.get('q').trim(), page: 1 });
    if (location.hash === hash) render(); else location.hash = hash;
  } else if (form.id === 'user-filters' && activeUserQueue) {
    event.preventDefault();
    const data = new FormData(form);
    const hash = userHash({ ...activeUserQueue, q: data.get('q').trim(), role: data.get('role'), status: data.get('status'), page: 1 });
    if (location.hash === hash) render(); else location.hash = hash;
  }
});

function openDecision(kind, value, item) {
  activeDecision = { kind, value, item };
  const reject = value === 'reject' || value === 'suspended';
  const config = kind === 'report'
    ? [reject ? 'Tolak laporan?' : 'Setujui laporan?', reject ? 'Laporan tidak akan tampil di Cari Barang.' : 'Laporan akan tampil di Cari Barang. Pengguna yang sudah masuk bisa melihat foto. Pastikan foto tidak memuat data pribadi.', reject ? 'Tolak laporan' : 'Setujui laporan']
    : kind === 'claim'
      ? [reject ? 'Tolak klaim?' : 'Setujui klaim?', reject ? 'Klaim tidak disetujui. Barang tetap tersedia untuk pengklaim lain.' : 'Barang akan ditandai sudah diklaim dan hilang dari pencarian.', reject ? 'Tolak klaim' : 'Setujui klaim']
      : [reject ? 'Nonaktifkan akun?' : 'Aktifkan akun?', reject ? `${item.name} tidak bisa masuk sampai diaktifkan lagi.` : `${item.name} bisa masuk kembali.`, reject ? 'Nonaktifkan akun' : 'Aktifkan akun'];
  $('decision-title').textContent = config[0];
  $('decision-text').textContent = config[1];
  $('reason-field').hidden = !(kind === 'report' && reject) && !(kind === 'claim' && reject);
  $('reason').value = '';
  $('reason').removeAttribute('aria-invalid');
  $('decision-error').textContent = '';
  $('submit-decision').textContent = config[2];
  $('submit-decision').className = reject ? 'danger' : 'primary';
  dialog.showModal();
}

screen.addEventListener('click', event => {
  if (event.target.id === 'retry-data') return render();
  const reportDecision = event.target.closest('button[data-decision]')?.dataset.decision;
  if (reportDecision && activeDetail && !dialog.open && !submitting) {
    return openDecision('report', reportDecision, activeDetail);
  }
  const claimDecision = event.target.closest('button[data-claim-decision]')?.dataset.claimDecision;
  if (claimDecision && activeDetail && !dialog.open && !submitting) {
    return openDecision('claim', claimDecision, activeDetail);
  }
  const button = event.target.closest('button[data-user-status]');
  if (button && !dialog.open && !submitting) {
    openDecision('user', button.dataset.userStatus, { id: Number(button.dataset.userId), name: button.dataset.userName });
  }
});

$('cancel-decision').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
$('decision-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting || !activeDecision || !dialog.open) return;
  const decision = activeDecision;
  const hash = location.hash;
  const isCurrent = () => activeDecision === decision && dialog.open && location.hash === hash;
  const reason = $('reason').value.trim();
  const errorMessage = $('decision-error');
  if ((decision.kind === 'report' || decision.kind === 'claim') && decision.value === 'reject' && !reason) {
    errorMessage.textContent = 'Isi alasan penolakan sebelum melanjutkan.';
    $('reason').setAttribute('aria-invalid', 'true');
    $('reason').focus();
    return;
  }
  errorMessage.textContent = '';
  $('reason').removeAttribute('aria-invalid');
  submitting = true;
  $('cancel-decision').disabled = $('submit-decision').disabled = true;
  try {
    let path;
    let body;
    if (decision.kind === 'report') {
      path = `${apiBase}/reports/${decision.item.id}/decision`;
      body = { decision: decision.value, reason };
    } else if (decision.kind === 'claim') {
      path = `${apiBase}/claims/${decision.item.id}/decision`;
      body = { decision: decision.value, reason };
    } else {
      path = `${apiBase}/users/${decision.item.id}/status`;
      body = { status: decision.value };
    }
    const result = await api(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, isCurrent);
    if (!isCurrent()) return;
    dialog.close();
    if (decision.kind === 'report') {
      const status = result.report.status;
      history.pushState(null, '', queueHash({ status }));
      notice(`#${decision.item.id} ${labels[status].toLowerCase()}. ${status === 'verified' ? 'Laporan tampil di Cari Barang.' : 'Laporan tidak tampil di Cari Barang.'}`);
    } else if (decision.kind === 'claim') {
      const status = result.claim.status;
      history.pushState(null, '', claimHash({ status }));
      notice(`Klaim #${decision.item.id} ${labels[status].toLowerCase()}.${status === 'approved' ? ' Barang ditandai sudah diklaim.' : ''}`);
    } else {
      const status = result.user.status;
      history.pushState(null, '', userHash({ ...activeUserQueue, status: status === 'suspended' ? 'suspended' : 'active' }));
      notice(`Akun ${decision.item.name} ${status === 'suspended' ? 'dinonaktifkan' : 'diaktifkan kembali'}.`);
    }
    render({ focus: true, keepNotice: true });
  } catch (error) {
    if (!isCurrent()) return;
    if (error.status === 409) {
      dialog.close();
      notice(error.message, true);
      render({ focus: true, keepNotice: true });
    } else {
      errorMessage.textContent = error.status ? error.message : 'Keputusan belum dapat dikonfirmasi. Coba lagi.';
    }
  } finally {
    submitting = false;
    $('cancel-decision').disabled = $('submit-decision').disabled = false;
  }
});

const menu = $('admin-menu');
const toggle = $('menu-toggle');
function closeMenu() { menu.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); }
toggle.addEventListener('click', () => {
  const open = menu.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
  if (open) menu.querySelector('[aria-current]')?.focus();
});
menu.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.classList.contains('open')) { closeMenu(); toggle.focus(); }
});
menu.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && link.hash === location.hash && menu.classList.contains('open')) {
    closeMenu();
    $('page-title').focus();
  }
});
$('admin-logout').addEventListener('click', async () => {
  const button = $('admin-logout');
  button.disabled = true;
  try { await api('/api/logout', { method: 'POST' }); location.replace('/masuk.html'); }
  catch { closeMenu(); notice('Belum bisa keluar. Coba lagi.', true); button.disabled = false; }
});
window.addEventListener('hashchange', () => {
  closeMenu();
  activeDecision = null;
  if (dialog.open) dialog.close();
  render({ focus: true });
});
render();
