const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { extname, join } = require('node:path');
const mysql = require('mysql2/promise');
const { listOwnActivity, confirmReceived } = require('./activity.cjs');
const { handleAdmin } = require('./admin.cjs');
const { handleDonation } = require('./donations.cjs');
const { ClaimError, readClaimSubmission, saveClaim, purgeExpiredIdentity } = require('./claims.cjs');
const { getVerifiedReport, readReportPhoto, searchReports } = require('./reports.cjs');
const { categories, readSubmission, saveSubmission, SubmissionError } = require('./submission.cjs');
const {
  AuthError, authenticateUser, clearOauthCookie, clearSessionCookie, createSession, deleteSession,
  findOrCreateGoogleUser, oauthCookie, readOauthState, readSession, registerUser, sessionCookie,
  validateLogin, validateRegistration,
} = require('./auth.cjs');
const { createHash, randomBytes } = require('node:crypto');

const webRoot = join(__dirname, '..', 'web');
const pages = new Set([
  'index.html', 'cari.html', 'detail.html', 'masuk.html', 'daftar.html',
  'lapor-hilang.html', 'lapor-temuan.html', 'klaim.html', 'notifikasi.html', 'dashboard.html',
  'lapor.html', 'laporan-saya.html', 'tentang.html',
]);
const assets = new Set(['assets/css/style.css', 'assets/js/app.js', 'assets/js/auth.js', 'assets/js/cari.js', 'assets/js/beranda.js', 'assets/js/lapor.js', 'assets/js/detail.js', 'assets/js/klaim.js', 'assets/js/activity.js', 'assets/js/donasi.js', 'assets/img/qris-statis.png', 'assets/css/admin.css', 'assets/js/admin.js']);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
};
const protectedPages = new Map([
  ['dashboard.html', 'admin'],
  ['lapor.html', 'user'],
  ['lapor-hilang.html', 'user'],
  ['lapor-temuan.html', 'user'],
  ['klaim.html', 'user'],
  ['detail.html', 'user'],
  ['laporan-saya.html', 'user'],
  ['notifikasi.html', 'user'],
]);
const authPages = new Set(['masuk.html', 'daftar.html']);
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 10;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_LIMIT = 10;
const JSON_LIMIT = 16 * 1024;

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function redirect(response, location) {
  response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  response.end();
}

function requestIsSecure(request, trustProxy) {
  if (request.socket.encrypted) return true;
  return trustProxy && request.headers['x-forwarded-proto'] === 'https';
}

function trustedRequest(request, trustProxy) {
  const { origin, host, 'sec-fetch-site': site } = request.headers;
  const protocol = requestIsSecure(request, trustProxy) ? 'https' : 'http';
  return site !== 'cross-site' && (!origin || origin === `${protocol}://${host}`);
}

function clientAddress(request, trustProxy) {
  if (trustProxy) {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  }
  return request.socket.remoteAddress ?? '';
}

async function readJson(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw Object.assign(new Error('Gunakan format JSON.'), { status: 415 });
  }
  const parts = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > JSON_LIMIT) throw Object.assign(new Error('Data terlalu besar.'), { status: 413 });
    parts.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(parts, size).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Data tidak valid.'), { status: 400 });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Object.assign(new Error('Data tidak valid.'), { status: 400 });
  }
  return data;
}

function safeNextPath(value) {
  return typeof value === 'string' && /^\/(?!\/)[^\\]*$/.test(value) &&
    !['/masuk.html', '/daftar.html'].includes(value.split('?')[0]) ? value : null;
}

async function verifyTurnstile(token, secret, remoteip = '', fetchImpl = fetch) {
  if (typeof token !== 'string' || !token || token.length > 2048 || !secret) return false;
  try {
    const response = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, ...(remoteip ? { remoteip } : {}) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result?.success === true;
  } catch {
    return false;
  }
}

async function defaultGoogleExchange({ code, codeVerifier, redirectUri, clientId, clientSecret, fetchImpl = fetch }) {
  const tokenResponse = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) throw new Error('Token Google gagal ditukar.');
  const tokens = await tokenResponse.json();
  if (!tokens.access_token) throw new Error('Token Google tidak valid.');
  const userResponse = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!userResponse.ok) throw new Error('Profil Google gagal diambil.');
  const profile = await userResponse.json();
  return {
    sub: profile.sub,
    email: profile.email,
    email_verified: profile.email_verified === true || profile.email_verified === 'true',
    name: profile.name,
  };
}

function createLoFoServer({
  db,
  uploadsDir = join(__dirname, '..', 'uploads'),
  sessionReader = (request) => readSession(db, request),
  trustProxy = process.env.TRUST_PROXY === '1',
  googleConfig = (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
    ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
    : null,
  googleExchange = null,
  captchaSecret = process.env.TURNSTILE_SECRET_KEY ?? '',
  captchaSiteKey = process.env.TURNSTILE_SITE_KEY ?? '',
  captchaVerifier = null,
} = {}) {
  const verifyCaptcha = captchaVerifier
    ?? ((token, remoteip) => verifyTurnstile(token, captchaSecret, remoteip));
  const exchangeGoogle = googleExchange
    ?? ((args) => defaultGoogleExchange({ ...args, clientId: googleConfig.clientId, clientSecret: googleConfig.clientSecret }));
  let activeSubmissions = 0;
  const loginAttempts = new Map();
  const registrationAttempts = new Map();
  return createServer({ requestTimeout: 60000 }, async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');

    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      return sendJson(response, 400, { error: 'Alamat permintaan tidak valid.' });
    }

    if (url.pathname.startsWith('/api/admin/')) {
      return handleAdmin(request, response, url, { db, uploadsDir, sessionReader, trustProxy, trustedRequest, readJson, sendJson });
    }
    if (url.pathname === '/api/donations') {
      return handleDonation(request, response, url, { db, sessionReader, trustProxy, trustedRequest, readJson, sendJson });
    }

    if (url.pathname === '/api/auth/google' && request.method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      if (!googleConfig?.clientId) return redirect(response, '/masuk.html?error=google');
      const protocol = requestIsSecure(request, trustProxy) ? 'https' : 'http';
      const redirectUri = `${protocol}://${request.headers.host}/api/auth/google/callback`;
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const next = url.searchParams.get('next') ?? '';
      response.setHeader('Set-Cookie', oauthCookie(JSON.stringify({ state, verifier, next }), requestIsSecure(request, trustProxy)));
      const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authorize.search = new URLSearchParams({
        client_id: googleConfig.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      response.writeHead(302, { Location: authorize.toString(), 'Cache-Control': 'no-store' });
      return response.end();
    }

    if (url.pathname === '/api/auth/google/callback' && request.method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      const fail = () => redirect(response, '/masuk.html?error=google');
      const secure = requestIsSecure(request, trustProxy);
      const stored = readOauthState(request);
      const code = url.searchParams.get('code') ?? '';
      const state = url.searchParams.get('state') ?? '';
      if (!googleConfig?.clientId || !stored || !code || !state || state !== stored.state) {
        response.setHeader('Set-Cookie', clearOauthCookie(secure));
        return fail();
      }
      try {
        const protocol = secure ? 'https' : 'http';
        const redirectUri = `${protocol}://${request.headers.host}/api/auth/google/callback`;
        const profile = await exchangeGoogle({ code, codeVerifier: stored.verifier, redirectUri });
        if (!profile?.sub || !profile.email || profile.email_verified !== true) {
          response.setHeader('Set-Cookie', clearOauthCookie(secure));
          return fail();
        }
        const user = await findOrCreateGoogleUser(db, profile);
        const destination = safeNextPath(stored.next) ?? (user.role === 'admin' ? '/dashboard.html' : '/index.html');
        const { token, maxAge } = await createSession(db, user.id);
        response.setHeader('Set-Cookie', [clearOauthCookie(secure), sessionCookie(token, maxAge, secure)]);
        return redirect(response, destination);
      } catch (error) {
        console.error('LoFo Google:', error.code ?? error.message);
        response.setHeader('Set-Cookie', clearOauthCookie(secure));
        return fail();
      }
    }

    const isAuthRoute = ['/api/register', '/api/login', '/api/logout'].includes(url.pathname);
    if (isAuthRoute && request.method === 'POST') {
      response.setHeader('Cache-Control', 'no-store');
      if (!trustedRequest(request, trustProxy)) return sendJson(response, 403, { error: 'Permintaan ditolak.' });
      const secure = requestIsSecure(request, trustProxy);

      if (url.pathname === '/api/logout') {
        try {
          await deleteSession(db, request);
        } catch (error) {
          console.error('LoFo logout:', error.code ?? error.message);
        }
        response.setHeader('Set-Cookie', clearSessionCookie(secure));
        response.writeHead(204);
        return response.end();
      }

      try {
        const body = await readJson(request);

        if (url.pathname === '/api/register') {
          const address = clientAddress(request, trustProxy);
          const now = Date.now();
          const attempt = registrationAttempts.get(address);
          if (attempt && attempt.resetAt > now && attempt.count >= REGISTER_LIMIT) {
            response.setHeader('Retry-After', '3600');
            return sendJson(response, 429, { error: 'Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.' });
          }
          if (!attempt || attempt.resetAt <= now) registrationAttempts.set(address, { count: 1, resetAt: now + REGISTER_WINDOW_MS });
          else attempt.count++;

          const user = await registerUser(db, validateRegistration(body));
          const { token, maxAge } = await createSession(db, user.id);
          response.setHeader('Set-Cookie', sessionCookie(token, maxAge, secure));
          return sendJson(response, 201, { user });
        }

        const credentials = validateLogin(body);
        if (captchaSecret || captchaVerifier) {
          const captchaOk = body.captchaToken
            ? await verifyCaptcha(body.captchaToken, clientAddress(request, trustProxy))
            : false;
          if (!captchaOk) {
            return sendJson(response, 422, { error: 'Selesaikan captcha terlebih dahulu.' });
          }
        } else if (captchaSiteKey) {
          return sendJson(response, 503, { error: 'Captcha belum dikonfigurasi di server.' });
        }
        const key = `${clientAddress(request, trustProxy)}:${credentials.email}`;
        const now = Date.now();
        const record = loginAttempts.get(key);
        if (record && record.resetAt > now && record.count >= LOGIN_LIMIT) {
          response.setHeader('Retry-After', '900');
          return sendJson(response, 429, { error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
        }
        try {
          const user = await authenticateUser(db, credentials);
          loginAttempts.delete(key);
          const { token, maxAge } = await createSession(db, user.id, { remember: body.remember === true });
          response.setHeader('Set-Cookie', sessionCookie(token, maxAge, secure));
          return sendJson(response, 200, { user });
        } catch (error) {
          if (error instanceof AuthError && error.status === 401) {
            const current = loginAttempts.get(key);
            if (!current || current.resetAt <= now) loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
            else current.count++;
          }
          throw error;
        }
      } catch (error) {
        if (error instanceof AuthError || error.status) {
          return sendJson(response, error.status, { error: error.message });
        }
        console.error('LoFo auth:', error.code ?? error.message);
        return sendJson(response, 500, { error: 'Terjadi kesalahan pada server.' });
      }
    }

    if (url.pathname === '/api/reports' && request.method === 'POST') {
      response.setHeader('Cache-Control', 'no-store');
      const reject = (status, error) => {
        if (!request.readableEnded) response.setHeader('Connection', 'close');
        return sendJson(response, status, { error });
      };
      if (!trustedRequest(request, trustProxy)) {
        return reject(403, 'Kirim laporan dari halaman LoFo.');
      }
      let user;
      try {
        user = await sessionReader(request);
      } catch (error) {
        console.error('LoFo session:', error.code ?? error.message);
        return reject(500, 'Terjadi kesalahan pada server.');
      }
      if (!user) return reject(401, 'Masuk dulu untuk mengirim laporan.');
      if (activeSubmissions >= 4) {
        response.setHeader('Retry-After', '5');
        return reject(503, 'Server sedang sibuk. Tunggu beberapa detik lalu coba lagi.');
      }
      activeSubmissions++;
      try {
        const report = await saveSubmission(db, uploadsDir, await readSubmission(request), user.id);
        return sendJson(response, 201, { report });
      } catch (error) {
        if (error instanceof SubmissionError) return reject(error.status, error.message);
        console.error('LoFo submission:', error.code ?? error.message);
        return reject(500, 'Penyimpanan laporan belum dapat dikonfirmasi.');
      } finally {
        activeSubmissions--;
      }
    }
    if (url.pathname === '/api/claims' && request.method === 'POST') {
      response.setHeader('Cache-Control', 'no-store');
      const reject = (status, error) => {
        if (!request.readableEnded) response.setHeader('Connection', 'close');
        return sendJson(response, status, { error });
      };
      if (!trustedRequest(request, trustProxy)) {
        return reject(403, 'Ajukan klaim dari halaman LoFo.');
      }
      let user;
      try {
        user = await sessionReader(request);
      } catch (error) {
        console.error('LoFo session:', error.code ?? error.message);
        return reject(500, 'Terjadi kesalahan pada server.');
      }
      if (!user) return reject(401, 'Masuk dulu untuk mengajukan klaim.');
      if (activeSubmissions >= 4) {
        response.setHeader('Retry-After', '5');
        return reject(503, 'Server sedang sibuk. Tunggu beberapa detik lalu coba lagi.');
      }
      activeSubmissions++;
      try {
        const claim = await saveClaim(db, uploadsDir, await readClaimSubmission(request), user.id);
        return sendJson(response, 201, { claim });
      } catch (error) {
        if (error instanceof ClaimError) return reject(error.status, error.message);
        console.error('LoFo claim:', error.code ?? error.message);
        return reject(500, 'Penyimpanan klaim belum dapat dikonfirmasi.');
      } finally {
        activeSubmissions--;
      }
    }
    const receiptMatch = /^\/api\/me\/claims\/([1-9]\d{0,9})\/received$/.exec(url.pathname);
    if (receiptMatch) {
      response.setHeader('Cache-Control', 'no-store');
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return sendJson(response, 405, { error: 'Metode tidak didukung.' });
      }
      if (!trustedRequest(request, trustProxy)) return sendJson(response, 403, { error: 'Konfirmasi penerimaan dari halaman LoFo.' });
      try {
        const user = await sessionReader(request);
        if (!user) return sendJson(response, 401, { error: 'Belum masuk.' });
        const status = await confirmReceived(db, Number(receiptMatch[1]), user.id);
        if (status === 404) return sendJson(response, status, { error: 'Klaim tidak ditemukan.' });
        if (status === 409) return sendJson(response, status, { error: 'Konfirmasi hanya tersedia untuk klaim yang disetujui.' });
        return sendJson(response, 200, { received: true });
      } catch (error) {
        console.error('LoFo receipt:', error.code ?? error.message);
        return sendJson(response, 500, { error: 'Penerimaan belum dapat dikonfirmasi. Coba lagi.' });
      }
    }
    if (request.method !== 'GET') {
      response.setHeader('Allow', url.pathname === '/api/reports' || url.pathname === '/api/claims' ? 'GET, POST' : 'GET');
      return sendJson(response, 405, { error: 'Metode tidak didukung.' });
    }

    try {
      if (url.pathname === '/api/me/activity') {
        response.setHeader('Cache-Control', 'no-store');
        const user = await sessionReader(request);
        if (!user) return sendJson(response, 401, { error: 'Belum masuk.' });
        const activity = await listOwnActivity(db, user.id, url.searchParams);
        return activity
          ? sendJson(response, 200, activity)
          : sendJson(response, 400, { error: 'Filter riwayat tidak valid.' });
      }

      if (url.pathname === '/api/me') {
        response.setHeader('Cache-Control', 'no-store');
        const user = await sessionReader(request);
        if (!user) return sendJson(response, 401, { error: 'Belum masuk.' });
        return sendJson(response, 200, { user });
      }

      const reportMatch = /^\/api\/reports\/([1-9]\d{0,9})(?:\/photos\/([1-9]\d{0,9}))?$/.exec(url.pathname);
      if (reportMatch) {
        response.setHeader('Cache-Control', 'no-store');
        const user = await sessionReader(request);
        if (!user) return sendJson(response, 401, { error: 'Masuk dulu untuk melihat barang.' });
        const id = Number(reportMatch[1]);
        if (reportMatch[2]) {
          const image = await readReportPhoto(db, uploadsDir, id, Number(reportMatch[2]));
          if (!image) return sendJson(response, 404, { error: 'Foto tidak ditemukan.' });
          response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cross-Origin-Resource-Policy': 'same-origin' });
          return response.end(image);
        }
        const report = await getVerifiedReport(db, id, user.id);
        return report
          ? sendJson(response, 200, { report })
          : sendJson(response, 404, { error: 'Barang tidak ditemukan.' });
      }

      if (url.pathname === '/api/reports') {
        const { searchParams } = url;
        const q = (searchParams.get('q') ?? '').trim();
        const type = searchParams.get('type') ?? '';
        const category = searchParams.get('category') ?? '';
        const location = searchParams.get('location') ?? '';
        const sort = searchParams.get('sort') ?? 'newest';
        if (q.length > 100 || location.length > 100 ||
            !['', 'hilang', 'temuan'].includes(type) ||
            (category && !categories.includes(category)) ||
            !['newest', 'oldest'].includes(sort)) {
          return sendJson(response, 400, { error: 'Filter pencarian tidak valid.' });
        }
        response.setHeader('Cache-Control', 'no-store');
        const authenticated = Boolean(await sessionReader(request));
        if (!authenticated && (type || category || location)) {
          return sendJson(response, 403, { error: 'Masuk dulu untuk memakai filter lanjutan.' });
        }
        const reports = await searchReports(db, { q, type, category, location, sort }, authenticated);
        return sendJson(response, 200, { reports, authenticated });
      }

      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!pages.has(file) && !assets.has(file)) {
        return sendJson(response, 404, { error: 'Halaman tidak ditemukan.' });
      }

      if (pages.has(file) && protectedPages.has(file)) {
        response.setHeader('Cache-Control', 'no-store');
      }
      if (pages.has(file) && (protectedPages.has(file) || authPages.has(file))) {
        const user = await sessionReader(request);
        const next = url.searchParams.get('next');
        const safeNext = next && /^\/(?!\/)[^\\]*$/.test(next) &&
          !['/masuk.html', '/daftar.html'].includes(next.split('?')[0]) ? next : null;
        if (authPages.has(file)) {
          if (user) return redirect(response, safeNext ?? (user.role === 'admin' ? '/dashboard.html' : '/index.html'));
        } else if (!user) {
          return redirect(response, `/masuk.html?next=${encodeURIComponent(url.pathname + url.search)}`);
        } else if (protectedPages.get(file) === 'admin' && user.role !== 'admin') {
          return redirect(response, '/index.html');
        }
      }

      let body = await readFile(join(webRoot, file));
      if (file === 'masuk.html' && captchaSiteKey) {
        body = Buffer.from(body.toString('utf8').replace('__TURNSTILE_SITE_KEY__', captchaSiteKey));
      }
      response.writeHead(200, { 'Content-Type': contentTypes[extname(file)] });
      response.end(body);
    } catch (error) {
      if (error.code === 'ENOENT') return sendJson(response, 404, { error: 'Halaman tidak ditemukan.' });
      console.error('LoFo:', error.code ?? error.message);
      sendJson(response, 500, { error: 'Terjadi kesalahan pada server.' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST || '127.0.0.1';
  const db = mysql.createPool({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    database: process.env.DB_NAME ?? 'lofo',
    user: process.env.DB_USER ?? 'lofo_app',
    password: process.env.DB_PASSWORD ?? '',
    charset: 'utf8mb4_unicode_ci',
    connectionLimit: 5,
  });
  const server = createLoFoServer({ db });
  const purge = () => purgeExpiredIdentity(db).catch((error) => console.error('LoFo pembersihan identitas:', error.code ?? error.message));
  purge();
  const identityCleanup = setInterval(purge, 60 * 60 * 1000).unref();
  server.once('close', () => {
    clearInterval(identityCleanup);
    db.end().catch((error) => console.error('LoFo:', error.code ?? error.message));
  });
  server.listen(port, host, () => {
    const { address, port } = server.address();
    console.log(`LoFo berjalan di http://${address.includes(':') ? `[${address}]` : address}:${port}`);
  });
}

module.exports = { createLoFoServer };
