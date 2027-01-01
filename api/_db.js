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
      // Keep the original columns and historical events intact.
      await sql`alter table applications add column if not exists ab_test text, add column if not exists ab_variant text, add column if not exists visitor_id text, add column if not exists diy_answer text`;
      await sql`create table if not exists ab_events (
        id bigint generated always as identity primary key,
        created_at timestamptz not null default now(),
        test text not null, variant text not null, visitor_id text not null, event text not null,
        unique (test, visitor_id, event))`;
    })().catch(e => { ready = null; throw e; });
  }
  return { sql, ready };
};
