const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const photoUrl = (id, photoId) => `/api/reports/${id}/photos/${photoId}`;

async function searchReports(db, { q, type, category, location, sort }, authenticated) {
  const order = sort === 'oldest' ? 'ASC' : 'DESC';
  if (!authenticated) {
    const [rows] = await db.execute(`SELECT id, title FROM reports WHERE status = 'verified'
      AND (? = '' OR INSTR(LOWER(title), LOWER(?)) > 0)
      ORDER BY occurred_at ${order}, id ${order}`, [q, q]);
    return rows.map(({ id, title }) => ({ id, title }));
  }
  const [rows] = await db.execute(`
    SELECT id, title, description, type, category, location,
      DATE_FORMAT(occurred_at, '%Y-%m-%d') AS occurredAt,
      (SELECT MIN(p.id) FROM report_photos p WHERE p.report_id = reports.id) AS photoId
    FROM reports
    WHERE status = 'verified'
      AND (? = '' OR INSTR(LOWER(CONCAT_WS(' ', title, description, location)), LOWER(?)) > 0)
      AND (? = '' OR type = ?)
      AND (? = '' OR category = ?)
      AND (? = '' OR location = ?)
    ORDER BY occurred_at ${order}, id ${order}
  `, [q, q, type, type, category, category, location, location]);
  return rows.map(({ photoId, ...row }) => ({ ...row, photoUrl: photoId ? photoUrl(row.id, photoId) : null }));
}

async function getVerifiedReport(db, id, viewerId) {
  const [rows] = await db.execute(`
    SELECT id, title, description, type, category, location,
      DATE_FORMAT(occurred_at, '%Y-%m-%d') AS occurredAt, status, dropoff,
      COALESCE(type = 'hilang' AND status = 'verified' AND user_id <> ?, 0) AS canReportFound
    FROM reports
    WHERE id = ? AND status IN ('verified', 'claimed')
  `, [viewerId ?? null, id]);
  const report = rows[0];
  if (!report) return null;
  const [photos] = report.status === 'verified'
    ? await db.execute('SELECT id FROM report_photos WHERE report_id = ? ORDER BY id', [id])
    : [[]];
  return { ...report, canReportFound: Boolean(report.canReportFound), photos: photos.map(photo => ({ id: photo.id, url: photoUrl(id, photo.id) })) };
}

async function readReportPhoto(db, uploadsDir, id, photoId, verifiedOnly = true) {
  const [[photo]] = await db.execute(`SELECT storage_key FROM report_photos WHERE report_id = ? AND id = ?${
    verifiedOnly ? " AND EXISTS (SELECT 1 FROM reports WHERE id = report_photos.report_id AND status = 'verified')" : ''}`, [id, photoId]);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(photo?.storage_key ?? '')) return null;
  try {
    return await readFile(join(uploadsDir, photo.storage_key));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

module.exports = { searchReports, getVerifiedReport, readReportPhoto };
