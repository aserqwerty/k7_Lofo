'use strict';

async function handleDonation(request, response, url, { db, sessionReader, trustProxy, trustedRequest, readJson, sendJson }) {
  response.setHeader('Cache-Control', 'no-store');
  const fail = (status, error) => sendJson(response, status, { error });
  try {
    const user = await sessionReader(request);
    if (!user) return fail(401, 'Masuk dulu untuk berdonasi.');
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      return fail(405, 'Metode tidak didukung.');
    }
    if (!trustedRequest(request, trustProxy)) return fail(403, 'Kirim donasi dari halaman LoFo.');

    let data;
    try {
      data = await readJson(request);
    } catch (error) {
      if (error.status) return fail(error.status, error.message);
      throw error;
    }

    const { contextType, contextId, amount } = data ?? {};
    const validContext = (contextType === 'report' || contextType === 'claim') &&
      Number.isInteger(contextId) && contextId >= 1 && contextId <= 4294967295;
    const emptyAmount = amount === undefined || amount === null || amount === '';
    const validAmount = emptyAmount ||
      (Number.isInteger(amount) && amount >= 1000 && amount <= 10000000);
    if (!validContext || !validAmount) return fail(422, 'Data donasi tidak valid.');

    const [[context]] = contextType === 'report'
      ? await db.execute('SELECT id FROM reports WHERE id = ? AND user_id = ?', [contextId, user.id])
      : await db.execute('SELECT id FROM claims WHERE id = ? AND claimant_id = ?', [contextId, user.id]);
    if (!context) return fail(404, 'Konteks donasi tidak ditemukan.');

    const value = emptyAmount ? null : amount;
    await db.execute('INSERT IGNORE INTO donations (user_id, context_type, context_id, amount) VALUES (?, ?, ?, ?)',
      [user.id, contextType, contextId, value]);
    const [[donation]] = await db.execute(
      'SELECT id, amount FROM donations WHERE user_id = ? AND context_type = ? AND context_id = ?',
      [user.id, contextType, contextId]);
    return sendJson(response, 201, {
      donation: { id: donation.id, contextType, contextId, amount: donation.amount },
    });
  } catch (error) {
    console.error('LoFo donasi:', error.code ?? error.message);
    return fail(500, 'Terjadi kesalahan pada server.');
  }
}

module.exports = { handleDonation };
