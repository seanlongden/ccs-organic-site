-- Reference only: api/apply.js creates this table automatically on the first application.
-- To read applications: Neon console -> Tables -> applications (or SQL Editor: select * from applications order by created_at desc;)
create table if not exists applications (
  id             bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),
  full_name      text not null,
  email          text not null,
  website        text,
  role           text not null,
  service        text,
  monthly_income text,
  funding        text not null,
  qualified      boolean not null,
  diy_answer     text,
  source         text,
  page_url       text,
  user_agent     text
);
create index if not exists applications_created_at_idx on applications (created_at desc);
