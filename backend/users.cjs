'use strict';

const pageSize = 25;
const roles = ['', 'user', 'admin'];
const statuses = ['', 'active', 'suspended'];

class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function userId(value) {
  return /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295 ? Number(value) : null;
}

function parsePage(query) {
  const q = (query.get('q') ?? '').trim();
  const role = query.get('role') ?? '';
  const status = query.get('status') ?? '';
  const rawPage = query.get('page') ?? '1';
  const page = Number(rawPage);
  if (q.length > 100 || !roles.includes(role) || !statuses.includes(status) ||
      !/^[1-9]\d{0,5}$/.test(rawPage) || page > 100000) return null;
  return { q, role, status, page };
}

async function adminListUsers(db, query) {
  const options = parsePage(query);
  if (!options) return null;
  const [rows] = await db.execute(`
    SELECT u.id, u.name, u.email, u.role, u.status,
      DATE_FORMAT(u.created_at, '%Y-%m-%d') AS createdAt,
      (SELECT COUNT(*) FROM reports r WHERE r.user_id = u.id) AS reportCount
    FROM users u
    WHERE (? = '' OR INSTR(LOWER(CONCAT_WS(' ', u.name, u.email)), LOWER(?)) > 0 OR u.id = ?)
      AND (? = '' OR u.role = ?)
      AND (? = '' OR u.status = ?)
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT ? OFFSET ?
  `, [
    options.q, options.q, userId(options.q.replace(/^#/, '')),
    options.role, options.role, options.status, options.status,
    pageSize + 1, (options.page - 1) * pageSize,
  ]);
  return {
    users: rows.slice(0, pageSize),
    page: options.page,
    hasNext: rows.length > pageSize,
  };
}

async function setUserStatus(db, id, status, adminId) {
  if (!['active', 'suspended'].includes(status)) {
    throw new UserError(422, 'Status pengguna tidak valid.');
  }
  if (id === adminId) {
    throw new UserError(409, 'Tidak dapat mengubah status akun sendiri.');
  }
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, role, status FROM users WHERE id = ? FOR UPDATE',
      [id],
    );
    const user = rows[0];
    if (!user) throw new UserError(404, 'Pengguna tidak ditemukan.');
    if (user.status === status) {
      await connection.commit();
      return { user: { id, status } };
    }
    if (status === 'suspended' && user.role === 'admin') {
      const [admins] = await connection.execute(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?",
        [id],
      );
      if (!admins[0].count) {
        throw new UserError(409, 'Minimal satu admin aktif harus tetap tersedia.');
      }
    }
    await connection.execute('UPDATE users SET status = ? WHERE id = ?', [status, id]);
    if (status === 'suspended') {
      await connection.execute('DELETE FROM sessions WHERE user_id = ?', [id]);
    }
    await connection.commit();
    return { user: { id, status } };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      connection.destroy();
      console.error('LoFo user rollback:', rollbackError.code ?? rollbackError.message);
    }
    if (error instanceof UserError) throw error;
    console.error('LoFo user:', error.code ?? error.message);
    throw new UserError(500, 'Perubahan status pengguna belum dapat dikonfirmasi.');
  } finally {
    connection.release();
  }
}

module.exports = { UserError, userId, adminListUsers, setUserStatus };
