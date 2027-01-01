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
      sql`create index if not exists site_views_by_visitor on site_events(visitor_id,created_at desc) where event='view'`,
      // Only summary counters. A gap of -1 means no earlier view, 0 means
      // same day. Anything 30+ days ago falls outside all rolling filters.
      sql`create table if not exists site_source_counts (
          day_uk date not null,
          channel text not null,
          gap smallint not null check (gap between -1 and 30),
          views bigint not null,
          primary key(day_uk, channel, gap)
      )`,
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

// One browser is credited to its first source in each reporting period.
// A same-day return adds a view, not a visitor. Store no link from the
// daily source totals to a visitor, application or individual event.
async function countView(sql, key, id, channel) {
  // Serialise simultaneous loads in two tabs for the same browser. The
  // second statement gets its snapshot after the lock, at READ COMMITTED.
  await sql.transaction([
    sql`select pg_advisory_xact_lock(481120702, hashtext(${id}))`,
    sql`with accepted as (
          insert into site_events (event_id,visitor_id,event,created_at)
          values (${key}, ${id}, 'view', clock_timestamp())
          on conflict(event_id) do nothing
          returning (created_at at time zone 'Europe/London')::date as day_uk
        ), previous as (
          select max(last_seen) as seen from (
            select max(created_at) as last_seen from site_events
              where visitor_id=${id} and event='view'
            union all
            select max(created_at) from ab_events
              where visitor_id=${id} and event='view' and test in ('g1','two-phase')
          ) earlier
        )
        insert into site_source_counts(day_uk,channel,gap,views)
          select day_uk, ${channel},
            case when seen is null then -1
                 else greatest(0,least(30,day_uk-(seen at time zone 'Europe/London')::date)) end, 1
          from accepted cross join previous where ${channel}::text is not null
        on conflict (day_uk,channel,gap) do update set views=site_source_counts.views+1`
  ]);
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
        select b.label, b.starts, e.*, s.sources, a.saved, a.qualified + r.qualified as qualified,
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
          select coalesce(jsonb_agg(groups), '[]'::jsonb) as sources from (
            select channel, sum(views)::int as views,
                   coalesce(sum(views) filter (
                     where gap=-1 or (b.day_uk is not null and gap>day_uk-b.day_uk)
                   ),0)::int as visitors
            from site_source_counts
            where day_uk between coalesce(b.day_uk,'-infinity'::date) and (now() at time zone 'Europe/London')::date
            group by channel
          ) groups
        ) s
        cross join lateral (
          select count(*)::int as saved, count(*) filter (where qualified)::int as qualified,
                 count(distinct lower(trim(email)))::int as applicants
          from applications where (b.starts is null or created_at >= b.starts) and created_at <= now()
        ) a
        cross join lateral (
          select coalesce(sum(submitted),0)::int as removed, coalesce(sum(qualified),0)::int as qualified
          from removed_submission_counts where b.day_uk is null or day_uk >= b.day_uk
        ) r`,
    sql`select id, created_at, full_name, email, website, role, service, monthly_income, funding, qualified, diy_answer
        from applications where created_at <= now() order by created_at desc, id desc`,
    sql`select now() as as_of, started_at as detailed_since,
        (select min(created_at) from ab_events where event='view' and test in ('g1','two-phase')) as first_legacy,
        (select max(created_at) from site_events where event='view') as last_view
        from site_coverage where singleton`
  ], {isolationLevel: 'RepeatableRead', readOnly: true});
  if (!coverage || periods.length !== 4) throw new Error('Incomplete report');
  // Leave the source of pre-launch traffic unknown, including page loads
  // from clients running a cached copy of the previous tracker.
  for (const p of periods) {
    const totals = p.sources.reduce((acc, row) => {
      acc.views += row.views;
      acc.visitors += row.visitors;
      return acc;
    }, {views:0, visitors:0});
    const views = p.views - totals.views, visitors = p.visitors - totals.visitors;
    if (views < 0 || visitors < 0 || visitors > views) {
      // An inconsistent source breakdown must never block applications.
      p.sources = null;
      continue;
    }
    p.sources.sort((a,b) => b.visitors - a.visitors || b.views - a.views || a.channel.localeCompare(b.channel));
    if (views) p.sources.push({channel:'Source not recorded', views, visitors});
  }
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

module.exports = {ensureMetrics, countView, report, removeApplication};
