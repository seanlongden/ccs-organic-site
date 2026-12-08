// Records split-test steps (view, cta, booked) for /admin. One row per visitor per step; repeats are ignored.
const db = require('./_db');
const EVENTS = ['view', 'cta', 'booked'];
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|linkedin|embedly|headless|lighthouse|pingdom|curl|wget|python|node-fetch|axios/i;

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (Buffer.isBuffer(b)) { try { b = JSON.parse(b.toString('utf8')); } catch { b = {}; } }
  b = b || {};
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || BOT.test(ua)) return res.status(204).end();
  const ok = /^[a-z0-9-]{1,20}$/.test(b.t || '') && /^[ab]$/.test(b.v || '') && /^[a-f0-9]{16}$/.test(b.id || '') && EVENTS.includes(b.e);
  if (!ok) return res.status(400).end();
  const d = db();
  if (!d) return res.status(204).end();
  try {
    await d.ready;
    await d.sql`insert into ab_events (test, variant, visitor_id, event) values (${b.t}, ${b.v}, ${b.id}, ${b.e}) on conflict do nothing`;
  } catch (e) { console.error('Tracking failed', e); }
  return res.status(204).end();
};
