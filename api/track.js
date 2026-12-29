// First-party events for the organic page. Redelivering the same event is safe.
const {randomBytes} = require('crypto');
const db = require('./_db');
const {ensureMetrics, countView} = require('./_metrics');
const HOST = 'organic.closingclientssystem.com';
const EVENTS = ['view', 'cta', 'booked'];
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|linkedinbot|embedly|headless|lighthouse|pingdom|curl|wget|python|node-fetch|axios/i;

// Only accept coarse categories or an external domain, never a URL, campaign ID or address.
const CHANNELS = new Set(['X','LinkedIn','YouTube','Kit','Email','Google','Bing','DuckDuckGo',
  'Facebook','Instagram','TikTok','Reddit','ChatGPT','Slack','WhatsApp','HighLevel',
  'Other websites','Other tagged links','Direct / unknown']);
function channelFor(value) {
  if (CHANNELS.has(value)) return value;
  if (typeof value === 'string' && value.length <= 80 &&
      /^(?:[a-z0-9][a-z0-9-]*\.){1,2}[a-z]{2,24}$/.test(value)) return value;
  return null;
}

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
    if (b.e === 'view') {
      await countView(d.sql, key, b.id, channelFor(b.source));
    } else {
      await d.sql`insert into site_events(event_id, visitor_id, event)
        values (${key}, ${b.id}, ${b.e}) on conflict(event_id) do nothing`;
    }
    return res.status(204).end();
  } catch (e) {
    console.error('Could not store organic event', e.code || e.name);
    return res.status(503).end();
  }
};
