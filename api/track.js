// First-party events for the organic page. Redelivering the same event is safe.
const {randomBytes} = require('crypto');
const db = require('./_db');
const {ensureMetrics} = require('./_metrics');
const HOST = 'organic.closingclientssystem.com';
const EVENTS = ['view', 'cta', 'booked'];
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|linkedin|embedly|headless|lighthouse|pingdom|curl|wget|python|node-fetch|axios/i;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  const headers = req.headers;
  if (headers.host !== HOST || (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') ||
      (headers.origin && headers.origin !== 'https://' + HOST) ||
      (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin')) return res.status(403).end();
  if (!headers['user-agent'] || BOT.test(headers['user-agent'])) return res.status(204).end();
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b.id !== 'string' || !/^[a-f0-9]{16}$/.test(b.id) || !EVENTS.includes(b.e)) return res.status(400).end();
  // Honour events from an already open copy of the previous page.
  const key = !b.key && b.t === 'two-phase' ? randomBytes(16).toString('hex') : b.key;
  if (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key)) return res.status(400).end();
  try {
    const d = db();
    if (!d) return res.status(503).end();
    await d.ready;
    await ensureMetrics(d.sql);
    await d.sql`insert into site_events(event_id, visitor_id, event)
      values (${key}, ${b.id}, ${b.e}) on conflict(event_id) do nothing`;
    return res.status(204).end();
  } catch (e) {
    console.error('Could not store organic event', e.code || e.name);
    return res.status(503).end();
  }
};
