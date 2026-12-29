// Lists and deletes applications for the /admin page. Protected by the ADMIN_PASSWORD environment variable.
const crypto = require('crypto');
const db = require('./_db');
const {ensureMetrics, report, removeApplication} = require('./_metrics');

const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const wait = ms => new Promise(r => setTimeout(r, ms));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return res.status(503).json({ error: 'Admin access is not configured.' });
  if (!same(req.headers['x-admin-password'] || '', pw)) { await wait(800); return res.status(401).json({ error: 'Wrong password.' }); }

  const d = db();
  if (!d) return res.status(503).json({ error: 'The database is not connected to this project.' });
  try {
    await d.ready;
    await ensureMetrics(d.sql);
    if (req.method === 'GET') {
      return res.status(200).json(await report(d.sql));
    }
    if (req.method === 'DELETE') {
      const id = String(req.query?.id || '');
      if (!/^[1-9]\d{0,18}$/.test(id)) return res.status(400).json({error:'Invalid id.'});
      const ok = await removeApplication(d.sql, id);
      return ok ? res.status(200).json({ok}) : res.status(404).json({error:'Application no longer on file. Please refresh.'});
    }
    res.setHeader('Allow', 'GET, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('Admin request failed', e.code || e.name);
    return res.status(502).json({ error: 'Could not reach the database.' });
  }
};
