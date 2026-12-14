const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { categories: builtInCategories } = require('./submission.cjs');
const {
  ClaimError, adminClaimDetail, adminListClaims, adminReadProof, decideClaim,
} = require('./claims.cjs');
const { UserError, adminListUsers, setUserStatus } = require('./users.cjs');

const reportColumns = `r.id, r.title, r.type, r.category, r.location, r.status,
  DATE_FORMAT(r.occurred_at, '%Y-%m-%d') AS occurredAt, u.name AS reporterName`;
const reportSource = 'FROM reports r LEFT JOIN users u ON u.id = r.user_id';
const recentFirst = 'ORDER BY r.occurred_at DESC, r.id DESC';
const statuses = ['pending', 'verified', 'rejected', 'claimed'];
const actions = ['approve', 'reject'];
const pageSize = 25;

async function dashboard(db) {
  const [[counts], [trend], [categories], [recentReports], [claimCounts], [activeUsers]] = await Promise.all([
    db.execute('SELECT status, COUNT(*) AS count FROM reports GROUP BY status'),
    db.execute(`SELECT DATE_FORMAT(days.day, '%Y-%m-%d') AS date, COUNT(r.id) AS count
      FROM (SELECT CURRENT_DATE - INTERVAL n DAY AS day FROM (
        SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
      ) offsets) days
      LEFT JOIN reports r ON r.occurred_at = days.day
      GROUP BY days.day ORDER BY days.day`),
    db.execute('SELECT category, COUNT(*) AS count FROM reports GROUP BY category ORDER BY count DESC, category'),
    db.execute(`SELECT ${reportColumns} ${reportSource} WHERE r.status = 'pending' ${recentFirst} LIMIT 5`),
    db.execute('SELECT status, COUNT(*) AS count FROM claims GROUP BY status'),
    db.execute("SELECT COUNT(*) AS count FROM users WHERE status = 'active'"),
  ]);
  const byStatus = new Map(counts.map(row => [row.status, row.count]));
  const byClaimStatus = new Map(claimCounts.map(row => [row.status, row.count]));
  return {
    stats: {
      totalReports: counts.reduce((sum, row) => sum + row.count, 0),
      pendingReports: byStatus.get('pending') ?? 0,
      verifiedReports: byStatus.get('verified') ?? 0,
      rejectedReports: byStatus.get('rejected') ?? 0,
      pendingClaims: byClaimStatus.get('pending') ?? 0,
      activeUsers: activeUsers[0].count,
    },
    trend, categories, recentReports,
  };
}

function reportId(value) {
  return /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295 ? Number(value) : null;
}

function pageNumber(params) {
  const raw = params.get('page') ?? '1';
  return /^[1-9]\d{0,5}$/.test(raw) && Number(raw) <= 100000 ? Number(raw) : null;
}

async function listCategories(db) {
  const [rows] = await db.execute(`SELECT category, status, COUNT(*) AS count
    FROM reports GROUP BY category, status ORDER BY category`);
  const emptyCategory = category => ({ category, total: 0, pending: 0, verified: 0, rejected: 0, claimed: 0 });
  const counts = new Map(builtInCategories.map(category => [category, emptyCategory(category)]));
  for (const row of rows) {
    const category = row.category.toLowerCase();
    if (!counts.has(category)) counts.set(category, emptyCategory(row.category));
    const count = counts.get(category);
    count[row.status] += Number(row.count);
    count.total += Number(row.count);
  }
  return { categories: [...counts.values()] };
}

async function listActivity(db, params) {
  const action = params.get('action') ?? '';
  const page = pageNumber(params);
  if ((action && !actions.includes(action)) || !page) return null;
  const [rows] = await db.execute(`SELECT id, admin_name AS adminName, report_id AS reportId,
    report_title AS reportTitle, action, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
    FROM admin_activity_log ${action ? 'WHERE action = ?' : ''} ORDER BY id DESC LIMIT ? OFFSET ?`,
  [...(action ? [action] : []), pageSize + 1, (page - 1) * pageSize]);
  return { entries: rows.slice(0, pageSize), page, hasNext: rows.length > pageSize };
}

async function listReports(db, params) {
  const status = params.get('status') ?? 'pending';
  const type = params.get('type') ?? '';
  const category = params.get('category') ?? '';
  const q = (params.get('q') ?? '').trim();
  const page = pageNumber(params);
  if (!statuses.includes(status) || !['', 'hilang', 'temuan'].includes(type) ||
      q.length > 100 || category.length > 50 || !page) return null;
  const [rows] = await db.execute(`SELECT ${reportColumns} ${reportSource}
    WHERE r.status = ? AND (? = '' OR r.type = ?)
      AND (? = '' OR r.category = ?)
      AND (? = '' OR INSTR(LOWER(r.title), LOWER(?)) > 0 OR r.id = ?)
    ${recentFirst} LIMIT ? OFFSET ?`,
  [status, type, type, category, category, q, q, reportId(q.replace(/^#/, '')), pageSize + 1, (page - 1) * pageSize]);
  return { reports: rows.slice(0, pageSize), page, hasNext: rows.length > pageSize };
}

async function detail(db, id) {
  const [[report]] = await db.execute(`SELECT ${reportColumns}, r.description, r.dropoff,
    r.rejection_reason AS rejectionReason ${reportSource} WHERE r.id = ?`, [id]);
  if (!report) return null;
  const [photos] = await db.execute('SELECT id FROM report_photos WHERE report_id = ? ORDER BY id', [id]);
  return { ...report, photos: photos.map(photo => ({ id: photo.id, url: `/api/admin/reports/${id}/photos/${photo.id}` })) };
}

async function readPhoto(db, uploadsDir, id, photoId) {
  const [[photo]] = await db.execute('SELECT storage_key FROM report_photos WHERE report_id = ? AND id = ?', [id, photoId]);
  if (!photo || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(photo.storage_key)) return null;
  try {
    return await readFile(join(uploadsDir, photo.storage_key));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function decide(db, id, action, reason, user) {
  const status = action === 'approve' ? 'verified' : 'rejected';
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(`UPDATE reports SET status = ?, rejection_reason = ?
      WHERE id = ? AND status = 'pending'`, [status, reason, id]);
    if (result.affectedRows !== 1) {
      const [[report]] = await conn.execute('SELECT id FROM reports WHERE id = ?', [id]);
      await conn.rollback();
      return report ? 409 : 404;
    }
    await conn.execute(`INSERT INTO admin_activity_log (admin_id, admin_name, report_id, report_title, action, created_at)
      SELECT ?, ?, id, title, ?, UTC_TIMESTAMP() FROM reports WHERE id = ?`, [user.id, user.name, action, id]);
    await conn.commit();
    return 200;
  } catch (error) {
    try { await conn.rollback(); } catch { conn.destroy(); }
    throw error;
  } finally {
    conn.release();
  }
}

function sendImage(response, image) {
  response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cross-Origin-Resource-Policy': 'same-origin' });
  return response.end(image);
}

async function handleAdmin(request, response, url, { db, uploadsDir, sessionReader, trustProxy, trustedRequest, readJson, sendJson }) {
  response.setHeader('Cache-Control', 'no-store');
  const fail = (status, error) => sendJson(response, status, { error });
  const notFound = () => fail(404, 'Data tidak ditemukan.');
  try {
    const user = await sessionReader(request);
    if (!user) return fail(401, 'Masuk dulu untuk membuka halaman Admin.');
    if (user.role !== 'admin') return fail(403, 'Akses khusus Admin.');
    const reportMatch = /^\/api\/admin\/reports\/([^/]+)(?:(\/decision)|\/photos\/([^/]+))?$/.exec(url.pathname);
    const claimMatch = /^\/api\/admin\/claims\/([^/]+)(?:\/(decision|photo))?$/.exec(url.pathname);
    const userMatch = /^\/api\/admin\/users\/([^/]+)\/status$/.exec(url.pathname);
    const isDashboard = url.pathname === '/api/admin/dashboard';
    const isCategories = url.pathname === '/api/admin/categories';
    const isActivity = url.pathname === '/api/admin/activity-log';
    const isReportList = url.pathname === '/api/admin/reports';
    const isClaimList = url.pathname === '/api/admin/claims';
    const isUserList = url.pathname === '/api/admin/users';
    if (!reportMatch && !claimMatch && !userMatch && !isDashboard && !isCategories &&
        !isActivity && !isReportList && !isClaimList && !isUserList) {
      return notFound();
    }

    const allowed = reportMatch?.[2] || claimMatch?.[2] === 'decision' || userMatch ? 'POST' : 'GET';
    if (request.method !== allowed) {
      response.setHeader('Allow', allowed);
      return fail(405, 'Metode tidak didukung.');
    }
    if (isDashboard) return sendJson(response, 200, await dashboard(db));
    if (isCategories) return sendJson(response, 200, await listCategories(db));
    if (isActivity) {
      const result = await listActivity(db, url.searchParams);
      return result ? sendJson(response, 200, result) : fail(400, 'Filter aktivitas tidak valid.');
    }
    if (isReportList) {
      const result = await listReports(db, url.searchParams);
      return result ? sendJson(response, 200, result) : fail(400, 'Filter antrean tidak valid.');
    }
    if (isClaimList) {
      const result = await adminListClaims(db, url.searchParams);
      return result ? sendJson(response, 200, result) : fail(400, 'Filter klaim tidak valid.');
    }
    if (isUserList) {
      const result = await adminListUsers(db, url.searchParams);
      return result ? sendJson(response, 200, result) : fail(400, 'Filter pengguna tidak valid.');
    }

    if (userMatch) {
      if (!trustedRequest(request, trustProxy)) return fail(403, 'Ambil keputusan dari halaman LoFo.');
      const id = reportId(userMatch[1]);
      if (!id) return notFound();
      let data;
      try { data = await readJson(request); } catch (error) {
        if (error.status) return fail(error.status, error.message);
        throw error;
      }
      if (!['active', 'suspended'].includes(data.status)) return fail(422, 'Status pengguna tidak valid.');
      const result = await setUserStatus(db, id, data.status, user.id);
      return sendJson(response, 200, result);
    }

    if (claimMatch) {
      const id = reportId(claimMatch[1]);
      if (!id) return notFound();
      if (claimMatch[2] === 'photo') {
        const photo = await adminReadProof(db, uploadsDir, id);
        return photo ? sendImage(response, photo) : notFound();
      }
      if (claimMatch[2] === 'decision') {
        if (!trustedRequest(request, trustProxy)) return fail(403, 'Ambil keputusan dari halaman LoFo.');
        let data;
        try { data = await readJson(request); } catch (error) {
          if (error.status) return fail(error.status, error.message);
          throw error;
        }
        if (!['approve', 'reject'].includes(data.decision)) return fail(422, 'Keputusan tidak valid.');
        const reason = data.decision === 'reject' && typeof data.reason === 'string' ? data.reason : null;
        const result = await decideClaim(db, id, data.decision, reason, user.id);
        return sendJson(response, 200, result);
      }
      const claim = await adminClaimDetail(db, id);
      return claim ? sendJson(response, 200, { claim }) : notFound();
    }

    const id = reportId(reportMatch[1]);
    if (!id) return notFound();
    if (reportMatch[2]) {
      if (!trustedRequest(request, trustProxy)) return fail(403, 'Ambil keputusan dari halaman LoFo.');
      let data;
      try { data = await readJson(request); } catch (error) {
        if (error.status) return fail(error.status, error.message);
        throw error;
      }
      if (!actions.includes(data.decision)) return fail(422, 'Keputusan tidak valid.');
      const rejected = data.decision === 'reject';
      const reason = rejected && typeof data.reason === 'string' ? data.reason.trim() : null;
      if (rejected && (!reason || reason.length > 500)) return fail(422, 'Isi alasan penolakan (1–500 karakter).');
      const status = rejected ? 'rejected' : 'verified';
      const result = await decide(db, id, data.decision, reason, user);
      if (result === 404) return notFound();
      if (result === 409) return fail(409, 'Laporan ini sudah diputuskan. Muat ulang untuk melihat status terbaru.');
      return sendJson(response, 200, { report: { id, status, rejectionReason: reason } });
    }
    if (reportMatch[3]) {
      const photoId = reportId(reportMatch[3]);
      const photo = photoId ? await readPhoto(db, uploadsDir, id, photoId) : null;
      return photo ? sendImage(response, photo) : notFound();
    }
    const report = await detail(db, id);
    return report ? sendJson(response, 200, { report }) : notFound();
  } catch (error) {
    if (error instanceof ClaimError || error instanceof UserError) return fail(error.status, error.message);
    console.error('LoFo admin:', error.code ?? error.message);
    return fail(500, 'Terjadi kesalahan pada server.');
  }
}

module.exports = { handleAdmin };
