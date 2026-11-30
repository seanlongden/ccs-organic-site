// Shared database helper. Files starting with "_" are not exposed as routes on Vercel.
const { neon } = require('@neondatabase/serverless');
let sql, ready;
module.exports = function db() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) return null;
  if (!sql) sql = neon(url);
  if (!ready) {
    ready = (async () => {
      await sql`create table if not exists applications (
        id bigint generated always as identity primary key,
        created_at timestamptz not null default now(),
        full_name text not null, email text not null, website text,
        role text not null, service text, monthly_income text, funding text not null,
        qualified boolean not null, source text, page_url text, user_agent text)`;
      await sql`create index if not exists applications_created_at_idx on applications (created_at desc)`;
    })().catch(e => { ready = null; throw e; });
  }
  return { sql, ready };
};
