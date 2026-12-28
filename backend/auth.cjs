'use strict';

const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);

const SESSION_COOKIE = 'lofo_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validateRegistration({ name, email, password, terms } = {}) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length > 100) {
    throw new AuthError(422, 'Nama lengkap wajib diisi (maksimal 100 karakter).');
  }
  const cleanEmail = normalizeEmail(email);
  if (!EMAIL_PATTERN.test(cleanEmail) || cleanEmail.length > 254) {
    throw new AuthError(422, 'Masukkan alamat email yang valid.');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw new AuthError(422, 'Kata sandi harus 8–200 karakter.');
  }
  if (terms !== true && terms !== 'true' && terms !== 'on') {
    throw new AuthError(422, 'Kamu harus menyetujui syarat dan ketentuan.');
  }
  return { name: cleanName, email: cleanEmail, password };
}

function validateLogin({ email, password } = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!EMAIL_PATTERN.test(cleanEmail) || cleanEmail.length > 254 ||
      typeof password !== 'string' || !password || password.length > 200) {
    throw new AuthError(422, 'Email dan kata sandi wajib diisi.');
  }
  return { email: cleanEmail, password };
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || typeof password !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const derived = await scryptAsync(password, salt, 64);
  return timingSafeEqual(derived, expected);
}

async function registerUser(db, { name, email, password }) {
  const passwordHash = await hashPassword(password);
  try {
    const [result] = await db.execute(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email, passwordHash],
    );
    return { id: result.insertId, name, email, role: 'user' };
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new AuthError(409, 'Email sudah terdaftar. Silakan masuk.');
    }
    throw error;
  }
}

async function findOrCreateGoogleUser(db, { sub, email, name }) {
  const cleanEmail = normalizeEmail(email);
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : cleanEmail.split('@')[0].slice(0, 100);
  const [bySub] = await db.execute(
    "SELECT id, name, email, role, status FROM users WHERE google_sub = ?",
    [sub],
  );
  let user = bySub[0];
  if (!user) {
    const [byEmail] = await db.execute(
      "SELECT id, name, email, role, status, google_sub FROM users WHERE email = ?",
      [cleanEmail],
    );
    user = byEmail[0];
    if (user && !user.google_sub) {
      await db.execute('UPDATE users SET google_sub = ? WHERE id = ?', [sub, user.id]);
    }
  }
  if (!user) {
    try {
      const [result] = await db.execute(
        'INSERT INTO users (name, email, password_hash, google_sub) VALUES (?, ?, ?, ?)',
        [cleanName, cleanEmail, null, sub],
      );
      user = { id: result.insertId, name: cleanName, email: cleanEmail, role: 'user', status: 'active' };
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const [byEmail] = await db.execute(
        "SELECT id, name, email, role, status FROM users WHERE email = ?",
        [cleanEmail],
      );
      user = byEmail[0];
      if (user && !user.google_sub) {
        await db.execute('UPDATE users SET google_sub = ? WHERE id = ?', [sub, user.id]);
      }
    }
  }
  if (!user) throw new AuthError(401, 'Login Google gagal.');
  if (user.status === 'suspended') {
    throw new AuthError(403, 'Akun ini sedang dinonaktifkan. Hubungi Admin LoFo.');
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

async function authenticateUser(db, { email, password }) {
  const [rows] = await db.execute(
    'SELECT id, name, email, role, status, password_hash FROM users WHERE email = ?',
    [email],
  );
  const user = rows[0];
  const valid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!valid) throw new AuthError(401, 'Email atau kata sandi salah.');
  if (user.status === 'suspended') {
    throw new AuthError(403, 'Akun ini sedang dinonaktifkan. Hubungi Admin LoFo.');
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

function sessionId(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function createSession(db, userId, { remember = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  const ttl = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
  const expires = new Date(Date.now() + ttl);
  await db.execute(
    'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    [sessionId(token), userId, expires],
  );
  return { token, maxAge: remember ? Math.floor(ttl / 1000) : null };
}

function readCookie(request, name = SESSION_COOKIE) {
  const header = request?.headers?.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

async function readSession(db, request) {
  const token = readCookie(request);
  if (!token) return null;
  const [rows] = await db.execute(
    `SELECT u.id, u.name, u.email, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > NOW() AND u.status = 'active'`,
    [sessionId(token)],
  );
  return rows[0] ?? null;
}

async function deleteSession(db, request) {
  const token = readCookie(request);
  if (!token) return;
  await db.execute('DELETE FROM sessions WHERE id = ?', [sessionId(token)]);
}

function sessionCookie(token, maxAge, secure = false) {
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'HttpOnly', 'SameSite=Lax', 'Path=/'];
  if (secure) parts.push('Secure');
  if (maxAge) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

function clearSessionCookie(secure = false) {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;
}

const OAUTH_COOKIE = 'lofo_oauth';
const OAUTH_TTL_MS = 10 * 60 * 1000;

function oauthCookie(value, secure = false) {
  const encoded = encodeURIComponent(value);
  const parts = [`${OAUTH_COOKIE}=${encoded}`, 'HttpOnly', 'SameSite=Lax', 'Path=/api/auth/google', `Max-Age=${Math.floor(OAUTH_TTL_MS / 1000)}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearOauthCookie(secure = false) {
  return `${OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0${secure ? '; Secure' : ''}`;
}

function readOauthState(request) {
  const raw = readCookie(request, OAUTH_COOKIE);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data.state !== 'string' || typeof data.verifier !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

module.exports = {
  AuthError,
  SESSION_COOKIE,
  hashPassword,
  verifyPassword,
  validateRegistration,
  validateLogin,
  registerUser,
  authenticateUser,
  findOrCreateGoogleUser,
  OAUTH_COOKIE,
  oauthCookie,
  clearOauthCookie,
  readOauthState,
  createSession,
  readSession,
  deleteSession,
  sessionCookie,
  clearSessionCookie,
};
