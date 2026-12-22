-- WallRush database schema (Supabase / PostgreSQL)
-- Accounts are handled by Supabase Auth (auth.users).
-- profiles: public game identity + stats for registered players.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nick text not null,
  wins integer not null default 0,
  losses integer not null default 0,
  created_at timestamptz not null default now()
);

-- case-insensitive nickname uniqueness
create unique index if not exists profiles_nick_unique on public.profiles (lower(nick));

alter table public.profiles enable row level security;

-- profiles are written only by the backend (service key bypasses RLS);
-- allow public read so nothing breaks if a client reads directly.
drop policy if exists "profiles are readable by everyone" on public.profiles;
create policy "profiles are readable by everyone"
  on public.profiles for select using (true);

-- atomic stats increment used by the game server
create or replace function public.add_result(uid uuid, is_win boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles
  set wins = wins + (case when is_win then 1 else 0 end),
      losses = losses + (case when is_win then 0 else 1 end)
  where id = uid;
$$;

-- ---------------------------------------------------------------------------
-- Analytics rollup for the /admin dashboard.
--
-- "How many people came in this window" used to be read off visitors.last_seen,
-- but that column only ever holds a person's MOST RECENT visit, so every past
-- window silently dropped everyone who came back later — yesterday reported
-- 2855 people when the truth was 4052. Counting distinct devices straight out
-- of visit_log is correct but takes ~7.7s over 30 days, far too slow for a page
-- that refreshes every minute.
--
-- visitor_days is one row per device per MSK day: ~4k rows/day instead of ~46k,
-- 19 MB instead of 288 MB, and every window becomes an index scan of a small
-- table. It is also permanent history — visit_log gets trimmed, this does not.
create table if not exists public.visitor_days (
  day       date not null,
  device_id text not null,
  games     integer not null default 0,
  primary key (day, device_id)
);
create index if not exists visitor_days_day_idx on public.visitor_days (day);
alter table public.visitor_days enable row level security;

-- Maintained by the log itself, so no application code can forget to write it.
-- Wrapped in an exception block: statistics must never be able to take the site
-- down, so a failed rollup is swallowed and the visit is still recorded.
create or replace function public.visit_log_rollup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.visitor_days (day, device_id, games)
    values ((new.at at time zone 'Europe/Moscow')::date, new.device_id,
            case when new.kind = 'game' then 1 else 0 end)
    on conflict (day, device_id) do update
      set games = visitor_days.games + case when new.kind = 'game' then 1 else 0 end;
  exception when others then
    null;
  end;
  return new;
end $$;

drop trigger if exists visit_log_rollup_t on public.visit_log;
create trigger visit_log_rollup_t after insert on public.visit_log
  for each row execute function public.visit_log_rollup();

-- backfill (safe to re-run)
insert into public.visitor_days (day, device_id, games)
select (at at time zone 'Europe/Moscow')::date, device_id,
       count(*) filter (where kind = 'game')
from public.visit_log group by 1, 2
on conflict (day, device_id) do update set games = greatest(visitor_days.games, excluded.games);

-- All four dashboard numbers for one window in a single round trip. A window
-- that snaps to MSK midnights is answered from the daily rollup; a partial one
-- ("today so far", "yesterday up to this hour") falls back to the raw log.
create or replace function public.admin_period_stats(from_ts timestamptz, to_ts timestamptz)
returns table (new_people bigint, active bigint, games bigint, humans bigint)
language plpgsql security definer set search_path = public stable as $$
declare
  d0 date := (from_ts at time zone 'Europe/Moscow')::date;
  d1 date := (to_ts   at time zone 'Europe/Moscow')::date;
  whole_days boolean :=
    from_ts = (d0::timestamp at time zone 'Europe/Moscow') and
    to_ts   = (d1::timestamp at time zone 'Europe/Moscow');
begin
  if whole_days then
    select coalesce(count(distinct vd.device_id), 0), coalesce(sum(vd.games), 0)
      into active, games
      from public.visitor_days vd where vd.day >= d0 and vd.day < d1;
  else
    select coalesce(count(distinct vl.device_id), 0),
           coalesce(count(*) filter (where vl.kind = 'game'), 0)
      into active, games
      from public.visit_log vl where vl.at >= from_ts and vl.at < to_ts;
  end if;

  select count(*) into new_people from public.visitors v
    where v.first_seen >= from_ts and v.first_seen < to_ts;
  select count(*) into humans from public.human_matches hm
    where hm.at >= from_ts and hm.at < to_ts;
  return next;
end $$;
revoke all on function public.admin_period_stats(timestamptz, timestamptz) from anon, authenticated;

-- The first day with any history, so the dashboard can refuse to print a
-- percentage against a window that predates the data instead of inventing one.
create or replace function public.admin_data_start() returns date
language sql security definer set search_path = public stable as $$
  select min(day) from public.visitor_days $$;
revoke all on function public.admin_data_start() from anon, authenticated;

-- Per-day people and games from the permanent rollup. visit_log now keeps only
-- 7 days of raw events (at ~90k games/day, 60 days of them filled the whole
-- 500 MB database), so the Дни section reads its history from here instead.
create or replace function public.admin_days(from_day date, to_day date)
returns table (bucket integer, people bigint, games bigint)
language sql security definer set search_path = public stable as $$
  select (vd.day - date '1970-01-01')::integer as bucket,
         count(distinct vd.device_id)::bigint  as people,
         coalesce(sum(vd.games), 0)::bigint    as games
  from public.visitor_days vd
  where vd.day >= from_day and vd.day <= to_day
  group by 1
  order by 1
$$;
revoke all on function public.admin_days(date, date) from anon, authenticated;

-- visits per day as well as games, so one person's day-by-day history survives
-- the 7-day trim of the raw log the same way their games already do.
alter table public.visitor_days add column if not exists visits integer not null default 0;

create or replace function public.visit_log_rollup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.visitor_days (day, device_id, games, visits)
    values ((new.at at time zone 'Europe/Moscow')::date, new.device_id,
            case when new.kind = 'game'  then 1 else 0 end,
            case when new.kind = 'visit' then 1 else 0 end)
    on conflict (day, device_id) do update
      set games  = visitor_days.games  + case when new.kind = 'game'  then 1 else 0 end,
          visits = visitor_days.visits + case when new.kind = 'visit' then 1 else 0 end;
  exception when others then
    null;   -- statistics must never be able to take the site down
  end;
  return new;
end $$;

-- Lifetime figures that do not depend on the raw log. "Games for all time" was
-- counted straight out of visit_log, which now keeps only 7 days: it read
-- 244,777 when the real figure was 1,639,335.
create or replace function public.admin_totals()
returns table (people bigint, games bigint, humans bigint, installs bigint, regs bigint)
language sql security definer set search_path = public stable as $$
  select (select count(*) from public.visitors),
         (select coalesce(sum(games), 0) from public.visitor_days),
         (select count(*) from public.human_matches),
         (select count(*) from public.visitors where installed_at is not null),
         (select count(*) from public.visitors where user_id is not null)
$$;
revoke all on function public.admin_totals() from anon, authenticated;

-- One person's day-by-day history, from the permanent rollup.
create or replace function public.admin_person_days(dev text)
returns table (day date, visits integer, games integer)
language sql security definer set search_path = public stable as $$
  select vd.day, vd.visits, vd.games
  from public.visitor_days vd
  where vd.device_id = dev
  order by vd.day desc
  limit 400
$$;
revoke all on function public.admin_person_days(text) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Friends. Adding someone you have just played is mutual and immediate — you
-- were both there. Finding a stranger by nickname goes through friend_requests
-- below, so a name cannot be added to by anyone who can spell it.
-- Only between accounts — a guest is a different person after clearing the
-- browser, so there is nobody on the other side of the friendship tomorrow.
create table if not exists public.friends (
  user_id   uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
create index if not exists friends_user_idx on public.friends (user_id);
alter table public.friends enable row level security;

create or replace function public.friend_add(a uuid, b uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.friends (user_id, friend_id) values (a, b), (b, a)
  on conflict do nothing
$$;

create or replace function public.friend_remove(a uuid, b uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.friends
  where (user_id = a and friend_id = b) or (user_id = b and friend_id = a)
$$;

-- Online status is not here: the game server is the only thing that knows who
-- is connected, so it adds that to each row before sending the list out.
create or replace function public.friend_list(a uuid)
returns table (id uuid, nick text, points integer, streak integer,
               wins integer, losses integer, added_at timestamptz)
language sql security definer set search_path = public stable as $$
  select p.id, p.nick, p.points, p.streak, p.wins, p.losses, f.added_at
  from public.friends f
  join public.profiles p on p.id = f.friend_id
  where f.user_id = a
  order by p.points desc nulls last
  limit 200
$$;

revoke all on function public.friend_add(uuid, uuid) from anon, authenticated;
revoke all on function public.friend_remove(uuid, uuid) from anon, authenticated;
revoke all on function public.friend_list(uuid) from anon, authenticated;

-- ---------- reviews ----------
-- A star out of five from a player, and words if they felt like writing any.
-- Four and five are shown at /reviews, the page search engines read; one to
-- three stay private and appear only in the admin page, because a low rating
-- is a bug report addressed to us rather than something to hang on the wall.
create table if not exists reviews (
  id          bigserial primary key,
  device_id   text not null,
  user_id     uuid,
  nick        text,
  stars       smallint not null check (stars between 1 and 5),
  body        text,
  lang        text,
  is_public   boolean not null default false,   -- 4-5 stars (kept for the admin's own reading)
  hidden      boolean not null default false,   -- moderation, or a foul word caught on the way in
  likes       int not null default 0,
  reply       text,                             -- the owner's answer, shown under the review
  reply_at    timestamptz
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- one review per person; sending another replaces it
create unique index if not exists reviews_device_uq on reviews (device_id);
create index if not exists reviews_public_idx on reviews (created_at desc) where is_public and not hidden;
create index if not exists reviews_recent_idx on reviews (created_at desc);

-- ---------- task of the day ----------
-- One row per player per local day: which task they were given, how far along
-- they are, and whether the reward has already been paid. The task itself is
-- not stored anywhere — it is decided by the date alone (public/js/daily.js),
-- so server and client always agree on what today's task is.
create table if not exists daily_progress (
  key        text not null,      -- 'u:<user id>' for an account, 'd:<device>' for a guest
  day        date not null,      -- the player's own local day, as the streak counts it
  task_id    text not null,
  progress   int  not null default 0,
  done       boolean not null default false,
  rewarded   boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (key, day)
);

create index if not exists daily_progress_day_idx on daily_progress (day);

-- Adds to a player's progress and reports whether this call is the one that
-- finished the task, so the reward is paid exactly once however many matches
-- land at the same moment.
create or replace function daily_bump(k text, d date, tid text, inc int, tgt int)
returns table(progress int, done boolean, awarded_now boolean)
language plpgsql
as $$
declare
  p int; dn boolean; rw boolean;
begin
  insert into daily_progress (key, day, task_id, progress, done, rewarded, updated_at)
  values (k, d, tid, least(inc, tgt), inc >= tgt, false, now())
  on conflict (key, day) do update set
    -- a different task means the day's task changed under them: start over
    progress = case when daily_progress.task_id = excluded.task_id
                    then least(daily_progress.progress + inc, tgt) else least(inc, tgt) end,
    done     = case when daily_progress.task_id = excluded.task_id
                    then (daily_progress.progress + inc) >= tgt else inc >= tgt end,
    rewarded = case when daily_progress.task_id = excluded.task_id
                    then daily_progress.rewarded else false end,
    task_id  = excluded.task_id,
    updated_at = now()
  returning daily_progress.progress, daily_progress.done, daily_progress.rewarded
  into p, dn, rw;

  if dn and not rw then
    update daily_progress set rewarded = true where daily_progress.key = k and daily_progress.day = d;
    awarded_now := true;
  else
    awarded_now := false;
  end if;

  progress := p;
  done := dn;
  return next;
end $$;

-- ---------------------------------------------------------------------------
-- Friend requests: only for people found by name, never for an opponent you
-- have just played.
create table if not exists public.friend_requests (
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id   uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now(),
  primary key (from_id, to_id),
  check (from_id <> to_id)
);
create index if not exists friend_requests_to_idx on public.friend_requests (to_id);
alter table public.friend_requests enable row level security;

-- Exact match, case-insensitive: a search that returns lists of half-matching
-- strangers is a way to pester people, not a way to find the one you just met.
create or replace function public.friend_find(q text, me uuid)
returns table (id uuid, nick text, points integer, streak integer, already boolean, pending boolean)
language sql security definer set search_path = public stable as $$
  select p.id, p.nick, p.points, p.streak,
         exists (select 1 from public.friends f where f.user_id = me and f.friend_id = p.id) as already,
         exists (select 1 from public.friend_requests r
                 where (r.from_id = me and r.to_id = p.id) or (r.from_id = p.id and r.to_id = me)) as pending
  from public.profiles p
  where lower(p.nick) = lower(trim(q)) and p.id <> me
  limit 1
$$;

create or replace function public.friend_request_add(a uuid, b uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.friend_requests (from_id, to_id)
  select a, b
  where not exists (select 1 from public.friends f where f.user_id = a and f.friend_id = b)
  on conflict do nothing
$$;

-- Both directions go: two people who asked each other are simply friends.
create or replace function public.friend_request_accept(me uuid, other uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.friend_requests
   where (from_id = other and to_id = me) or (from_id = me and to_id = other);
  insert into public.friends (user_id, friend_id) values (me, other), (other, me)
  on conflict do nothing;
end $$;

create or replace function public.friend_request_decline(me uuid, other uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.friend_requests where from_id = other and to_id = me
$$;

create or replace function public.friend_requests_in(me uuid)
returns table (id uuid, nick text, points integer, streak integer, at timestamptz)
language sql security definer set search_path = public stable as $$
  select p.id, p.nick, p.points, p.streak, r.at
  from public.friend_requests r
  join public.profiles p on p.id = r.from_id
  where r.to_id = me
  order by r.at desc
  limit 50
$$;

create or replace function public.friend_count(me uuid)
returns integer language sql security definer set search_path = public stable as $$
  select count(*)::int from public.friends where user_id = me
$$;

revoke all on function public.friend_find(text, uuid) from anon, authenticated;
revoke all on function public.friend_request_add(uuid, uuid) from anon, authenticated;
revoke all on function public.friend_request_accept(uuid, uuid) from anon, authenticated;
revoke all on function public.friend_request_decline(uuid, uuid) from anon, authenticated;
revoke all on function public.friend_requests_in(uuid) from anon, authenticated;
revoke all on function public.friend_count(uuid) from anon, authenticated;

-- One like per person per review, so the count means something.
create table if not exists review_likes (
  review_id bigint not null references reviews(id) on delete cascade,
  device_id text not null,
  at timestamptz not null default now(),
  primary key (review_id, device_id)
);

-- Tapping again takes the like back. The count on the review is kept in step
-- inside the same call, so the two can never drift apart.
create or replace function review_like(rid bigint, dev text)
returns table(likes int, liked boolean)
language plpgsql as $$
declare had boolean;
begin
  select exists (select 1 from review_likes l where l.review_id = rid and l.device_id = dev) into had;
  if had then
    delete from review_likes l where l.review_id = rid and l.device_id = dev;
  else
    insert into review_likes (review_id, device_id) values (rid, dev) on conflict do nothing;
  end if;
  update reviews r
     set likes = (select count(*) from review_likes l where l.review_id = rid)
   where r.id = rid
  returning r.likes into likes;
  liked := not had;
  return next;
end $$;

-- ---------- advertising ----------
-- Yesterday by timezone, for the numbers on the advertising page: a day that
-- has finished, counted from the same statistics the owner reads.
create or replace function ads_day_stats(d date)
returns table(tz text, people bigint, games bigint)
language sql stable as $$
  select coalesce(v.tz, '') as tz,
         count(*)::bigint as people,
         coalesce(sum(vd.games), 0)::bigint as games
  from visitor_days vd
  join visitors v on v.device_id = vd.device_id
  where vd.day = d
  group by 1
$$;

-- Someone who wants to advertise leaves a way to reach them. No payment here:
-- there is nothing to take money with yet, and a dead pay button would lose
-- the enquiry as well as the payment.
create table if not exists ad_requests (
  id         bigserial primary key,
  pack       text,
  platform   text,          -- telegram | whatsapp | instagram | email
  contact    text not null, -- the handle, number or address for that platform
  site       text,          -- what they are advertising: a link or a name
  audience   text,          -- 'world' | a region key | the countries they typed
  about      text,
  lang       text,
  device_id  text,
  handled    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ad_requests_new_idx on ad_requests (created_at desc);

-- Totals for the reviews page, counted in the database rather than from
-- however many rows a page happened to fetch: the page said 382 and the game
-- said 300, and both were reading the same list through different limits.
create or replace function review_stats()
returns table(stars smallint, n bigint)
language sql stable as $$
  select stars, count(*)::bigint from reviews where not hidden group by stars
$$;

-- ---------------------------------------------------------------------------
-- Indexes deliberately NOT kept, and why. All three were dropped on 01.09.2026
-- when the free tier stood at 74% of 500 MB; they were 120 MB between them and
-- the database fell to 43%. Dropping an index removes no rows — if any of
-- these is ever needed again it can be rebuilt from the table in one command.
--
--   visit_log_device_idx (device_id, at desc) — 79 MB, scanned 8 times ever.
--     Built for the per-person page in /admin; that page reads visitor_days
--     now (see admin_person_days above), so nothing looks the log up by device.
--
--   visit_log_pkey (id) — 32 MB, never scanned. The log is written and read by
--     time; nothing addresses a row by its id.
--
--   human_matches_pkey (id) — 9 MB, never scanned. Same reason.
--
-- What remains is what is actually used: visit_log_at_idx and
-- human_matches_at_idx, both scanned constantly by the dashboard.

-- ---------------------------------------------------------------------------
-- Deleting an account (server/db.js -> deleteAccount)
--
-- No new tables: erasure is a set of deletes across the ones already here, in
-- an order the foreign keys allow. Written down because the privacy policy
-- promises exactly this list, and the two must not drift apart.
--
--   review_likes   ... by review_id, for every review the user wrote
--   reviews        ... user_id = <uid>
--   friends        ... user_id = <uid> and friend_id = <uid>  (both directions)
--   friend_requests... from_id  = <uid> and to_id     = <uid>
--   daily_progress ... key = 'u:' || <uid>
--   push_subs      ... by device_id, for every device this account signed in on
--                      (push_subs has no user_id of its own)
--   visitors       ... user_id -> null, last_nick -> null   (kept, anonymous)
--   profiles       ... id = <uid>
--   auth.users     ... supa.auth.admin.deleteUser(<uid>)
--
-- human_matches and the visit rollups stay: they hold no identifier at all,
-- and they are how the dashboard knows whether anybody is playing.

-- ---------------------------------------------------------------------------
-- Who is allowed to reach the database directly (applied 1 Sep 2026)
--
-- The site hands every browser the anon key — that is how Supabase sign-in
-- works, and the key is public by design. What is NOT by design is anything
-- that key can reach. Four tables were sitting in the API schema with row
-- level security switched off, which meant anyone who opened the page source
-- could read, rewrite and delete all of them:
--
--   reviews         every review, every star, and the owner's replies
--   review_likes
--   daily_progress
--   ad_requests     the advertisers' enquiries, contact details included
--
-- On top of that, every function in the public schema was callable with that
-- same key. Most run as their owner (SECURITY DEFINER) and therefore ignore
-- RLS by design, so friend_add, friend_remove and the whole admin_* reporting
-- set were open to the internet. The revokes for these WERE written when the
-- functions were created — but CREATE OR REPLACE resets a function's grants
-- back to the PUBLIC default, and that is what undid them.
--
-- The fix, and the rule from here on:
--
--   * every table in `public` has RLS enabled and NO policies. The browser
--     never reads a table directly — everything goes through the game server,
--     which authenticates as service_role and has BYPASSRLS. So "on with no
--     policies" shuts the public door and leaves the server's untouched.
--   * every function in `public` is revoked from public/anon/authenticated and
--     granted to service_role only.
--   * profiles keeps a public read, because the leaderboard is public, but
--     only on the columns that belong to the player. The anti-cheat marker
--     (flagged) and the nickname notice are not among them.
--   * every function has its search_path pinned, so names inside it cannot be
--     resolved against a schema the caller chose.
--
-- ---------------------------------------------------------------------------
-- points_days — today's table
--
-- The all-time board rewards having been here longest, which is a closed shop
-- to anybody who arrived this week. This is the one a single good evening can
-- reach: points won since midnight, emptied and begun again every day.
--
-- Moscow's midnight for everyone, not each reader's own. A shared board needs
-- a shared day, or two people looking at the same page are looking at two
-- different contests. The screen says which midnight it means.
--
-- Keyed by who rather than by nickname, so a name changed mid-day does not
-- split a player in two; the nick rides along so the board draws without a
-- join, and is refreshed on every write.
--   who: 'u:<uuid>' an account · 'd:<device>' a guest · 'b:<nick>' one of ours
create table if not exists public.points_days (
  day     date    not null,
  who     text    not null,
  nick    text    not null,
  kind    text    not null check (kind in ('user', 'guest', 'bot')),
  points  integer not null default 0,
  wins    integer not null default 0,
  losses  integer not null default 0,
  primary key (day, who)
);

create index if not exists points_days_board
  on public.points_days (day, points desc, wins desc, losses asc);

alter table public.points_days enable row level security;

create or replace function public.day_points(
  d date, w text, n text, k text, dp integer, win integer, loss integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.points_days as t (day, who, nick, kind, points, wins, losses)
  values (d, w, n, k, dp, win, loss)
  on conflict (day, who) do update
    set points = t.points + excluded.points,
        wins   = t.wins   + excluded.wins,
        losses = t.losses + excluded.losses,
        nick   = excluded.nick;
end $$;

-- Yesterday is worth keeping: a board that vanishes at midnight cannot be
-- looked back at, and whoever fell asleep in first place should get to see it.
-- The date arithmetic is on a Moscow date because that is what the column
-- holds — the first version compared against a timestamp and threw on every
-- call, which is the sort of thing only a run finds.
create or replace function public.day_points_sweep(keep_days integer default 14)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare gone integer;
begin
  delete from public.points_days
   where day < ((now() at time zone 'Europe/Moscow')::date - keep_days);
  get diagnostics gone = row_count;
  return gone;
end $$;

-- A flagged account keeps its history and leaves the table, here as on the
-- all-time board.
create or replace function public.day_points_drop(w text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.points_days where who = w;
end $$;

-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- player_card — one player, by the name shown on a list
--
-- Friends, the search, an incoming request, both leaderboards: every list in
-- the game prints a nickname, so the card behind all of them is looked up by
-- nickname and there is one of it. Account, then one of ours, then a guest —
-- in that order, because that is the order of "who is this really". Only an
-- account carries an id out, because only an account can be befriended.
--
-- lower(nick) = lower(q), never ILIKE. A nickname may contain an underscore
-- (997 accounts, 694 guests and 179 of ours have one) and to LIKE an
-- underscore means "any character here" — a search for Ma_rat would match
-- Marrat and hand back a stranger's card. Escaping works in Postgres but has
-- to survive the API layer to do so; an exact comparison has nothing to
-- escape and cannot be got wrong.
create or replace function public.player_card(q text)
returns table (
  kind text, id uuid, nick text, points integer,
  wins integer, losses integer, streak integer, streak_best integer,
  since timestamptz, place integer
)
language plpgsql security definer set search_path = public stable
as $$
declare n text := lower(trim(coalesce(q, '')));
begin
  if length(n) < 1 or length(n) > 40 then return; end if;
  return query
  with found as (
    (select 'user'::text as kind, p.id, p.nick, coalesce(p.points,0) as points,
            p.wins, p.losses, p.streak, p.streak_best, p.created_at as since
       from public.profiles p
      where lower(p.nick) = n and p.flagged is not true limit 1)
    union all
    (select 'bot', null::uuid, b.nick, coalesce(b.points,0),
            b.wins, b.losses, null::integer, null::integer, null::timestamptz
       from public.bot_players b where lower(b.nick) = n limit 1)
    union all
    -- a guest's name is not unique the way an account's is, so the one who
    -- played most recently is the one the list meant
    (select 'guest', null::uuid, v.last_nick, coalesce(v.points,0),
            null::integer, null::integer, v.streak, v.streak_best, v.first_seen
       from public.visitors v
      where lower(v.last_nick) = n and v.flagged is not true
      order by v.last_seen desc limit 1)
  ),
  pick as (
    select * from found
     order by case found.kind when 'user' then 1 when 'bot' then 2 else 3 end limit 1
  )
  select f.kind, f.id, f.nick, f.points, f.wins, f.losses, f.streak, f.streak_best, f.since,
         (select count(*)::integer from public.profiles p2
           where p2.points > f.points and p2.flagged is not true)
       + (select count(*)::integer from public.bot_players b2 where b2.points > f.points)
       + 1 as place
    from pick f;
end $$;

-- ---------------------------------------------------------------------------
-- AFTER ANY `create or replace function` IN THIS FILE, RE-RUN THIS:
--
--   do $$
--   declare fn record;
--   begin
--     for fn in select p.oid::regprocedure as sig
--               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--               where n.nspname = 'public' and p.prokind = 'f'
--     loop
--       execute format('revoke all on function %s from public, anon, authenticated', fn.sig);
--       execute format('grant execute on function %s to service_role', fn.sig);
--     end loop;
--   end $$;
--
-- To check at any time that nothing has slipped: both of these must be 0.
--
--   select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
--     where n.nspname='public' and c.relkind='r' and c.relrowsecurity = false;
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--     where n.nspname='public' and p.prokind='f'
--       and has_function_privilege('anon', p.oid, 'EXECUTE');

-- ---------- Premium (13 Nov 2026), paid through lava.top — see server/premium.js ----------
alter table public.profiles add column if not exists premium_until timestamptz;
create table if not exists public.premium_contracts (
  contract_id text primary key,
  parent_id   text,
  user_id     uuid references public.profiles(id) on delete set null,
  email       text not null,
  plan        text not null check (plan in ('month','half','year')),  -- 'half' added 24 Nov 2026
  status      text not null default 'new',
  paid_until  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists premium_contracts_email on public.premium_contracts (lower(email));
create index if not exists premium_contracts_user on public.premium_contracts (user_id);
alter table public.premium_contracts enable row level security;
create table if not exists public.premium_events (
  id bigserial primary key, event_type text not null, contract_id text not null,
  email text, amount numeric, currency text, outcome text, payload jsonb,
  created_at timestamptz not null default now(),
  unique (event_type, contract_id)
);
alter table public.premium_events enable row level security;
revoke all on public.premium_contracts, public.premium_events from public, anon, authenticated;
revoke all on sequence public.premium_events_id_seq from public, anon, authenticated;
grant all on public.premium_contracts, public.premium_events to service_role;
grant usage, select on sequence public.premium_events_id_seq to service_role;

-- Closed test of the Google Play app (from 26 Nov 2026). Players on Android
-- leave the Google address they use in the Play Store; the owner uploads the
-- list to Play Console, which needs 12 testers for 14 days before the app can
-- go public. Days are counted when the player opens the app itself (the TWA),
-- and the first 50 to reach 14 get a month of Premium.
create table if not exists public.android_testers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  gmail text,
  created_at timestamptz not null default now(),
  app_days integer not null default 0,
  app_first timestamptz,
  app_last date,
  premium_given_at timestamptz
);
alter table public.android_testers enable row level security;
revoke all on public.android_testers from anon, authenticated;


-- ============ privacy and access (22 Dec 2026) ============
-- complaints about content and withdrawals from a Premium contract
create table if not exists public.player_requests (
  id bigint generated by default as identity primary key,
  kind text not null check (kind in ('withdraw','report')),
  created_at timestamptz not null default now(),
  user_id uuid references public.profiles(id) on delete set null,
  nick text, email text,
  target text,                 -- nick reported, or the contract withdrawn from
  review_id bigint references public.reviews(id) on delete set null,
  reason text, note text,
  done_at timestamptz
);
create index if not exists player_requests_open_idx on public.player_requests (created_at desc) where done_at is null;
create index if not exists player_requests_user_idx on public.player_requests (user_id);
alter table public.player_requests enable row level security;

-- everything a deleted account leaves behind, in one transaction
create or replace function public.forget_account(uid uuid, mail text) returns void
language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare devs text[]; dev text; fresh text; liked bigint[];
begin
  select coalesce(array_agg(device_id), '{}') into devs from visitors where user_id = uid;
  delete from cup_players where user_id = uid;
  delete from points_days  where who = 'u:'||uid or who in (select 'd:'||x from unnest(devs) x);
  delete from tourney_wins where who = 'u:'||uid or who in (select 'd:'||x from unnest(devs) x);
  delete from daily_progress where key = 'u:'||uid or key in (select 'd:'||x from unnest(devs) x);
  delete from reviews where user_id = uid or (user_id is null and device_id = any(devs));
  with gone as (delete from review_likes where device_id = any(devs) returning review_id)
    select coalesce(array_agg(distinct review_id), '{}') into liked from gone;
  update reviews r set likes = (select count(*) from review_likes l where l.review_id = r.id) where r.id = any(liked);
  delete from push_subs where device_id = any(devs);
  delete from app_devices where user_id = uid or device_id = any(devs);
  delete from player_requests where user_id = uid and kind = 'report';
  update ad_requests set device_id = null where device_id = any(devs);
  if coalesce(mail,'') <> '' then
    delete from premium_hooks where lower(body->'buyer'->>'email') = lower(mail);
    update premium_events set payload = null where lower(email) = lower(mail);
  end if;
  -- the counters stay, under a number nobody holds
  foreach dev in array devs loop
    fresh := gen_random_uuid()::text;
    update visitors set device_id = fresh, user_id = null, last_nick = null, points = 0,
      streak = 0, streak_best = 0, streak_day = null, streak_prev = 0, points_today = 0 where device_id = dev;
    update visitor_days set device_id = fresh where device_id = dev;
    update visit_log    set device_id = fresh where device_id = dev;
  end loop;
end $$;

-- the retention periods promised in the privacy policy
create or replace function public.privacy_sweep() returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare r jsonb := '{}'; n int; year_ago timestamptz := now() - interval '12 months';
begin
  delete from visitors where user_id is null and last_seen < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('visitors',n);
  delete from visitor_days where day < year_ago::date; get diagnostics n = row_count; r := r||jsonb_build_object('visitor_days',n);
  delete from visit_log where at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('visit_log',n);
  delete from app_devices where last_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('app_devices',n);
  delete from ad_requests where created_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('ad_requests',n);
  update android_testers set gmail = null where gmail is not null and created_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('tester_mail',n);
  delete from cup_players where updated_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('cup_players',n);
  delete from tourney_wins where updated_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('tourney_wins',n);
  delete from player_requests where done_at < year_ago; get diagnostics n = row_count; r := r||jsonb_build_object('requests',n);
  delete from premium_hooks where at < now() - interval '90 days'; get diagnostics n = row_count; r := r||jsonb_build_object('premium_hooks',n);
  return r;
end $$;
revoke all on function public.forget_account(uuid,text), public.privacy_sweep() from public, anon, authenticated;
grant execute on function public.forget_account(uuid,text), public.privacy_sweep() to service_role;

-- the browser never talks to the tables, only to our server
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public;
drop policy if exists "profiles are readable by everyone" on public.profiles;
