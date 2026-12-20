// Saves a "Schedule a Call" application to the Neon Postgres database linked to this Vercel project.
// Vercel adds DATABASE_URL automatically when Neon is connected. The table is created on first use.

const db = require('./_db');
const dns = require('dns').promises;

const FAKE_DOMAINS = new Set(['example.com','example.org','example.net','test.com','test.co','test.org','test.net','test.io','test.test','email.test','domain.com','mail.test','fake.com','none.com','noemail.com','nomail.com','asdf.com','abc.com','xyz.com',
  'mailinator.com','guerrillamail.com','guerrillamail.net','sharklasers.com','grr.la','10minutemail.com','10minutemail.net','tempmail.com','temp-mail.org','tempmail.net','tempmailo.com','yopmail.com','trashmail.com','maildrop.cc','getnada.com','dispostable.com','throwawaymail.com','fakeinbox.com','mailnesia.com','emailondeck.com','mintemail.com','spamgourmet.com','mohmal.com','tempinbox.com','burnermail.io','mailpoof.com','moakt.com','tmail.ws','tmpmail.org','tmpmail.net']);
const FAKE_LOCAL = new Set(['test','tester','testing','asdf','asd','qwerty','fake','none','noemail','nomail','noreply','no-reply','abc','xyz','aaa','na','n/a','null','example','sample','spam']);
const COMMON = new Set(['gmail.com','googlemail.com','outlook.com','hotmail.com','hotmail.co.uk','live.com','live.co.uk','msn.com','yahoo.com','yahoo.co.uk','icloud.com','me.com','mac.com','aol.com','proton.me','protonmail.com','gmx.com','gmx.de','zoho.com','btinternet.com','sky.com']);
const REAL_EMAIL = 'Please use a real email address. We’ll send your call details there.';

// Returns an error message, or '' if the address looks real. Only rejects on a definite "no such domain".
async function emailProblem(email) {
  const [local, domain] = email.split('@');
  if (FAKE_DOMAINS.has(domain) || FAKE_LOCAL.has(local) || /(^|\.)(test|example|invalid|localhost|local)$/.test(domain)) return REAL_EMAIL;
  const timeout = new Promise(r => setTimeout(() => r('timeout'), 2500));
  const look = async (domain) => {
    try { const mx = await dns.resolveMx(domain); if (mx && mx.length) return 'ok'; } catch (e) { if (!['ENOTFOUND', 'ENODATA'].includes(e.code)) return 'unknown'; }
    try { const a = await dns.resolve4(domain); return a && a.length ? 'ok' : 'none'; } catch (e) { return ['ENOTFOUND', 'ENODATA'].includes(e.code) ? 'none' : 'unknown'; }
  };
  if (COMMON.has(domain)) return '';
  const v = await Promise.race([look(domain), timeout]);
  if (v !== 'none') return '';
  // Only trust a "no such domain" answer if lookups are working: a known-good domain must resolve.
  const sane = await Promise.race([look('gmail.com'), timeout]);
  return sane === 'ok' ? 'That email domain doesn’t seem to exist. Check for a typo.' : '';
}

const NO_FUNDS = 'I don’t have the funds right now';
const ROLES = ['I run an agency', 'I work in sales or marketing and want to build my own', 'I’m a freelancer or consultant', 'Something else'];
const INCOMES = ['Under $3K', '$3K – $10K', '$10K – $30K', '$30K+'];
const FUNDING = ['Yes, I’m ready to invest now', 'I’d need to discuss a payment plan', 'I have the full amount available to invest now', 'I have part of it and would need a payment plan for the rest', NO_FUNDS];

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
    abTest: /^[a-z0-9-]{1,20}$/.test(b.ab_test || '') ? b.ab_test : null,
    abV: /^[ab]$/.test(b.ab_v || '') ? b.ab_v : null,
    abId: /^[a-f0-9]{16}$/.test(b.ab_id || '') ? b.ab_id : null,
  };
  const ok = ROLES.includes(r.role) && INCOMES.includes(r.income) && FUNDING.includes(r.fund)
    && r.name.length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email) && /\.[a-z]{2,}/i.test(r.site);
  if (!ok) return res.status(400).json({ error: 'Invalid application' });
  const bad = await emailProblem(r.email);
  if (bad) return res.status(422).json({ error: bad, field: 'email' });
  const qualified = r.fund !== NO_FUNDS; // decided here, not trusted from the browser

  const d = db();
  if (!d) return res.status(503).json({ error: 'Database is not configured' });
  try {
    await d.ready;
    await d.sql`insert into applications (full_name, email, website, role, service, monthly_income, funding, qualified, source, page_url, user_agent, ab_test, ab_variant, visitor_id)
            values (${r.name}, ${r.email}, ${r.site}, ${r.role}, ${r.service}, ${r.income}, ${r.fund}, ${qualified}, ${'ccs-organic-site'}, ${r.page}, ${r.ua}, ${r.abTest}, ${r.abV}, ${r.abId})`;
    return res.status(200).json({ ok: true, qualified });
  } catch (e) {
    console.error('Saving application failed', e);
    return res.status(502).json({ error: 'Could not save' });
  }
};
