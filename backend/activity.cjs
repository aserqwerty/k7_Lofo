const queries = {
  reports: `SELECT id, title, type, location, DATE_FORMAT(occurred_at, '%Y-%m-%d') AS occurredAt,
    status, dropoff, rejection_reason AS rejectionReason
    FROM reports WHERE user_id = ? ORDER BY id DESC`,
  claims: `SELECT c.id, c.report_id AS reportId, r.title, c.status, c.rejection_reason AS rejectionReason,
      IF(c.status = 'approved' AND c.received_at IS NULL, r.whatsapp, NULL) AS whatsapp,
      c.received_at AS receivedAt, r.dropoff
    FROM claims c JOIN reports r ON r.id = c.report_id WHERE c.claimant_id = ? ORDER BY c.id DESC`,
  // ponytail: Read past decisions from their source; add a notification table if read/unread is needed.
  updates: `SELECT 'report' AS kind, r.id, r.title, IF(a.action = 'approve', 'verified', 'rejected') AS status,
      IF(a.action = 'reject', r.rejection_reason, NULL) AS rejectionReason,
      TIMESTAMPDIFF(SECOND, '1970-01-01', a.created_at) AS decisionTime
    FROM admin_activity_log a JOIN reports r ON r.id = a.report_id WHERE r.user_id = ?
    UNION ALL
    SELECT 'claim', c.id, r.title, c.status, c.rejection_reason, UNIX_TIMESTAMP(c.reviewed_at)
    FROM claims c JOIN reports r ON r.id = c.report_id WHERE c.claimant_id = ? AND c.status <> 'pending'
    UNION ALL
    SELECT 'report', r.id, r.title, 'claimed', NULL, UNIX_TIMESTAMP(c.reviewed_at)
    FROM claims c JOIN reports r ON r.id = c.report_id WHERE r.user_id = ? AND c.status = 'approved'
    UNION ALL
    SELECT 'match', found.id, found.title, 'verified', NULL, TIMESTAMPDIFF(SECOND, '1970-01-01', a.created_at)
    FROM reports lost JOIN reports found ON found.lost_report_id = lost.id
    JOIN admin_activity_log a ON a.report_id = found.id AND a.action = 'approve'
    WHERE lost.user_id = ? AND lost.status = 'verified' AND found.status = 'verified'
    ORDER BY decisionTime DESC, kind, id DESC, status`,
};

async function listOwnActivity(db, userId, params) {
  const view = params.get('view') ?? 'reports';
  const rawPage = params.get('page') ?? '1';
  const page = Number(rawPage);
  if (!Object.hasOwn(queries, view) || !/^[1-9]\d{0,5}$/.test(rawPage) || page > 100000) return null;

  const size = 25;
  const owners = view === 'updates' ? [userId, userId, userId, userId] : [userId];
  const [rows] = await db.execute(`${queries[view]} LIMIT ? OFFSET ?`, [...owners, size + 1, (page - 1) * size]);
  const items = rows.slice(0, size).map(({ decisionTime, whatsapp, receivedAt, ...item }) => {
    if (view === 'claims' && item.status === 'approved') {
      return { ...item, receivedAt: receivedAt ?? null, ...(whatsapp ? { whatsapp } : {}) };
    }
    if (view === 'claims') delete item.dropoff;
    return item;
  });
  return { items, page, hasNext: rows.length > size };
}

async function confirmReceived(db, id, userId) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[claim]] = await connection.execute(`SELECT c.status, c.received_at, r.lost_report_id
      FROM claims c JOIN reports r ON r.id = c.report_id WHERE c.id = ? AND c.claimant_id = ? FOR UPDATE`, [id, userId]);
    if (!claim || claim.status !== 'approved') {
      await connection.rollback();
      return claim ? 409 : 404;
    }
    if (!claim.received_at) {
      await connection.execute('UPDATE claims SET received_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
      if (claim.lost_report_id) {
        await connection.execute(`UPDATE reports SET status = 'claimed'
          WHERE id = ? AND user_id = ? AND type = 'hilang' AND status = 'verified'`, [claim.lost_report_id, userId]);
      }
    }
    await connection.commit();
    return 200;
  } catch (error) {
    try { await connection.rollback(); } catch { connection.destroy(); }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { listOwnActivity, confirmReceived };
