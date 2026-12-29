// The public form never waits on analytics. Keep the legacy event table read-only.
let ready;
async function ensureMetrics(sql) {
  if (!ready) {
    ready = sql.transaction([
      sql`select pg_advisory_xact_lock(481120701)`,
      sql`create table if not exists site_events (
          event_id text primary key,
          created_at timestamptz not null default now(),
          visitor_id text not null,
          event text not null check (event in ('view','cta','booked'))
      )`,
      sql`create index if not exists site_events_time on site_events(created_at)`,
      sql`create table if not exists site_coverage (
          singleton boolean primary key default true check (singleton),
          started_at timestamptz not null default now()
      )`,
      sql`insert into site_coverage(singleton) values(true) on conflict do nothing`,
      sql`create table if not exists removed_submission_counts (
          day_uk date primary key, submitted integer not null, qualified integer not null
      )`
    ]).catch(e => { ready = undefined; throw e; });
  }
  await ready;
}

// Use one snapshot for the date boundaries, counters and rows. A UK calendar day
// can be 23 or 25 hours. Do not add up daily uniques to get a weekly figure.
async function report(sql) {
  const [periods, rows, [coverage]] = await sql.transaction([
    sql`with periods as (
          select label, (now() at time zone 'Europe/London')::date - days as day_uk
          from (values ('today',0),('7d',6),('30d',29),('all',null::integer)) p(label, days)
        ), bounds as (
          select label, day_uk, day_uk::timestamp at time zone 'Europe/London' as starts from periods
        ), events as (
          select created_at, visitor_id, event, false as legacy from site_events
          union all
          select created_at, visitor_id, event, true from ab_events
          where test in ('g1','two-phase') and event in ('view','cta','booked')
        )
        select b.label, b.starts, e.*, a.saved, a.qualified + r.qualified as qualified,
               a.saved + r.removed as submitted, r.removed, a.applicants
        from bounds b
        cross join lateral (
          select count(distinct visitor_id) filter (where event='view')::int as visitors,
                 count(*) filter (where event='view')::int as views,
                 count(*) filter (where event='view' and legacy)::int as earlier_views,
                 count(distinct visitor_id) filter (where event='cta')::int as clicked,
                 count(*) filter (where event='booked')::int as booked
          from events where (b.starts is null or created_at >= b.starts) and created_at <= now()
        ) e
        cross join lateral (
          select count(*)::int as saved, count(*) filter (where qualified)::int as qualified,
                 count(distinct lower(trim(email)))::int as applicants
          from applications where (b.starts is null or created_at >= b.starts) and created_at <= now()
        ) a
        cross join lateral (
          select coalesce(sum(submitted),0)::int as removed, coalesce(sum(qualified),0)::int as qualified
          from removed_submission_counts where b.day_uk is null or day_uk >= b.day_uk
        ) r`,
    sql`select id, created_at, full_name, email, website, role, service, monthly_income, funding, qualified
        from applications where created_at <= now() order by created_at desc, id desc`,
    sql`select now() as as_of, started_at as detailed_since,
        (select min(created_at) from ab_events where event='view' and test in ('g1','two-phase')) as first_legacy,
        (select max(created_at) from site_events where event='view') as last_view
        from site_coverage where singleton`
  ], {isolationLevel: 'RepeatableRead', readOnly: true});
  if (!coverage || periods.length !== 4) throw new Error('Incomplete report');
  return {periods,rows,coverage};
}

// Preserve totals when an admin deletes a contact. No personal info or visitor ID
// survives in the count. A duplicate request cannot increment it twice.
async function removeApplication(sql, id) {
  const result = await sql`with removed as (
      delete from applications where id=${id} returning created_at, qualified
    )
    insert into removed_submission_counts (day_uk,submitted,qualified)
    select (created_at at time zone 'Europe/London')::date, 1, qualified::integer from removed
    on conflict (day_uk) do update
    set submitted=removed_submission_counts.submitted+excluded.submitted,
        qualified=removed_submission_counts.qualified+excluded.qualified
    returning submitted`;
  return result.length > 0;
}

module.exports = {ensureMetrics, report, removeApplication};
