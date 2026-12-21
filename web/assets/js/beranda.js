(async function () {
  'use strict';

  try {
    const response = await fetch('/api/reports');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { reports, authenticated } = await response.json();
    const format = new Intl.NumberFormat('id-ID');
    document.getElementById('stat-total').textContent = format.format(reports.length);
    if (!authenticated) {
      const note = document.getElementById('stats-note');
      note.textContent = 'Masuk untuk melihat rincian barang hilang dan temuan.';
      note.hidden = false;
      return;
    }
    document.getElementById('stat-found').textContent = format.format(reports.filter((item) => item.type === 'temuan').length);
    document.getElementById('stat-lost').textContent = format.format(reports.filter((item) => item.type === 'hilang').length);
  } catch {
    document.getElementById('stats-note').hidden = false;
  }
})();
