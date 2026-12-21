(function () {
  'use strict';

  const presets = [5000, 10000, 25000, 50000];
  const rupiah = (value) => `Rp${value.toLocaleString('id-ID')}`;

  function show(container, { contextType, contextId }) {
    if (!container || container.dataset.donasiBound) return;
    container.dataset.donasiBound = '1';
    container.innerHTML = `
      <section class="donasi-panel" aria-label="Donasi sukarela untuk LoFo">
        <div class="donasi-scan">
          <h3 tabindex="-1">Dukung LoFo secara sukarela</h3>
          <p class="small muted">Donasi sepenuhnya opsional dan tidak memengaruhi verifikasi laporan atau klaimmu.</p>
          <div class="donasi-amounts" role="group" aria-label="Pilih nominal donasi">
            ${presets.map((amount) => `<button type="button" class="btn btn--ghost donasi-chip" data-amount="${amount}" aria-pressed="false">${rupiah(amount)}</button>`).join('')}
          </div>
          <label class="body-sm" for="donasi-nominal">Nominal lain (opsional)</label>
          <input class="input donasi-nominal" id="donasi-nominal" type="number" min="1000" max="10000000" step="1000" inputmode="numeric" placeholder="Contoh: 15000">
          <img class="donasi-qris" src="assets/img/qris-statis.png" alt="Kode QRIS donasi LoFo" width="220" height="220">
          <p class="small muted">Pindai QRIS dengan aplikasi pembayaranmu, lalu masukkan nominal yang sama di aplikasi tersebut.</p>
          <p class="report-error donasi-error" role="alert" hidden></p>
          <div class="row wrap">
            <button type="button" class="btn btn--primary" data-action="done">Sudah donasi</button>
            <button type="button" class="btn btn--ghost" data-action="skip">Lewati</button>
          </div>
        </div>
        <div class="donasi-thanks" hidden>
          <h3 tabindex="-1">Terima kasih atas dukunganmu</h3>
          <p class="donasi-thanks-text small muted">Dukunganmu membantu LoFo tetap berjalan untuk sivitas Politeknik Negeri Padang.</p>
          <p class="small muted donasi-thanks-note" hidden>Donasimu sudah lewat QRIS, tetapi catatannya belum tersimpan di sistem. Tidak perlu mengirim ulang.</p>
        </div>
      </section>`;

    const scan = container.querySelector('.donasi-scan');
    const thanks = container.querySelector('.donasi-thanks');
    const input = container.querySelector('.donasi-nominal');
    const errorBox = container.querySelector('.donasi-error');
    const doneButton = container.querySelector('[data-action="done"]');
    const skipButton = container.querySelector('[data-action="skip"]');
    const chips = [...container.querySelectorAll('.donasi-chip')];

    function finish(text, recordFailed = false) {
      container.querySelector('.donasi-thanks-text').textContent = text;
      container.querySelector('.donasi-thanks-note').hidden = !recordFailed;
      scan.hidden = true;
      thanks.hidden = false;
      thanks.querySelector('h3').focus();
    }

    chips.forEach((chip) => chip.addEventListener('click', () => {
      chips.forEach((other) => other.setAttribute('aria-pressed', String(other === chip)));
      input.value = chip.dataset.amount;
      errorBox.hidden = true;
    }));
    input.addEventListener('input', () => {
      chips.forEach((chip) => chip.setAttribute('aria-pressed', 'false'));
      errorBox.hidden = true;
    });

    skipButton.addEventListener('click', () => {
      finish('Tidak apa-apa — terima kasih sudah menggunakan LoFo.');
    });

    doneButton.addEventListener('click', async () => {
      const raw = input.value.trim();
      const amount = raw === '' ? null : Number(raw);
      if (amount !== null && (!Number.isInteger(amount) || amount < 1000 || amount > 10000000)) {
        errorBox.textContent = 'Nominal donasi minimal Rp1.000 dan maksimal Rp10.000.000, atau kosongkan nominalnya.';
        errorBox.hidden = false;
        input.focus();
        return;
      }
      doneButton.disabled = skipButton.disabled = true;
      let recorded = true;
      try {
        const response = await fetch('/api/donations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contextType, contextId, amount }),
        });
        recorded = response.ok;
      } catch {
        recorded = false;
      }
      finish('Dukunganmu membantu LoFo tetap berjalan untuk sivitas Politeknik Negeri Padang.', !recorded);
    });

    scan.querySelector('h3').focus();
  }

  window.LoFoDonasi = { show };
}());
