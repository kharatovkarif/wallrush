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

-- (the owner's admin reads all this through the admin_* functions at the end)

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
--     now (see admin_person at the end), so nothing looks the log up by device.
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

-- ============ the owner's admin (24 Dec 2026) ============
-- Everything the admin shows is added up here and comes back as one JSON
-- value: a plain select stops at 1000 rows without saying so. All of it only
-- reads (admin_rename aside), is called by the server alone, and is kept in
-- its memory for minutes (server/admin-data.js), so opening a page costs the
-- database nothing most of the time. Every day here is a Moscow day.

-- the door a new player came through, from visitors.source
create or replace function public.admin_src(s text) returns text
language sql immutable set search_path = '' as $$
  select case
    when coalesce(s, '') = '' then 'none'
    when s = 'direct' then 'direct'
    when s = 'ref:online.wallrush.twa' then 'app'
    when s = 'ig' or s like '%instagram%' then 'instagram'
    when s like '%tiktok%' then 'tiktok'
    when s = 'fb' or s like '%facebook%' then 'facebook'
    when s ~ '(messenger|line\.android|teams\.)' then 'other'
    when s = 'google' or s ~ '^ref:(www\.)?google\.' or s like 'ref:com.google.%' then 'google'
    when s ~ '(yandex|ya\.ru|bing|duckduckgo|search|yahoo|brave|ecosia|coccoc|naver|qwant|baidu)' then 'search'
    else 'other' end
$$;

-- New players by day and door: how many, how many played at least one game,
-- signed up, came back the next day, came back within a week.
create or replace function public.admin_growth(from_day date) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with n as (
    select device_id, (first_seen at time zone 'Europe/Moscow')::date d, admin_src(source) s,
           games > 0 played, user_id is not null reg
    from visitors where first_seen >= from_day::timestamp at time zone 'Europe/Moscow'
  ), b as (
    select n.device_id, n.d, n.s, n.played, n.reg,
           coalesce(bool_or(v.day = n.d + 1), false) b1, count(v.day) > 0 b7
    from n left join visitor_days v
      on v.device_id = n.device_id and v.day > n.d and v.day <= n.d + 7 and v.day > from_day
    group by 1, 2, 3, 4, 5
  ), g as (
    select d, s, count(*) n, count(*) filter (where played) p, count(*) filter (where reg) r,
           count(*) filter (where b1) b1, count(*) filter (where b7) b7
    from b group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('d', d, 's', s, 'n', n, 'p', p, 'r', r, 'b1', b1, 'b7', b7) order by d, s), '[]') from g
$$;

-- today so far against yesterday up to the same minute, and what is waiting
create or replace function public.admin_home() returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with t as (select now() n1, date_trunc('day', now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow' n0),
  w as (select n0, n1, n0 - interval '1 day' p0, n1 - interval '1 day' p1 from t),
  l as (select count(distinct device_id) filter (where at >= n0) people, count(distinct device_id) filter (where at < p1) people0,
               count(*) filter (where at >= n0 and kind = 'game') games, count(*) filter (where at < p1 and kind = 'game') games0
        from visit_log, w where at >= p0 and kind in ('game', 'visit')),
  v as (select count(*) filter (where first_seen >= n0) fresh, count(*) filter (where first_seen < p1) fresh0
        from visitors, w where first_seen >= p0),
  h as (select count(*) filter (where at >= n0) live, count(*) filter (where at < p1) live0 from human_matches, w where at >= p0),
  a as (select count(*) filter (where first_at >= n0) app, count(*) filter (where first_at >= p0 and first_at < p1) app0,
               count(*) filter (where last_at >= n1 - interval '7 days') app_week, count(*) app_all from app_devices, w),
  r as (select count(*) filter (where created_at >= n0) regs, count(*) filter (where created_at < p1) regs0 from profiles, w where created_at >= p0),
  q as (select count(*) filter (where kind = 'withdraw') refunds, min(created_at) filter (where kind = 'withdraw') refund_at,
               count(*) filter (where kind = 'report') reports from player_requests where done_at is null),
  s as (select count(*) reviews, count(*) filter (where stars <= 3) bad from reviews
        where reply is null and not hidden and coalesce(body, '') <> '' and created_at > now() - interval '30 days'),
  d as (select count(*) took, count(*) filter (where done) did from daily_progress where day = (now() at time zone 'Europe/Moscow')::date)
  select to_jsonb(l) || to_jsonb(v) || to_jsonb(h) || to_jsonb(a) || to_jsonb(r) || to_jsonb(q) || to_jsonb(s) || to_jsonb(d)
  from l, v, h, a, r, q, s, d
$$;

-- The app from Google Play: first launches by day, and who comes back. "Fresh"
-- are those who had never been on the site before: the two groups behave
-- differently and must not be averaged into each other.
create or replace function public.admin_app(from_day date) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with a as (
    select d.device_id, (d.first_at at time zone 'Europe/Moscow')::date d, d.last_at, v.tz,
           v.device_id is null or v.first_seen >= d.first_at - interval '1 hour' fresh
    from app_devices d left join visitors v using (device_id)
  ), b as (
    select a.device_id, a.d, a.fresh, coalesce(bool_or(x.day = a.d + 1), false) b1, count(x.day) > 0 b7
    from a left join visitor_days x on x.device_id = a.device_id and x.day > a.d and x.day <= a.d + 7
    where a.d >= from_day group by 1, 2, 3
  ), g as (
    select d, count(*) n, count(*) filter (where fresh) f,
           count(*) filter (where fresh and b1) f1, count(*) filter (where fresh and b7) f7,
           count(*) filter (where not fresh and b1) o1, count(*) filter (where not fresh and b7) o7
    from b group by 1
  )
  select jsonb_build_object(
    'days', (select coalesce(jsonb_agg(to_jsonb(g) order by d), '[]') from g),
    'all', (select count(*) from a),
    'day', (select count(*) from a where last_at > now() - interval '1 day'),
    'week', (select count(*) from a where last_at > now() - interval '7 days'),
    'places', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from (select tz, count(*) n from a where tz is not null group by 1) z))
$$;

-- where players are, by time zone: new in the period, in the one before it,
-- and everybody who came at least once
create or replace function public.admin_places(days integer) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with w as (select (now() at time zone 'Europe/Moscow')::date::timestamp at time zone 'Europe/Moscow' t),
  g as (
    select tz, count(*) filter (where last_seen >= t - days * interval '1 day') a,
           count(*) filter (where first_seen >= t - days * interval '1 day' and first_seen < t) n,
           count(*) filter (where first_seen >= t - 2 * days * interval '1 day' and first_seen < t - days * interval '1 day') p
    from visitors, w where last_seen >= t - 2 * days * interval '1 day' and coalesce(tz, '') <> '' group by 1
  )
  select coalesce(jsonb_agg(to_jsonb(g)), '[]') from g
$$;

-- the exact addresses behind the doors, for whoever wants to look closer
create or replace function public.admin_sites(from_day date) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  select coalesce(jsonb_agg(to_jsonb(g)), '[]') from (
    select source s, admin_src(source) g, count(*) n from visitors
    where first_seen >= from_day::timestamp at time zone 'Europe/Moscow' and coalesce(source, '') <> ''
    group by 1 order by 3 desc limit 60) g
$$;

/* Lists of people, one row a person: an account with everything it plays on
   put together, or a guest's device. who = 'u:<uuid>' or 'd:<device>'. */
create or replace function public.admin_people(kind text, q text default '', lim integer default 50, off integer default 0) returns jsonb
language plpgsql stable set search_path = 'public', 'pg_temp' as $$
declare
  ids text[]; uids uuid[]; devs text[];
  today date := (now() at time zone 'Europe/Moscow')::date;
  pat text := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  lim := least(greatest(lim, 1), 200); off := greatest(off, 0);
  if kind = 'find' then
    select array_agg(w order by ex desc, pts desc) into ids from (
      select 'u:' || p.id w, lower(p.nick) = lower(q) ex, p.points pts from profiles p where p.nick ilike pat
      union all
      select 'd:' || v.device_id, lower(v.last_nick) = lower(q), v.points from visitors v where v.user_id is null and v.last_nick ilike pat
      order by 2 desc, 3 desc limit lim offset off) x;
  elsif kind = 'new' then
    select array_agg(w order by t desc) into ids from (
      select coalesce('u:' || user_id, 'd:' || device_id) w, max(first_seen) t from visitors
      where first_seen > now() - interval '14 days' group by 1 order by 2 desc limit lim offset off) x;
  elsif kind = 'seen' then
    select array_agg(w order by t desc) into ids from (
      select coalesce('u:' || user_id, 'd:' || device_id) w, max(last_seen) t from visitors
      where last_seen > now() - interval '3 days' group by 1 order by 2 desc limit lim offset off) x;
  elsif kind = 'acc' then
    select array_agg(w order by t desc) into ids from (
      select 'u:' || id w, created_at t from profiles order by 2 desc limit lim offset off) x;
  elsif kind = 'top' then
    select array_agg(w order by t desc) into ids from (
      select 'u:' || id w, points t from profiles where not flagged order by 2 desc, id limit lim offset off) x;
  elsif kind = 'premium' then
    select array_agg(w order by t) into ids from (
      select 'u:' || id w, premium_until t from profiles where premium_until > now() order by 2, id limit lim offset off) x;
  elsif kind = 'off' then
    select array_agg(w order by t desc) into ids from (
      select 'u:' || id w, points t from profiles where flagged
      union all select 'd:' || device_id, points from visitors where flagged and user_id is null
      order by 2 desc limit lim offset off) x;
  elsif kind = 'app' then
    select array_agg(w order by pr desc, t desc) into ids from (
      select w, bool_or(coalesce(p.premium_until > now(), false)) pr, max(t) t from (
        select coalesce('u:' || coalesce(d.user_id, v.user_id), 'd:' || d.device_id) w, coalesce(d.user_id, v.user_id) u, d.last_at t
        from app_devices d left join visitors v using (device_id)
        union all select 'u:' || user_id, user_id, app_last::timestamptz from android_testers where app_days > 0) z
      left join profiles p on p.id = z.u group by 1 order by 2 desc, 3 desc limit lim offset off) x;
  else
    select array_agg(w order by g desc) into ids from (
      select coalesce('u:' || v.user_id, 'd:' || x.device_id) w, sum(x.games) g
      from visitor_days x join visitors v using (device_id)
      where x.day > today - 7 group by 1 order by 2 desc limit lim offset off) x;
  end if;

  select array_agg(substr(w, 3)::uuid) filter (where w like 'u:%'), array_agg(substr(w, 3)) filter (where w like 'd:%')
    into uids, devs from unnest(ids) w;

  return (
    with dv as materialized (
      select v.*, coalesce('u:' || v.user_id, 'd:' || v.device_id) w from visitors v
      where v.device_id = any(devs) or v.user_id = any(uids)
    ), agg as (
      select w, sum(games) games, sum(visits) visits, min(first_seen) first, max(last_seen) last,
             (array_agg(tz order by last_seen desc) filter (where coalesce(tz, '') <> ''))[1] tz,
             (array_agg(source order by first_seen) filter (where coalesce(source, '') <> ''))[1] src,
             (array_agg(last_nick order by last_seen desc) filter (where last_nick is not null))[1] nick,
             max(points) points, bool_or(flagged) flagged
      from dv group by 1
    ), wk as (
      select dv.w, sum(x.games) games from dv join visitor_days x on x.device_id = dv.device_id and x.day > today - 7 group by 1
    ), ap as (
      select coalesce('u:' || coalesce(d.user_id, dv.user_id), 'd:' || d.device_id) w, min(d.first_at) first, max(d.last_at) last
      from app_devices d left join dv using (device_id) where d.user_id = any(uids) or d.device_id in (select device_id from dv) group by 1
    ), pr as (
      select user_id, min(created_at) since, array_agg(distinct case when contract_id like '%:%' then split_part(contract_id, ':', 1) else plan end) why
      from premium_contracts where user_id = any(uids) and paid_until > now() and status <> 'refunded' group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'who', k.w, 'nick', coalesce(p.nick, agg.nick), 'acc', p.id is not null,
      'games', coalesce(agg.games, 0), 'week', coalesce(wk.games, 0), 'visits', coalesce(agg.visits, 0),
      'first', coalesce(agg.first, p.created_at), 'last', agg.last, 'since', p.created_at, 'tz', agg.tz, 'src', admin_src(agg.src),
      'points', coalesce(p.points, agg.points, 0), 'wins', p.wins, 'losses', p.losses,
      'off', coalesce(p.flagged, agg.flagged, false), 'app', ap.first, 'app_last', ap.last,
      'prem', case when p.premium_until > now() then p.premium_until end, 'prem_from', pr.since, 'prem_why', pr.why) order by k.o), '[]')
    from unnest(ids) with ordinality k(w, o)
    left join profiles p on k.w = 'u:' || p.id
    left join agg on agg.w = k.w left join wk on wk.w = k.w left join ap on ap.w = k.w left join pr on pr.user_id = p.id);
end $$;

-- everything about one person, on one page
create or replace function public.admin_person(who text) returns jsonb
language plpgsql stable set search_path = 'public', 'pg_temp' as $$
declare uid uuid; devs text[]; nm text; today date := (now() at time zone 'Europe/Moscow')::date;
begin
  if who ~ '^u:[0-9a-f-]{36}$' then uid := substr(who, 3)::uuid;
  else
    select user_id into uid from visitors where device_id = substr(who, 3);
    if uid is null then devs := array[substr(who, 3)]; end if;
  end if;
  if uid is not null then
    select coalesce(array_agg(device_id), '{}') into devs from visitors where user_id = uid;
    select nick into nm from profiles where id = uid;
  else
    select last_nick into nm from visitors where device_id = devs[1];
  end if;
  return jsonb_build_object(
    'id', uid,
    'profile', (select to_jsonb(p) from (select nick, wins, losses, points, streak, streak_best, streak_day, created_at, flagged, premium_until, nick_notice,
        (select count(*) from profiles b where b.points > a.points and not b.flagged) + (select count(*) from bot_players b where b.points > a.points) + 1 place
        from profiles a where id = uid) p),
    'devices', (select coalesce(jsonb_agg(to_jsonb(d) order by d.last_seen desc), '[]') from (
        select v.device_id, v.first_seen, v.last_seen, v.visits, v.games, v.last_nick, v.lang, v.tz, v.source, admin_src(v.source) src, v.points, v.streak,
               v.flagged, v.installed_at, a.first_at app_first, a.last_at app_last
        from visitors v left join app_devices a using (device_id) where v.device_id = any(devs)) d),
    'days', (select coalesce(jsonb_agg(to_jsonb(x) order by x.day), '[]') from (
        select vd.day, sum(vd.games) games, sum(vd.visits) visits from generate_series(today - 59, today, interval '1 day') g
        join visitor_days vd on vd.day = g::date and vd.device_id = any(devs) group by 1) x),
    'premium', (select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc), '[]') from (
        select contract_id, plan, status, paid_until, created_at from premium_contracts where user_id = uid and paid_until is not null) c),
    'opened', (select count(*) from premium_contracts where user_id = uid and paid_until is null),
    'reports', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]') from (
        select id, kind, created_at, reason, note, done_at from player_requests where kind = 'report' and lower(target) = lower(nm)) r),
    'reviews', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]') from (
        select id, stars, body, hidden, reply, created_at from reviews where user_id = uid or device_id = any(devs)) r),
    'friends', (select count(*) from friends where user_id = uid),
    'push', (select count(*) from push_subs where device_id = any(devs)),
    'cup', (select to_jsonb(c) from (select country, points, wins from cup_players where user_id = uid order by season desc limit 1) c));
end $$;

-- Premium: how often the payment page is opened, what was paid, who has it
create or replace function public.admin_money(from_day date) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with c as (select *, contract_id like '%:%' gift from premium_contracts),
  e as (select id, event_type t, contract_id, email, amount, currency, outcome, created_at,
               event_type like '%payment.success' paid, event_type ~* 'refund|chargeback' back from premium_events),
  o as (select (created_at at time zone 'Europe/Moscow')::date d, count(*) n, count(distinct user_id) people from c
        where not gift and created_at >= from_day::timestamp at time zone 'Europe/Moscow' group by 1),
  y as (select (created_at at time zone 'Europe/Moscow')::date d, count(*) n from e
        where paid and created_at >= from_day::timestamp at time zone 'Europe/Moscow' group by 1)
  select jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('d', coalesce(o.d, y.d), 'opened', coalesce(o.n, 0), 'people', coalesce(o.people, 0), 'paid', coalesce(y.n, 0)) order by coalesce(o.d, y.d)), '[]') from o full join y on y.d = o.d),
    'opened', (select count(*) from c where not gift), 'openers', (select count(distinct user_id) from c where not gift),
    'paid', (select count(*) from e where paid),
    'sums', (select coalesce(jsonb_object_agg(currency, s), '{}') from (select coalesce(currency, 'USD') currency, sum(amount) s from e where paid group by 1) z),
    'sums30', (select coalesce(jsonb_object_agg(currency, s), '{}') from (select coalesce(currency, 'USD') currency, sum(amount) s from e where paid and created_at > now() - interval '30 days' group by 1) z),
    'now', (select count(*) from profiles where premium_until > now()),
    'bought', (select count(distinct user_id) from c where not gift and paid_until > now() and status <> 'refunded'),
    'subs', (select coalesce(jsonb_agg(to_jsonb(s) order by s.paid_until desc), '[]') from (
        select c.contract_id, c.user_id, p.nick, c.email, c.plan, c.status, c.paid_until, c.created_at from c left join profiles p on p.id = c.user_id
        where not gift and paid_until is not null) s),
    'gifts', (select coalesce(jsonb_agg(to_jsonb(g) order by g.until), '[]') from (
        select split_part(contract_id, ':', 1) why, max(paid_until) until, count(distinct user_id) n from c where gift and paid_until > now() group by 1, (paid_until at time zone 'Europe/Moscow')::date) g),
    'events', (select coalesce(jsonb_agg(to_jsonb(v) order by v.id desc), '[]') from (
        select e.id, e.t, e.amount, e.currency, e.outcome, e.created_at, e.email, p.nick, p.id uid from e
        left join c on c.contract_id = e.contract_id left join profiles p on p.id = c.user_id order by e.id desc limit 60) v),
    'late', (select coalesce(jsonb_agg(coalesce(p.nick, c.email)), '[]') from c left join profiles p on p.id = c.user_id
        where c.status = 'renew_off' and c.paid_until > now() and c.paid_until < now() + interval '2 days'),
    'refused', (select coalesce(jsonb_agg(to_jsonb(h)), '[]') from (select at, status from premium_hooks where reason = 'cancel_failed' order by id desc limit 3) h),
    'last_opened', (select max(created_at) from c where not gift))
$$;

-- complaints and refunds, with what each one is about
create or replace function public.admin_asks() returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  select coalesce(jsonb_agg(to_jsonb(z) order by z.done_at is not null, z.id desc), '[]') from (
    select r.*, v.body review, v.stars, v.hidden, v.user_id review_uid, v.device_id review_dev,
           (select 'u:' || p.id from profiles p where r.review_id is null and r.kind = 'report' and lower(p.nick) = lower(r.target)) target_who,
           (select p.flagged from profiles p where lower(p.nick) = lower(r.target)) target_off,
           (select p.nick from profiles p where p.id = r.user_id) from_nick
    from player_requests r left join reviews v on v.id = r.review_id
    where r.done_at is null or r.done_at > now() - interval '60 days' order by r.done_at is not null, r.id desc limit 200) z
$$;

/* Who plays more than a person can (150+ games in one day, last 7 days), and
   who wins more than a person does. Shown to the owner, never acted on here. */
create or replace function public.admin_heavy() returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  select jsonb_build_object(
    'many', (select coalesce(jsonb_agg(to_jsonb(a) order by a.top desc), '[]') from (
      select d.who, (array_agg(d.nick order by d.day desc))[1] nick, count(*) days, max(d.wins + d.losses) top,
             sum(d.wins + d.losses) games, sum(d.wins) wins, sum(d.points) points,
             bool_or(coalesce(p.flagged, false)) "off"
      from points_days d left join profiles p on d.who = 'u:' || p.id
      where d.day > (now() at time zone 'Europe/Moscow')::date - 7 and d.kind <> 'bot' and d.wins + d.losses >= 150
      group by 1 order by 4 desc limit 40) a),
    'wins', (select coalesce(jsonb_agg(to_jsonb(b)), '[]') from (
      select 'u:' || id who, nick, points, wins, losses from (
        select id, nick, points, wins, losses from profiles where not flagged order by points desc limit 300) t
      where wins + losses >= 800 and wins >= 0.88 * (wins + losses) order by points desc limit 40) b))
$$;

-- when the site was silent for ten minutes or more: at two dozen events a
-- minute that is a stop, not a quiet hour. The log keeps seven days.
create or replace function public.admin_health() returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  select jsonb_build_object(
    'gaps', (select coalesce(jsonb_agg(jsonb_build_object('from', at, 'to', nx) order by at desc), '[]') from (
      select at, lead(at) over (order by at) nx from visit_log where at > now() - interval '7 days' and kind in ('game', 'visit')) x
      where nx - at > interval '10 minutes'),
    'last', (select max(at) from visit_log where at > now() - interval '1 day'),
    'size', pg_database_size(current_database()),
    'push', (select count(*) from push_subs))
$$;

-- lifetime figures, from the permanent rollup: visit_log keeps seven days
create or replace function public.admin_totals()
returns table (people bigint, games bigint, humans bigint, installs bigint, regs bigint)
language sql stable set search_path = 'public', 'pg_temp' as $$
  select (select count(*) from visitors), (select coalesce(sum(games), 0) from visitor_days), (select count(*) from human_matches),
         (select count(*) from visitors where installed_at is not null), (select count(*) from profiles)
$$;

-- people and games in equal slices of time: the hours of one day
create or replace function public.admin_buckets(from_ts timestamptz, to_ts timestamptz, bucket_secs integer, offset_secs integer default 0)
returns table (bucket bigint, people bigint, games bigint)
language sql stable set search_path = 'public', 'pg_temp' as $$
  select floor((extract(epoch from at) + offset_secs) / bucket_secs)::bigint, count(distinct device_id), count(*) filter (where kind = 'game')
  from visit_log where at >= from_ts and at < to_ts group by 1
$$;

-- how many players stand on each rank and how many keep a streak alive;
-- somebody with an account is counted once, by the account
create or replace function public.admin_levels(mins integer[]) returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  with p as (
    select points, streak, streak_best, streak_day from profiles
    union all select points, streak, streak_best, streak_day from visitors where user_id is null and games > 0
  ), r as (select width_bucket(points, mins) i, count(*) n from p group by 1)
  select jsonb_build_object(
    'ranks', (select jsonb_agg(coalesce(r.n, 0) order by m.i) from generate_series(1, cardinality(mins)) m(i) left join r on r.i = m.i),
    'alive', count(*) filter (where on_), 'three', count(*) filter (where on_ and streak >= 3),
    'week', count(*) filter (where on_ and streak >= 7), 'best', max(streak_best))
  from (select *, streak > 0 and streak_day >= (now() at time zone 'Europe/Moscow')::date - 1 on_ from p) x
$$;

-- friends called by a link and those who came by it, 7 days (as long as the log)
create or replace function public.admin_invites() returns jsonb
language sql stable set search_path = 'public', 'pg_temp' as $$
  select jsonb_build_object('called', count(*) filter (where kind = 'invite_share'), 'came', count(*) filter (where kind = 'invite_join'))
  from visit_log where at > now() - interval '7 days' and kind in ('invite_share', 'invite_join')
$$;

/* A nickname that breaks the rules, replaced by the owner. The player reads
   about it once in the game (nick_notice). Taken names are refused by the
   unique index. */
create or replace function public.admin_rename(uid uuid, new_nick text) returns text
language plpgsql set search_path = 'public', 'pg_temp' as $$
declare old text;
begin
  select nick into old from profiles where id = uid for update;
  if old is null then return null; end if;
  update profiles set nick = new_nick, nick_notice = old where id = uid;
  update visitors set last_nick = new_nick where user_id = uid;
  update points_days set nick = new_nick where who = 'u:' || uid;
  update tourney_wins set nick = new_nick where who = 'u:' || uid;
  update cup_players set nick = new_nick where user_id = uid;
  update reviews set nick = new_nick where user_id = uid;
  return old;
end $$;

do $$ declare f text; begin
  foreach f in array array['admin_src(text)', 'admin_growth(date)', 'admin_home()', 'admin_app(date)', 'admin_places(integer)', 'admin_sites(date)',
    'admin_people(text,text,integer,integer)', 'admin_person(text)', 'admin_money(date)', 'admin_asks()', 'admin_heavy()', 'admin_health()', 'admin_totals()', 'admin_buckets(timestamptz,timestamptz,integer,integer)', 'admin_levels(integer[])', 'admin_invites()', 'admin_rename(uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
