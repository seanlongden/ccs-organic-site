-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create table if not exists public.applications (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  full_name      text not null,
  email          text not null,
  website        text,
  role           text not null,
  service        text,
  monthly_income text,
  funding        text not null,
  qualified      boolean not null,
  source         text,
  page_url       text,
  user_agent     text
);

create index if not exists applications_created_at_idx on public.applications (created_at desc);
create index if not exists applications_email_idx on public.applications (email);

-- Lock the table: no public access at all. Only the site's server function
-- (using the service role key) can add rows; you read them in the Supabase dashboard.
alter table public.applications enable row level security;
