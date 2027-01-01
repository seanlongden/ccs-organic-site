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

const YES_FUND = 'Yes, I have it available now';
const ROLES = ['I run a B2B or outbound agency', 'I’m a freelancer or consultant selling to businesses', 'I work in sales or marketing and want to build my own B2B agency', 'Something else'];
const INCOMES = ['Under $3K', '$3K – $10K', '$10K – $30K', '$30K+'];
const NO_FUND = 'No, I don’t have the funds right now';
const FUNDING = [YES_FUND, NO_FUND];
const DIY_ANSWERS = ['yes', 'no'];

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  b = b || {};

  if (clip(b.company_fax, 50)) return res.status(204).end(); // hidden field only bots fill in

  if (b.id && b.diy_answer) {
    const id = Number(b.id);
    const answer = clip(b.diy_answer, 20);
    const email = clip(b.email, 255).toLowerCase();
    if (!Number.isInteger(id) || id < 1 || !DIY_ANSWERS.includes(answer) || !email) return res.status(400).json({ error: 'Invalid application' });
    const d = db();
    if (!d) return res.status(503).json({ error: 'Database is not configured' });
    try {
      await d.ready;
      const updated = await d.sql`update applications set diy_answer=${answer}
        where id=${id} and email=${email} and qualified=false
        returning id`;
      if (!updated.length) return res.status(404).json({ error: 'Application not found' });
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error('Saving DIY answer failed', e);
      return res.status(502).json({ error: 'Could not save' });
    }
  }

  const r = {
    role: clip(b.role, 120), service: clip(b.service, 300) || null, income: clip(b.income, 40), fund: clip(b.fund, 120),
    name: clip(b.name, 120), email: clip(b.email, 255).toLowerCase(), site: clip(b.site, 300),
    page: clip(b.page, 300) || null, ua: clip(req.headers['user-agent'], 300) || null,
    visitorId: /^[a-f0-9]{16}$/.test(b.visitor_id || b.ab_id || '') ? (b.visitor_id || b.ab_id) : null,
  };
  const ok = ROLES.includes(r.role) && INCOMES.includes(r.income) && FUNDING.includes(r.fund)
    && r.service && r.service.length >= 3
    && r.name.length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email) && /\.[a-z]{2,}/i.test(r.site);
  if (!ok) return res.status(400).json({ error: 'Invalid application' });
  const bad = await emailProblem(r.email);
  if (bad) return res.status(422).json({ error: bad, field: 'email' });
  const qualified = r.fund === YES_FUND; // decided here, not trusted from the browser
  const requestedDiy = clip(b.diy_answer, 20);
  const diyAnswer = qualified ? null : (DIY_ANSWERS.includes(requestedDiy) ? requestedDiy : "didn't answer");

  const d = db();
  if (!d) return res.status(503).json({ error: 'Database is not configured' });
  try {
    await d.ready;
    const inserted = await d.sql`insert into applications (full_name, email, website, role, service, monthly_income, funding, qualified, diy_answer, source, page_url, user_agent, visitor_id)
            values (${r.name}, ${r.email}, ${r.site}, ${r.role}, ${r.service}, ${r.income}, ${r.fund}, ${qualified}, ${diyAnswer}, ${'ccs-organic-site'}, ${r.page}, ${r.ua}, ${r.visitorId})
            returning id`;
    const id = inserted[0] ? Number(inserted[0].id) : null;
    return res.status(200).json({ ok: true, qualified, id });
  } catch (e) {
    console.error('Saving application failed', e);
    return res.status(502).json({ error: 'Could not save' });
  }
};
