// Lists and deletes applications for the /admin page. Protected by the ADMIN_PASSWORD environment variable.
const crypto = require('crypto');
const db = require('./_db');

const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const wait = ms => new Promise(r => setTimeout(r, ms));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  // TEMPORARY: falls back to a hard-coded password until ADMIN_PASSWORD is set on Vercel. Replace it there.
  const pw = process.env.ADMIN_PASSWORD || 'admin123';
  if (!same(req.headers['x-admin-password'] || '', pw)) { await wait(800); return res.status(401).json({ error: 'Wrong password.' }); }

  const d = db();
  if (!d) return res.status(503).json({ error: 'The database is not connected to this project.' });
  try {
    await d.ready;
    if (req.method === 'GET' && req.query && req.query.report === 'ab') {
      const test = /^[a-z0-9-]{1,20}$/.test(req.query.test || '') ? req.query.test : 'g1';
      const events = await d.sql`select variant, event, count(*)::int as n, min(created_at) as first from ab_events where test = ${test} group by variant, event`;
      const apps = await d.sql`select ab_variant as variant, count(distinct coalesce(visitor_id, email))::int as submit,
                                      count(distinct coalesce(visitor_id, email)) filter (where qualified)::int as qualified
                               from applications where ab_test = ${test} and ab_variant is not null group by ab_variant`;
      return res.status(200).json({ test, events, apps });
    }
    if (req.method === 'GET') {
      const rows = await d.sql`select id, created_at, full_name, email, website, role, service, monthly_income, funding, qualified, page_url, ab_test, ab_variant
                               from applications order by created_at desc limit 2000`;
      return res.status(200).json({ rows });
    }
    if (req.method === 'DELETE') {
      const id = parseInt((req.query && req.query.id) || '', 10);
      if (!id) return res.status(400).json({ error: 'Missing id.' });
      await d.sql`delete from applications where id = ${id}`;
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('Admin request failed', e);
    return res.status(502).json({ error: 'Could not reach the database.' });
  }
};
