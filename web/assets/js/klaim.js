(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const target = byId('claim-target');
  const form = byId('claim-form');
  const proof = byId('proof');
  const photoInput = byId('claim-photo-input');
  const photoList = byId('claim-photo-list');
  const photoHint = byId('claim-photo-hint');
  const photoLabel = byId('claim-photo-label');
  const submit = form.querySelector('[type="submit"]');
  const submitLabel = byId('claim-submit-label');
  const errorBox = byId('claim-error');
  const id = new URLSearchParams(window.location.search).get('id');
  const categories = {
    elektronik: 'Elektronik', dompet: 'Dompet & Tas', kunci: 'Kunci',
    dokumen: 'Dokumen', pakaian: 'Pakaian', lainnya: 'Lainnya',
  };
  const dateFormat = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const icon = (name) => window.LoFo?.icon(name) ?? '';
  const detailUrl = `detail.html?id=${encodeURIComponent(id ?? '')}`;
  let photoUrl;
  let busy = false;

  byId('claim-back').href = detailUrl;
  byId('claim-cancel').href = detailUrl;
  byId('claim-success-detail-link').href = detailUrl;

  function message(text = '') {
    errorBox.textContent = text;
    errorBox.hidden = !text;
  }

  function date(value) {
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
      ? dateFormat.format(parsed)
      : 'Tanggal tidak tersedia';
  }

  function showUnavailable(title, text) {
    target.innerHTML = `<h2 class="claim-target__title">${escape(title)}</h2><p class="muted">${escape(text)}</p><a class="btn btn--primary" href="cari.html">Kembali ke Cari Barang</a>`;
    form.hidden = true;
  }

  function renderTarget(report) {
    target.innerHTML = `<div class="badges"><span class="badge badge--${report.type === 'temuan' ? 'found' : 'lost'}"><span class="badge__dot"></span>${report.type === 'temuan' ? 'Temuan' : 'Hilang'}</span><span class="badge badge--soft">Terverifikasi</span></div>
      <h2 class="claim-target__title">${escape(report.title)}</h2>
      <p class="small muted claim-target__meta">${escape(categories[report.category] ?? 'Lainnya')} · ${escape(report.location)} · ${escape(date(report.occurredAt))}</p>
      <p class="small muted">Pastikan barang ini benar milikmu. Klaim palsu dapat merugikan pemilik asli.</p>`;
    byId('claim-report-id').value = String(report.id);
    form.hidden = false;
  }

  function clearPhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = undefined;
    photoInput.value = '';
    photoList.replaceChildren();
    photoList.hidden = true;
    photoLabel.textContent = 'Pilih foto';
    photoHint.textContent = 'Belum ada foto dipilih.';
  }

  function renderPhoto(file) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(file);
    const item = document.createElement('li');
    const image = document.createElement('img');
    image.src = photoUrl;
    image.alt = 'Pratinjau foto bukti';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn--ghost';
    remove.textContent = 'Hapus foto';
    remove.addEventListener('click', () => {
      clearPhoto();
      byId('claim-pick-photo').focus();
    });
    item.append(image, remove);
    photoList.replaceChildren(item);
    photoList.hidden = false;
    photoLabel.textContent = 'Ganti foto';
    photoHint.textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`;
  }

  function selectPhoto() {
    const file = photoInput.files?.[0];
    if (!file) return clearPhoto();
    if (file.size > 5 * 1024 * 1024) {
      clearPhoto();
      return message('Ukuran foto maksimal 5 MB. Pilih foto yang lebih kecil.');
    }
    if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      clearPhoto();
      return message('Pilih foto JPG, PNG, atau WebP.');
    }
    message();
    renderPhoto(file);
  }

  function updateCount() {
    byId('proof-count').textContent = `${proof.value.length} / 2000`;
  }

  async function submitClaim(event) {
    event.preventDefault();
    if (busy || form.hidden) return;
    message();
    const value = proof.value.trim();
    if (value.length < 20) {
      message('Bukti kepemilikan minimal 20 karakter. Jelaskan ciri barang lebih lengkap.');
      proof.focus();
      return;
    }
    if (value.length > 2000) {
      message('Bukti kepemilikan maksimal 2000 karakter.');
      proof.focus();
      return;
    }

    busy = true;
    const body = new FormData(form);
    if (!photoInput.files?.length) body.delete('photo');
    const controls = [...form.querySelectorAll('input, textarea, select, button')];
    controls.forEach((control) => { control.disabled = true; });
    submitLabel.textContent = 'Mengirim…';
    form.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(form.action, { method: 'POST', body });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) {
        message('Sesi kamu berakhir. Mengalihkan ke halaman masuk…');
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.setTimeout(() => { window.location.href = `masuk.html?next=${next}`; }, 1000);
        return;
      }
      if (response.status !== 201 || !Number.isInteger(result.claim?.id) || result.claim?.status !== 'pending') {
        throw new Error(typeof result.error === 'string' ? result.error : 'Klaim belum dapat dikirim. Coba lagi.');
      }
      clearPhoto();
      byId('claim-identity').value = '';
      form.hidden = true;
      byId('claim-success-detail').textContent = `Nomor klaim: #${result.claim.id}. Simpan nomor ini sebagai referensi.`;
      byId('claim-success').hidden = false;
      window.LoFoDonasi?.show(byId('donasi-klaim'), { contextType: 'claim', contextId: result.claim.id });
      byId('claim-success-title').focus();
    } catch (error) {
      const text = error instanceof TypeError
        ? 'Koneksi terputus. Klaim belum dapat dikonfirmasi. Coba lagi.'
        : error.message;
      message(text);
    } finally {
      busy = false;
      controls.forEach((control) => { control.disabled = false; });
      form.removeAttribute('aria-busy');
      submitLabel.textContent = 'Kirim Klaim';
    }
  }

  if (!/^[1-9]\d{0,9}$/.test(id ?? '')) {
    showUnavailable('Barang tidak ditemukan', 'Tautan klaim tidak memuat nomor barang yang valid.');
    return;
  }

  byId('claim-pick-photo').addEventListener('click', () => photoInput.click());
  photoInput.addEventListener('change', selectPhoto);
  proof.addEventListener('input', updateCount);
  form.addEventListener('submit', submitClaim);
  updateCount();

  (async () => {
    try {
      const response = await fetch(`/api/reports/${id}`, { headers: { Accept: 'application/json' } });
      const result = await response.json().catch(() => ({}));
      if (response.status === 404) {
        return showUnavailable('Barang tidak ditemukan', 'Barang ini belum terverifikasi atau sudah tidak tersedia.');
      }
      if (!response.ok || !result.report) throw new Error('Detail barang gagal dimuat.');
      const report = result.report;
      if (report.type !== 'temuan') {
        return showUnavailable('Barang ini bukan temuan', 'Klaim hanya dapat diajukan untuk laporan barang temuan.');
      }
      if (report.status !== 'verified') {
        return showUnavailable('Barang sudah tidak dapat diklaim', 'Barang ini sudah diklaim atau statusnya berubah. Lihat kembali detail barang.');
      }
      renderTarget(report);
    } catch {
      showUnavailable('Gagal memuat barang', 'Periksa koneksi server lalu muat ulang halaman ini.');
    }
  })();
}());
