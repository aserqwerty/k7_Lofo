(function () {
  'use strict';

  const host = document.getElementById('detail-content');
  const categories = {
    elektronik: 'Elektronik', dompet: 'Dompet & Tas', kunci: 'Kunci',
    dokumen: 'Dokumen', pakaian: 'Pakaian', lainnya: 'Lainnya',
  };
  const dateFormat = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const icon = (name) => window.LoFo?.icon(name) ?? '';
  const id = new URLSearchParams(window.location.search).get('id');

  function date(value) {
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
      ? dateFormat.format(parsed)
      : 'Tanggal tidak tersedia';
  }

  function showError(title, message, retry) {
    host.innerHTML = `<section class="card card--pad stack-sm">
      <h1 class="page-head" style="margin:0">${escape(title)}</h1>
      <p class="muted">${escape(message)}</p>
      <div class="row wrap">
        <a class="btn btn--primary" href="cari.html">Kembali ke Cari Barang</a>
        ${retry ? '<button class="btn btn--ghost" type="button" id="detail-retry">Coba lagi</button>' : ''}
      </div>
    </section>`;
    document.getElementById('detail-retry')?.addEventListener('click', load);
  }

  function badge(text, variant) {
    return `<span class="badge badge--${variant}"><span class="badge__dot"></span>${escape(text)}</span>`;
  }

  function render(report) {
    const isFound = report.type === 'temuan';
    const claimed = report.status === 'claimed';
    const claim = isFound && !claimed
      ? `<div class="detail-claim"><div><strong>Apakah ini barangmu?</strong><p class="small muted">Siapkan ciri barang yang tidak tampil di halaman ini sebagai bukti kepemilikan.</p></div><a class="btn btn--primary" href="klaim.html?id=${Number(report.id)}">Klaim Barang Ini</a></div>`
      : claimed
        ? '<p class="detail-note"><span class="badge badge--claimed">Sudah diklaim</span> Barang ini sudah diserahkan kepada pemilik yang klaimnya disetujui.</p>'
        : report.type === 'hilang'
          ? '<p class="detail-note">Laporan ini adalah barang hilang. Jika kamu menemukan barangnya, buat laporan temuan agar pemilik dapat menghubungi Admin.</p>'
          : '';

    host.innerHTML = `<div class="detail-layout">
      <section class="detail-photo" aria-label="Foto laporan bersifat privat">
        <div class="detail-photo__tag">${badge(isFound ? 'Temuan' : 'Hilang', isFound ? 'found' : 'lost')}${claimed ? badge('Diklaim', 'claimed') : ''}</div>
        <div class="detail-photo__private">${icon('image')}<span>Foto laporan bersifat privat</span><small>Hanya Admin yang dapat melihat foto barang.</small></div>
      </section>
      <div class="stack">
        <section class="card card--pad stack-sm">
          <div class="badges">${badge(isFound ? 'Barang temuan' : 'Barang hilang', isFound ? 'found' : 'lost')}${badge(claimed ? 'Sudah diklaim' : 'Terverifikasi', claimed ? 'claimed' : 'soft')}</div>
          <h1 class="detail-title">${escape(report.title)}</h1>
          <p class="detail-description">${escape(report.description)}</p>
          <dl class="meta-list">
            <div class="meta-row"><span class="meta-row__ico">${icon('tag')}</span><div><div class="meta-row__label">Kategori</div><div class="meta-row__value">${escape(categories[report.category] ?? 'Lainnya')}</div></div></div>
            <div class="meta-row"><span class="meta-row__ico">${icon('map-pin')}</span><div><div class="meta-row__label">Lokasi</div><div class="meta-row__value">${escape(report.location)}</div></div></div>
            <div class="meta-row"><span class="meta-row__ico">${icon('calendar')}</span><div><div class="meta-row__label">Tanggal kejadian</div><div class="meta-row__value">${escape(date(report.occurredAt))}</div></div></div>
            ${report.type === 'temuan' ? `<div class="meta-row"><span class="meta-row__ico">${icon('package')}</span><div><div class="meta-row__label">Penitipan</div><div class="meta-row__value">${report.dropoff === 'pos-satpam' ? 'Dititipkan di pos Satpam' : 'Tidak dititipkan di pos Satpam'}</div></div></div>` : ''}
          </dl>
        </section>
        <section class="card card--pad stack-sm">
          ${claim || '<p class="detail-note">Barang ini belum dapat diklaim.</p>'}
        </section>
        <p class="small muted">Verifikasi laporan dan keputusan klaim dilakukan Admin LoFo. Jangan mengirim data pribadi sensitif melalui deskripsi atau bukti klaim.</p>
      </div>
    </div>`;
  }

  async function load() {
    if (!/^[1-9]\d{0,9}$/.test(id ?? '')) {
      return showError('Barang tidak ditemukan', 'Tautan detail tidak memuat nomor barang yang valid.');
    }
    host.innerHTML = '<section class="card card--pad stack-sm"><p class="muted" role="status">Memuat detail barang…</p></section>';
    try {
      const response = await fetch(`/api/reports/${id}`, { headers: { Accept: 'application/json' } });
      const result = await response.json().catch(() => ({}));
      if (response.status === 404) {
        return showError('Barang tidak ditemukan', 'Barang ini belum terverifikasi, sudah tidak tersedia, atau tautannya salah.');
      }
      if (!response.ok || !result.report) throw new Error('Detail barang gagal dimuat.');
      render(result.report);
    } catch {
      showError('Gagal memuat detail barang', 'Periksa koneksi server lalu coba lagi.', true);
    }
  }

  load();
}());
