// Saves a "Schedule a Call" application to the Neon Postgres database linked to this Vercel project.
// Vercel adds DATABASE_URL automatically when Neon is connected. The table is created on first use.

const db = require('./_db');

const NO_FUNDS = 'I don’t have the funds right now';
const ROLES = ['I run an agency', 'I work in sales or marketing and want to build my own', 'I’m a freelancer or consultant', 'Something else'];
const INCOMES = ['Under $3K', '$3K – $10K', '$10K – $30K', '$30K+'];
const FUNDING = ['I have the full amount available to invest now', 'I have part of it and would need a payment plan for the rest', NO_FUNDS];

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  b = b || {};

  if (clip(b.company_fax, 50)) return res.status(204).end(); // hidden field only bots fill in

  const r = {
    role: clip(b.role, 120), service: clip(b.service, 300) || null, income: clip(b.income, 40), fund: clip(b.fund, 120),
    name: clip(b.name, 120), email: clip(b.email, 255).toLowerCase(), site: clip(b.site, 300),
    page: clip(b.page, 300) || null, ua: clip(req.headers['user-agent'], 300) || null,
  };
  const ok = ROLES.includes(r.role) && INCOMES.includes(r.income) && FUNDING.includes(r.fund)
    && r.name.length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email) && /\.[a-z]{2,}/i.test(r.site);
  if (!ok) return res.status(400).json({ error: 'Invalid application' });
  const qualified = r.fund !== NO_FUNDS; // decided here, not trusted from the browser

  const d = db();
  if (!d) return res.status(503).json({ error: 'Database is not configured' });
  try {
    await d.ready;
    await d.sql`insert into applications (full_name, email, website, role, service, monthly_income, funding, qualified, source, page_url, user_agent)
            values (${r.name}, ${r.email}, ${r.site}, ${r.role}, ${r.service}, ${r.income}, ${r.fund}, ${qualified}, ${'ccs-organic-site'}, ${r.page}, ${r.ua})`;
    return res.status(200).json({ ok: true, qualified });
  } catch (e) {
    console.error('Saving application failed', e);
    return res.status(502).json({ error: 'Could not save' });
  }
};
