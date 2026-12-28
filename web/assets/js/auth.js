(function () {
  'use strict';

  const form = document.querySelector('form[data-auth]');
  if (!form) return;

  const mode = form.dataset.auth;
  const error = document.getElementById('auth-error');

  if (mode === 'login' && new URLSearchParams(window.location.search).get('error') === 'google') {
    error.textContent = 'Login dengan Google gagal. Coba lagi atau masuk dengan email.';
    error.hidden = false;
  }

  const googleLink = document.querySelector('a[href="/api/auth/google"]');
  if (googleLink) {
    const next = new URLSearchParams(window.location.search).get('next');
    if (next) googleLink.href = `/api/auth/google?next=${encodeURIComponent(next)}`;
  }
  const submit = form.querySelector('[type="submit"]');
  const label = submit.textContent;

  function show(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    show('');
    submit.disabled = true;
    submit.textContent = mode === 'login' ? 'Memeriksa…' : 'Mendaftarkan…';

    try {
      const body = Object.fromEntries(new FormData(form));
      body.remember = form.elements.remember?.checked === true;
      body.terms = form.elements.terms?.checked === true;
      if (mode === 'login') {
        body.captchaToken = form.querySelector('[name="cf-turnstile-response"]')?.value
          ?? document.querySelector('[name="cf-turnstile-response"]')?.value ?? '';
      }

      const response = await fetch(mode === 'login' ? '/api/login' : '/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result.error === 'string' ? result.error : 'Terjadi kesalahan. Coba lagi.');
      }
      const next = new URLSearchParams(window.location.search).get('next');
      const destination = next && /^\/(?!\/)[^\\]*$/.test(next) &&
        !['/masuk.html', '/daftar.html'].includes(next.split('?')[0])
        ? next
        : result.user?.role === 'admin' ? '/dashboard.html' : '/index.html';
      window.location.href = destination;
    } catch (problem) {
      show(problem instanceof TypeError ? 'Koneksi terputus. Coba lagi.' : problem.message);
      submit.disabled = false;
      submit.textContent = label;
    }
  });
}());
