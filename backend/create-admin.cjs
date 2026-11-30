'use strict';

const mysql = require('mysql2/promise');
const { hashPassword, validateRegistration } = require('./auth.cjs');

async function main() {
  const [email, password, ...nameParts] = process.argv.slice(2);
  const name = nameParts.join(' ').trim();

  if (!email || !password || !name) {
    console.error('Pemakaian: npm run create-admin -- <email> <password> <nama>');
    process.exitCode = 1;
    return;
  }

  let data;
  try {
    data = validateRegistration({ name, email, password, terms: true });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const db = await mysql.createConnection({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    database: process.env.DB_NAME ?? 'lofo',
    user: process.env.DB_USER ?? 'lofo_app',
    password: process.env.DB_PASSWORD ?? '',
    charset: 'utf8mb4_unicode_ci',
  });

  try {
    const passwordHash = await hashPassword(data.password);
    await db.execute(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')",
      [data.name, data.email, passwordHash],
    );
    console.log(`Admin ${data.email} berhasil dibuat.`);
  } catch (error) {
    console.error(error.code === 'ER_DUP_ENTRY' ? 'Email sudah terdaftar.' : `Gagal membuat admin: ${error.code ?? error.message}`);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(`Gagal membuat admin: ${error.code ?? error.message}`);
  process.exitCode = 1;
});
