'use strict';

const $ = (id) => document.getElementById(id);
const screen = $('screen');
const dialog = $('decision-dialog');
const labels = { pending: 'Menunggu', verified: 'Disetujui', rejected: 'Ditolak', hilang: 'Hilang', temuan: 'Temuan' };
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

const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function date(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return '—';
  return dateFormat.format(parsed);
}
const category = (value) => Object.hasOwn(categoryLabels, value) ? categoryLabels[value] : value;
const pill = (value) => `<span class="pill ${escape(value)}">${escape(labels[value])}</span>`;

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

function queueOptions(params) {
  const status = params.get('status');
  const type = params.get('type');
  return {
    status: ['pending', 'verified', 'rejected'].includes(status) ? status : 'pending',
    type: ['hilang', 'temuan'].includes(type) ? type : '',
    category: (params.get('category') || '').slice(0, 50),
    q: (params.get('q') || '').slice(0, 100),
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
      `<a class="report-link" href="#laporan/${Number(report.id)}?${escape(new URLSearchParams({ back }))}" aria-label="${report.status === 'pending' ? 'Tinjau' : 'Lihat'} laporan #${escape(report.id)}">${report.status === 'pending' ? 'Tinjau' : 'Lihat'}</a>`,
    ].map((value, i) => `<td data-label="${headers[i]}">${value}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function showDashboard({ stats, trend, categories, recentReports }) {
  const statsCards = [['Total laporan', stats.totalReports], ['Klaim masuk', null],
    ['Menunggu verifikasi', stats.pendingReports], ['Pengguna aktif', null]];
  const highest = Math.max(1, ...trend.map(row => row.count));
  const total = categories.reduce((n, row) => n + row.count, 0);
  let offset = 0;
  const slices = categories.map(({ count }, i) => {
    const start = offset;
    offset += 100 * count / total;
    return `${chartColors[i % chartColors.length]} ${start}% ${offset}%`;
  });
  screen.innerHTML = `
    <section class="stats" aria-label="Statistik LoFo">${statsCards.map(([label, value], i) => `<div class="stat"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${statIcons[i]}"/></svg><strong>${value === null ? '—' : Number(value)}</strong><span>${label}</span>${value === null ? '<small class="muted">Belum tersedia</small>' : ''}</div>`).join('')}</section>
    <div class="charts">
      <section class="panel"><h2>Tren laporan · 7 hari terakhir</h2><p class="muted">Berdasarkan tanggal kejadian</p>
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
    <nav class="tabs" aria-label="Status laporan">${['pending', 'verified', 'rejected'].map(status => `<a class="button" ${status === options.status ? 'aria-current="page"' : ''} href="${escape(queueHash({ ...options, status, page: 1 }))}">${labels[status]}</a>`).join('')}</nav>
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
  const table = summaryTable('Jumlah laporan per kategori', ['Kategori', 'Total', 'Menunggu', 'Disetujui', 'Ditolak'], categories.map(row => [
    `<strong>${escape(category(row.category))}</strong>`, Number(row.total),
    ...['pending', 'verified', 'rejected'].map(status => row[status]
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

function showDetail(report, back) {
  activeDetail = report;
  const fields = [['Kategori', category(report.category)], ['Tanggal kejadian', date(report.occurredAt)], ['Lokasi', report.location], ['Pelapor', report.reporterName]];
  screen.innerHTML = `<a class="back" href="${escape(back)}">${back.startsWith('#activity-log') ? 'Kembali ke Activity Log' : 'Kembali ke antrean'}</a>
    <section class="panel"><div class="badges"><strong>#${escape(report.id)}</strong>${pill(report.type)}${pill(report.status)}</div>
      <h2 class="detail-heading">${escape(report.title)}</h2></section>
    <div class="detail-grid"><div class="info">
      <section class="panel info"><h2>Informasi barang</h2><dl class="fields">${fields.map(([key, value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        <h2>Deskripsi</h2><p class="description">${escape(report.description)}</p></section>
      ${report.type === 'temuan' ? `<section class="panel info"><h2>Penitipan fisik</h2><p>${report.dropoff === 'pos-satpam' ? 'Dititipkan di pos Satpam.' : 'Tidak dititipkan di pos Satpam.'}</p><p class="muted">Satpam menerima titipan. Admin memverifikasi laporan.</p></section>` : ''}
      ${report.rejectionReason ? `<section class="panel info"><h2>Alasan penolakan</h2><p class="description">${escape(report.rejectionReason)}</p></section>` : ''}
    </div><section class="panel photos"><h2>Foto barang · Privat</h2>
      ${report.photos.length ? report.photos.map(({ id }, i) => `<figure><img loading="lazy" src="${apiBase}/reports/${Number(report.id)}/photos/${Number(id)}" alt="Foto barang ${i + 1}"><figcaption class="muted">Foto ${i + 1} dari ${report.photos.length}</figcaption></figure>`).join('') : '<p class="muted">Tidak ada foto terlampir.</p>'}
    </section></div>
    ${report.status === 'pending' ? '<div class="panel actions"><button data-decision="reject" type="button">Tolak</button><button data-decision="approve" type="button" class="primary">Setujui</button></div>' : ''}`;
  screen.querySelectorAll('.photos img').forEach(img => img.addEventListener('error', () => {
    const message = document.createElement('p');
    message.className = 'error';
    message.textContent = `${img.alt} tidak dapat dimuat.`;
    img.replaceWith(message);
  }));
}

async function render({ focus = false, keepNotice = false } = {}) {
  const version = ++requestVersion;
  currentRequest?.abort();
  currentRequest = new AbortController();
  const { signal } = currentRequest;
  if (!keepNotice) notice();
  activeDetail = null;
  activeQueue = null;
  const [view, ...query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query.join('?'));
  const detailId = /^laporan\/([1-9]\d{0,9})$/.exec(view)?.[1];
  const sections = {
    dashboard: ['Dashboard', 'Ringkasan aktivitas sistem LoFo'],
    laporan: ['Kelola Laporan', 'Verifikasi laporan barang hilang dan temuan'],
    kategori: ['Kategori', 'Pantau laporan berdasarkan kategori dan status'],
    'activity-log': ['Activity Log', 'Riwayat persetujuan dan penolakan laporan'],
  };
  const section = detailId ? 'laporan' : Object.hasOwn(sections, view) ? view : 'dashboard';
  $('page-title').textContent = detailId ? 'Detail Laporan' : sections[section][0];
  $('page-subtitle').textContent = sections[section][1];
  document.querySelectorAll('[data-section]').forEach(link => {
    if (link.dataset.section === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  screen.innerHTML = '<p class="panel" role="status">Memuat…</p>';
  if (focus) $('page-title').focus();
  try {
    if (detailId) {
      const { report } = await api(`${apiBase}/reports/${detailId}`, { signal });
      const candidate = params.get('back') || '';
      const back = /^#(?:laporan|activity-log)(?:\?|$)/.test(candidate) ? candidate : '#laporan';
      if (version === requestVersion) showDetail(report, back);
    } else if (section === 'laporan') {
      const options = queueOptions(params);
      const data = await api(`${apiBase}/reports?${new URLSearchParams(options)}`, { signal });
      if (version === requestVersion) showQueue(data, options);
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
    screen.querySelector('[role="alert"]').textContent = error.status === 404 ? 'Laporan tidak ditemukan.' : 'Periksa koneksi server dan coba lagi.';
  }
}

screen.addEventListener('submit', event => {
  if (event.target.id !== 'report-filters' || !activeQueue) return;
  event.preventDefault();
  const form = new FormData(event.target);
  const hash = queueHash({ ...activeQueue, q: form.get('q').trim(), type: form.get('type'), page: 1 });
  if (location.hash === hash) render();
  else location.hash = hash;
});

screen.addEventListener('click', event => {
  if (event.target.id === 'retry-data') return render();
  const value = event.target.closest('button[data-decision]')?.dataset.decision;
  if (!value || !activeDetail || dialog.open || submitting) return;
  activeDecision = { value, report: activeDetail };
  const reject = value === 'reject';
  $('decision-title').textContent = reject ? 'Tolak laporan?' : 'Setujui laporan?';
  $('decision-text').textContent = reject ? 'Laporan tidak akan tampil di Cari Barang.' : 'Laporan akan tampil di Cari Barang. Foto tetap privat.';
  $('reason-field').hidden = !reject;
  $('reason').value = '';
  $('reason').removeAttribute('aria-invalid');
  $('decision-error').textContent = '';
  $('submit-decision').textContent = reject ? 'Tolak laporan' : 'Setujui laporan';
  $('submit-decision').className = reject ? 'danger' : 'primary';
  dialog.showModal();
});

$('cancel-decision').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
$('decision-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting || !activeDecision || !dialog.open) return;
  const decision = activeDecision;
  const { value, report } = decision;
  const detailHash = location.hash;
  const isCurrent = () => activeDecision === decision && dialog.open && location.hash === detailHash;
  const reason = $('reason').value.trim();
  const errorMessage = $('decision-error');
  if (value === 'reject' && !reason) {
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
    const result = await api(`${apiBase}/reports/${report.id}/decision`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: value, reason }),
    }, isCurrent);
    if (!isCurrent()) return;
    dialog.close();
    const status = result.report.status;
    const hash = queueHash({ status });
    history.pushState(null, '', hash);
    notice(`#${report.id} ${labels[status].toLowerCase()}. ${status === 'verified' ? 'Laporan tampil di Cari Barang.' : 'Laporan tidak tampil di Cari Barang.'}`);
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
