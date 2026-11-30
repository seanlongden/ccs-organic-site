// Saves a "Schedule a Call" application to the Supabase table `applications`.
// Needs two environment variables on Vercel (added automatically by the Vercel ↔ Supabase integration):
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.
// The key stays on the server; the page never sees it.

const NO_FUNDS = 'I don’t have the funds right now';
const ROLES = ['I run an agency', 'I work in sales or marketing and want to build my own', 'I’m a freelancer or consultant', 'Something else'];
const INCOMES = ['Under $3K', '$3K – $10K', '$10K – $30K', '$30K+'];
const FUNDING = ['I have the full amount available to invest now', 'I have part of it and would need a payment plan for the rest', NO_FUNDS];

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }

  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ error: 'Storage is not configured' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  b = b || {};

  if (clip(b.company_fax, 50)) return res.status(204).end(); // hidden field only bots fill in

  const row = {
    role: clip(b.role, 120),
    service: clip(b.service, 300) || null,
    monthly_income: clip(b.income, 40),
    funding: clip(b.fund, 120),
    full_name: clip(b.name, 120),
    email: clip(b.email, 255).toLowerCase(),
    website: clip(b.site, 300),
    page_url: clip(b.page, 300) || null,
    user_agent: clip(req.headers['user-agent'], 300) || null,
    source: 'ccs-organic-site',
  };

  const ok = ROLES.includes(row.role) && INCOMES.includes(row.monthly_income) && FUNDING.includes(row.funding)
    && row.full_name.length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) && /\.[a-z]{2,}/i.test(row.website);
  if (!ok) return res.status(400).json({ error: 'Invalid application' });

  row.qualified = row.funding !== NO_FUNDS; // decided here, not trusted from the browser

  try {
    const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key, Prefer: 'return=minimal' },
      body: JSON.stringify(row),
    });
    if (!r.ok) { console.error('Supabase insert failed', r.status, await r.text()); return res.status(502).json({ error: 'Could not save' }); }
    return res.status(200).json({ ok: true, qualified: row.qualified });
  } catch (e) {
    console.error('Supabase request error', e);
    return res.status(502).json({ error: 'Could not save' });
  }
};
