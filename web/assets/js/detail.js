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

  function photoGallery(report) {
    const urls = report.photos.map(({ id: photoId }) => `/api/reports/${Number(report.id)}/photos/${Number(photoId)}`);
    if (!urls.length) {
      return `<div class="detail-photo__private">${icon('image')}<span>${report.status === 'claimed' ? 'Foto tidak lagi ditampilkan' : 'Tidak ada foto terlampir'}</span></div>`;
    }
    const multiple = urls.length > 1;
    return `<div class="detail-photo__track" ${multiple ? 'tabindex="0" role="group" aria-label="Foto barang, gunakan tombol panah untuk berpindah"' : ''}>
      ${urls.map((url, i) => `<div class="detail-photo__slide" ${i ? 'aria-hidden="true"' : ''}><img src="${url}" ${i ? 'loading="lazy"' : ''} draggable="false" alt="Foto barang ${i + 1}"></div>`).join('')}
    </div>${multiple ? `<div class="detail-photo__controls">
      <button class="btn btn--ghost" type="button" data-step="-1" aria-label="Foto sebelumnya" aria-disabled="true">${icon('chevron-right')}</button>
      <div class="detail-photo__thumbs">${urls.map((url, i) => `<button type="button" data-photo="${i}" aria-label="Tampilkan foto ${i + 1}" ${i === 0 ? 'aria-current="true"' : ''}><img src="${url}" alt="" draggable="false"></button>`).join('')}</div>
      <button class="btn btn--ghost" type="button" data-step="1" aria-label="Foto berikutnya" aria-disabled="false">${icon('chevron-right')}</button>
      <span class="small muted detail-photo__count" role="status">1 / ${urls.length}</span>
    </div>` : ''}`;
  }

  function bindGallery() {
    const gallery = host.querySelector('.detail-photo');
    gallery.querySelectorAll('img').forEach(img => {
      const unavailable = () => {
        const notice = document.createElement('span');
        notice.textContent = img.alt ? `${img.alt} tidak dapat dimuat.` : String(Number(img.parentElement.dataset.photo) + 1);
        img.replaceWith(notice);
      };
      img.addEventListener('error', unavailable, { once: true });
      if (img.complete && !img.naturalWidth) unavailable();
    });

    const track = gallery.querySelector('.detail-photo__track');
    const count = gallery.querySelector('.detail-photo__count');
    if (!count) return;
    const slides = [...track.children];
    const thumbs = [...gallery.querySelectorAll('[data-photo]')];
    const [previous, next] = gallery.querySelectorAll('[data-step]');
    let active = 0;
    const goTo = index => track.scrollTo({ left: Math.max(0, Math.min(index, slides.length - 1)) * track.clientWidth });
    track.addEventListener('scroll', () => {
      const index = Math.round(track.scrollLeft / track.clientWidth);
      if (index === active || !slides[index]) return;
      active = index;
      count.textContent = `${active + 1} / ${slides.length}`;
      thumbs.forEach((button, i) => {
        slides[i].setAttribute('aria-hidden', String(i !== active));
        if (i === active) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      });
      previous.setAttribute('aria-disabled', String(active === 0));
      next.setAttribute('aria-disabled', String(active === slides.length - 1));
    }, { passive: true });
    previous.addEventListener('click', () => goTo(active - 1));
    next.addEventListener('click', () => goTo(active + 1));
    thumbs.forEach((button, i) => button.addEventListener('click', () => goTo(i)));
    track.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      goTo(active + (event.key === 'ArrowLeft' ? -1 : 1));
    });
  }

  function render(report) {
    const isFound = report.type === 'temuan';
    const claimed = report.status === 'claimed';
    const claim = isFound && !claimed
      ? `<div class="detail-claim"><div><strong>Apakah ini barangmu?</strong><p class="small muted">Siapkan ciri barang yang tidak tampil di halaman ini sebagai bukti kepemilikan.</p></div><a class="btn btn--primary" href="klaim.html?id=${Number(report.id)}">Klaim Barang Ini</a></div>`
      : claimed
        ? `<p class="detail-note">${isFound ? 'Klaim barang ini sudah disetujui. Penerimaan barang dicatat terpisah di Riwayat Klaim.' : 'Penerimaan barang ini sudah dikonfirmasi.'}</p>`
        : report.canReportFound
          ? `<div class="detail-claim"><div><strong>Menemukan barang ini?</strong><p class="small muted">Kirim laporan temuan. Pemilik laporan hilang akan diberi tahu setelah Admin memverifikasi temuanmu.</p></div><a class="btn btn--primary" href="lapor-temuan.html?lostReportId=${Number(report.id)}">Saya Menemukan Barang Ini</a></div>`
          : '<p class="detail-note">Kalau ada temuan yang ditautkan ke laporan ini, pelapor akan diberi tahu setelah verifikasi Admin.</p>';

    host.innerHTML = `<div class="detail-layout">
      <section class="detail-photo" aria-label="Galeri foto barang">
        ${photoGallery(report)}
      </section>
      <div class="stack">
        <section class="card card--pad stack-sm">
          <div class="badges">${badge(isFound ? 'Barang temuan' : 'Barang hilang', isFound ? 'found' : 'lost')}${badge(claimed ? (isFound ? 'Sudah diklaim' : 'Sudah diterima') : 'Terverifikasi', claimed ? 'claimed' : 'soft')}</div>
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
          ${claim}
        </section>
        <p class="small muted">Verifikasi laporan dan keputusan klaim dilakukan Admin LoFo. Jangan tulis data pribadi pada deskripsi atau bukti kepemilikan.</p>
      </div>
    </div>`;
    bindGallery();
  }

  async function load() {
    if (!/^[1-9]\d{0,9}$/.test(id ?? '')) {
      return showError('Barang tidak ditemukan', 'Tautan detail tidak memuat nomor barang yang valid.');
    }
    host.innerHTML = '<section class="card card--pad stack-sm"><p class="muted" role="status">Memuat detail barang…</p></section>';
    try {
      const response = await fetch(`/api/reports/${id}`, { headers: { Accept: 'application/json' } });
      if (response.status === 401) {
        window.location.replace(`masuk.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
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
