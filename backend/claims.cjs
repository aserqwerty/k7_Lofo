'use strict';

const { randomUUID } = require('node:crypto');
const { mkdir, readFile, unlink, writeFile } = require('node:fs/promises');
const { basename, join } = require('node:path');
const { normalizePhoto, parseForm, text, SubmissionError } = require('./submission.cjs');

const statuses = ['pending', 'approved', 'rejected'];
const pageSize = 25;
const proofMin = 20;
const proofMax = 2000;
const autoRejectReason = 'Barang sudah diklaim oleh pengguna lain.';
const identityAvailable = 'identity_photo IS NOT NULL AND identity_expires_at > UTC_TIMESTAMP()';

class ClaimError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function claimId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295
    ? Number(value)
    : null;
}

function reportId(value) {
  return claimId(String(value ?? ''));
}

async function readClaimSubmission(request) {
  let form;
  try {
    form = await parseForm(request);
    const report = reportId(text(form, 'reportId', 'Barang yang diklaim', 10));
    const proof = text(form, 'proof', 'Bukti kepemilikan', proofMax);
    if (proof.length < proofMin) {
      throw new ClaimError(422, `Bukti kepemilikan minimal ${proofMin} karakter.`);
    }
    if (!report) throw new ClaimError(422, 'Barang yang diklaim tidak valid.');
    const photos = form.getAll('photo');
    if (photos.length > 1) throw new ClaimError(422, 'Klaim hanya dapat memuat satu foto bukti.');
    const identities = form.getAll('identity');
    if (identities.length !== 1) throw new ClaimError(422, 'Unggah satu foto bagian depan KTM atau KTP.');
    const identity = await normalizePhoto(identities[0]);
    const photo = photos.length ? await normalizePhoto(photos[0]) : null;
    return { reportId: report, proof, photo, identity };
  } catch (error) {
    if (error instanceof SubmissionError) throw new ClaimError(error.status, error.message);
    throw error;
  }
}

async function saveClaim(db, uploadsDir, { reportId: id, proof, photo, identity }, userId) {
  const connection = await db.getConnection();
  let photoPath;
  let committing = false;
  try {
    await connection.beginTransaction();
    const [reports] = await connection.execute(
      'SELECT id, type, status, user_id FROM reports WHERE id = ? FOR UPDATE',
      [id],
    );
    const report = reports[0];
    if (!report) throw new ClaimError(404, 'Barang tidak ditemukan.');
    if (report.type !== 'temuan') throw new ClaimError(422, 'Klaim hanya untuk barang temuan.');
    if (report.user_id === userId) throw new ClaimError(422, 'Tidak dapat mengklaim laporan sendiri.');
    if (report.status !== 'verified') throw new ClaimError(409, 'Barang ini belum atau tidak dapat diklaim.');

    let key = null;
    let size = null;
    if (photo) {
      key = `${randomUUID()}.jpg`;
      size = photo.length;
    }
    const [result] = await connection.execute(
      `INSERT INTO claims (report_id, claimant_id, proof, proof_key, proof_size, identity_photo, identity_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL 30 DAY)`,
      [id, userId, proof, key, size, identity],
    );
    if (photo) {
      await mkdir(uploadsDir, { recursive: true, mode: 0o700 });
      photoPath = join(uploadsDir, key);
      await writeFile(photoPath, photo, { flag: 'wx', mode: 0o600 });
    }
    committing = true;
    await connection.commit();
    return { id: result.insertId, status: 'pending' };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      connection.destroy();
      console.error('LoFo claim rollback:', rollbackError.code ?? rollbackError.message);
    }
    if (photoPath && (!committing || error.code === 'ER_LOCK_DEADLOCK')) {
      await unlink(photoPath).catch((cleanupError) => {
        if (cleanupError.code !== 'ENOENT') console.error('LoFo claim cleanup:', cleanupError.code);
      });
    } else if (photoPath) {
      console.error('LoFo claim: hasil commit tidak diketahui. Cocokkan referensi database sebelum menghapus bukti:', basename(photoPath));
    }
    if (error instanceof ClaimError) throw error;
    if (error.code === 'ER_DUP_ENTRY') throw new ClaimError(409, 'Kamu sudah mengajukan klaim untuk barang ini.');
    console.error('LoFo claim:', error.code ?? error.message);
    throw new ClaimError(500, 'Penyimpanan klaim belum dapat dikonfirmasi.');
  } finally {
    connection.release();
  }
}

function parsePage(query) {
  const status = query.get('status') ?? 'pending';
  const q = (query.get('q') ?? '').trim();
  const rawPage = query.get('page') ?? '1';
  const page = Number(rawPage);
  if (!statuses.includes(status) || q.length > 100 || !/^[1-9]\d{0,5}$/.test(rawPage) || page > 100000) {
    return null;
  }
  return { status, q, page };
}

async function adminListClaims(db, query) {
  const options = parsePage(query);
  if (!options) return null;
  const [rows] = await db.execute(`
    SELECT c.id, c.report_id AS reportId, r.title AS reportTitle, r.type AS reportType,
      u.name AS claimantName, u.email AS claimantEmail, c.status,
      DATE_FORMAT(c.created_at, '%Y-%m-%d') AS createdAt
    FROM claims c
    JOIN reports r ON r.id = c.report_id
    JOIN users u ON u.id = c.claimant_id
    WHERE c.status = ?
      AND (? = '' OR INSTR(LOWER(CONCAT_WS(' ', r.title, u.name, u.email)), LOWER(?)) > 0 OR c.id = ?)
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT ? OFFSET ?
  `, [
    options.status, options.q, options.q, claimId(options.q.replace(/^#/, '')),
    pageSize + 1, (options.page - 1) * pageSize,
  ]);
  return {
    claims: rows.slice(0, pageSize),
    page: options.page,
    hasNext: rows.length > pageSize,
  };
}

async function adminClaimDetail(db, id) {
  const [rows] = await db.execute(`
    SELECT c.id, c.report_id AS reportId, c.proof, c.status,
      c.rejection_reason AS rejectionReason,
      DATE_FORMAT(c.created_at, '%Y-%m-%d') AS createdAt,
      DATE_FORMAT(c.reviewed_at, '%Y-%m-%d') AS reviewedAt,
      (c.proof_key IS NOT NULL) AS hasPhoto,
      (c.status = 'pending' AND ${identityAvailable}) AS hasIdentity,
      r.title AS reportTitle, r.type AS reportType, r.category, r.location,
      DATE_FORMAT(r.occurred_at, '%Y-%m-%d') AS occurredAt,
      r.description AS reportDescription,
      u.name AS claimantName, u.email AS claimantEmail,
      reviewer.name AS reviewerName
    FROM claims c
    JOIN reports r ON r.id = c.report_id
    JOIN users u ON u.id = c.claimant_id
    LEFT JOIN users reviewer ON reviewer.id = c.reviewed_by
    WHERE c.id = ?
  `, [id]);
  const claim = rows[0];
  if (!claim) return null;
  const { hasPhoto, hasIdentity, ...safe } = claim;
  if (hasPhoto) safe.photoUrl = `/api/admin/claims/${id}/photo`;
  if (hasIdentity) safe.identityUrl = `/api/admin/claims/${id}/identity`;
  return safe;
}

async function adminReadProof(db, uploadsDir, id) {
  const [rows] = await db.execute('SELECT proof_key FROM claims WHERE id = ?', [id]);
  const key = rows[0]?.proof_key;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(key ?? '')) return null;
  try {
    return await readFile(join(uploadsDir, key));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function adminReadIdentity(db, id) {
  const [[row]] = await db.execute(
    `SELECT identity_photo FROM claims WHERE id = ? AND status = 'pending' AND ${identityAvailable}`, [id],
  );
  return row?.identity_photo ?? null;
}

async function purgeExpiredIdentity(db) {
  await db.execute(`UPDATE claims SET identity_photo = NULL, identity_expires_at = NULL
    WHERE identity_photo IS NOT NULL AND identity_expires_at <= UTC_TIMESTAMP()`);
}

async function decideClaim(db, id, decision, reason, adminId) {
  const approve = decision === 'approve';
  const reject = decision === 'reject' || decision === 'rejected';
  if (!approve && !reject) throw new ClaimError(422, 'Keputusan tidak valid.');
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (reject && (!cleanReason || cleanReason.length > 500)) {
    throw new ClaimError(422, 'Isi alasan penolakan (1–500 karakter).');
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(`
      SELECT c.id, c.report_id AS reportId, c.status, r.status AS reportStatus, (${identityAvailable}) AS hasIdentity
      FROM claims c JOIN reports r ON r.id = c.report_id
      WHERE c.id = ? FOR UPDATE
    `, [id]);
    const claim = rows[0];
    if (!claim) throw new ClaimError(404, 'Klaim tidak ditemukan.');
    if (claim.status !== 'pending') throw new ClaimError(409, 'Klaim ini sudah diputuskan.');
    if (claim.reportStatus !== 'verified') throw new ClaimError(409, 'Barang ini sudah tidak dapat diklaim.');

    if (approve) {
      if (!claim.hasIdentity) throw new ClaimError(422, 'Kartu identitas tidak tersedia atau sudah kedaluwarsa.');
      const [approved] = await connection.execute(
        `UPDATE claims SET status = 'approved', rejection_reason = NULL, reviewed_by = ?, reviewed_at = NOW(),
           identity_photo = NULL, identity_expires_at = NULL
         WHERE id = ? AND status = 'pending'`,
        [adminId, id],
      );
      if (approved.affectedRows !== 1) throw new ClaimError(409, 'Klaim ini sudah diputuskan.');
      await connection.execute(
        `UPDATE claims SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = NOW(),
           identity_photo = NULL, identity_expires_at = NULL
         WHERE report_id = ? AND id <> ? AND status = 'pending'`,
        [autoRejectReason, adminId, claim.reportId, id],
      );
      const [report] = await connection.execute(
        "UPDATE reports SET status = 'claimed' WHERE id = ? AND status = 'verified'",
        [claim.reportId],
      );
      if (report.affectedRows !== 1) throw new ClaimError(409, 'Barang ini sudah tidak dapat diklaim.');
      await connection.commit();
      return {
        claim: { id, status: 'approved' },
        report: { id: claim.reportId, status: 'claimed' },
      };
    }

    const [rejected] = await connection.execute(
      `UPDATE claims SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = NOW(),
         identity_photo = NULL, identity_expires_at = NULL
       WHERE id = ? AND status = 'pending'`,
      [cleanReason, adminId, id],
    );
    if (rejected.affectedRows !== 1) throw new ClaimError(409, 'Klaim ini sudah diputuskan.');
    await connection.commit();
    return { claim: { id, status: 'rejected' }, report: null };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      connection.destroy();
      console.error('LoFo claim decision rollback:', rollbackError.code ?? rollbackError.message);
    }
    if (error instanceof ClaimError) throw error;
    console.error('LoFo claim decision:', error.code ?? error.message);
    throw new ClaimError(500, 'Keputusan klaim belum dapat dikonfirmasi.');
  } finally {
    connection.release();
  }
}

module.exports = {
  ClaimError,
  claimId,
  readClaimSubmission,
  saveClaim,
  adminListClaims,
  adminClaimDetail,
  adminReadIdentity,
  adminReadProof,
  purgeExpiredIdentity,
  decideClaim,
};
