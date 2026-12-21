(function () {
  'use strict';

  const history = document.querySelector('[data-history]');
  const message = history.querySelector('[data-history-message]');
  const list = history.querySelector('[data-history-items]');
  const pages = history.querySelector('[data-history-pages]');
  const params = new URLSearchParams(location.search);
  const view = history.dataset.history === 'updates' ? 'updates' : params.get('view') === 'claims' ? 'claims' : 'reports';
  const statusLabels = {
    pending: ['Menunggu Verifikasi', 'warn'], verified: ['Terverifikasi', 'found'],
    approved: ['Disetujui', 'found'], rejected: ['Ditolak', 'danger'], claimed: ['Sudah Diklaim', 'claimed'],
  };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function link(text, href) {
    const node = element('a', text, 'btn btn--ghost btn--sm');
    node.href = href;
    return node;
  }

  function historyUrl(target, page = 1) {
    if (target === 'updates') return `notifikasi.html?page=${page}`;
    return `laporan-saya.html?${new URLSearchParams({ view: target, page })}`;
  }

  function renderItem(item) {
    const isClaim = view === 'claims' || item.kind === 'claim';
    const isMatch = item.kind === 'match';
    const awaitingReceipt = view === 'claims' && item.status === 'approved' && !item.receivedAt;
    const [label, color] = item.status === 'claimed' && item.type === 'hilang'
      ? ['Sudah Diterima', 'found'] : statusLabels[item.status] ?? ['Status tidak diketahui', 'muted'];
    const card = element('article', '', 'card card--pad stack-sm activity-card');
    const meta = element('div', '', 'row wrap');
    meta.append(element('span', `${isClaim ? 'Klaim' : 'Laporan'} #${item.id}`, 'small muted'), element('span', label, `badge badge--${color}`));
    card.append(meta, element('h2', item.title));
    if (isMatch) card.append(element('p', 'Ada temuan yang mungkin cocok dengan laporan barang hilangmu.'));
    if (item.receivedAt) card.append(element('p', 'Pengembalian selesai', 'strong'));
    if (awaitingReceipt) {
      card.append(element('p', item.dropoff === 'pos-satpam'
        ? 'Barang dititipkan di pos Satpam.'
        : item.whatsapp ? 'Sepakati waktu dan tempat serah terima dengan penemu.' : 'Nomor WhatsApp penemu tidak tersedia.', 'muted'));
    }
    if (item.rejectionReason) card.append(element('p', `Alasan: ${item.rejectionReason}`));
    if (view === 'reports') {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(item.occurredAt) && !item.occurredAt.startsWith('0000') ? item.occurredAt : null;
      const details = [item.type === 'hilang' ? 'Hilang' : 'Temuan', item.location, date];
      card.append(element('p', details.filter(Boolean).join(' · '), 'muted'));
      if (item.dropoff === 'pos-satpam') card.append(element('p', 'Penitipan fisik: Pos Satpam', 'small muted'));
    }

    const actions = element('div', '', 'row wrap');
    if (isMatch) {
      actions.append(link('Lihat temuan', `detail.html?id=${Number(item.id)}`));
    } else if (view === 'updates') {
      actions.append(link(isClaim ? 'Lihat riwayat klaim' : 'Lihat laporan saya', historyUrl(isClaim ? 'claims' : 'reports')));
    } else if (isClaim || ['verified', 'claimed'].includes(item.status)) {
      actions.append(link('Lihat detail barang', `detail.html?id=${Number(isClaim ? item.reportId : item.id)}`));
    }
    if (awaitingReceipt) {
      if (/^62[1-9]\d{7,12}$/.test(item.whatsapp ?? '')) {
        const whatsapp = link('Hubungi via WhatsApp', `https://wa.me/${item.whatsapp}`);
        whatsapp.target = '_blank';
        whatsapp.rel = 'noopener noreferrer';
        actions.append(whatsapp);
      }
      const button = element('button', 'Barang Sudah Diterima', 'btn btn--primary btn--sm');
      const feedback = element('p', '', 'small');
      feedback.setAttribute('role', 'status');
      button.type = 'button';
      button.addEventListener('click', async () => {
        if (!window.confirm('Konfirmasi hanya jika barang sudah kamu terima. Lanjutkan?')) return;
        button.disabled = true;
        feedback.textContent = '';
        try {
          const response = await fetch(`/api/me/claims/${Number(item.id)}/received`, { method: 'POST' });
          if (!response.ok) throw new Error();
          const updated = renderItem({ ...item, whatsapp: null, receivedAt: true });
          card.replaceWith(updated);
          const heading = updated.querySelector('h2');
          heading.tabIndex = -1;
          heading.focus();
        } catch {
          feedback.textContent = 'Penerimaan belum dapat dikonfirmasi. Coba lagi.';
          button.disabled = false;
        }
      });
      actions.append(button, feedback);
    }
    if (actions.childElementCount) card.append(actions);
    return card;
  }

  const active = document.querySelector(`[data-history-view="${view}"]`);
  if (active) {
    active.classList.replace('btn--ghost', 'btn--primary');
    active.setAttribute('aria-current', 'page');
  }

  async function load() {
    try {
      const requestedPage = params.get('page');
      const page = /^[1-9]\d{0,5}$/.test(requestedPage) && Number(requestedPage) <= 100000 ? requestedPage : '1';
      const response = await fetch(`/api/me/activity?${new URLSearchParams({ view, page })}`);
      if (response.status === 401) {
        location.replace(`masuk.html?${new URLSearchParams({ next: location.pathname + location.search })}`);
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      const empty = { reports: 'Belum ada laporan.', claims: 'Belum ada klaim.', updates: 'Belum ada pembaruan.' };
      message.textContent = data.items.length ? `Halaman ${data.page}` : empty[view];
      list.replaceChildren(...data.items.map(renderItem));
      if (!data.items.length && data.page === 1 && view !== 'updates') {
        list.append(link(view === 'claims' ? 'Cari Barang' : 'Buat laporan', view === 'claims' ? 'cari.html' : 'lapor.html'));
      }
      if (data.page > 1) pages.append(link('Sebelumnya', historyUrl(view, data.page - 1)));
      if (data.hasNext && data.page < 100000) pages.append(link('Berikutnya', historyUrl(view, data.page + 1)));
    } catch {
      message.textContent = 'Data belum bisa dimuat. Coba lagi.';
      const retry = element('button', 'Coba lagi', 'btn btn--ghost btn--sm');
      retry.type = 'button';
      retry.addEventListener('click', () => {
        retry.remove();
        message.textContent = 'Memuat ulang…';
        load();
      });
      list.replaceChildren(retry);
    }
  }

  load();
})();
