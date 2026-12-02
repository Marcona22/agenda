-- =====================================================================
-- Agenda — Supabase schema (phase 1)
-- Run once in Supabase → SQL Editor → New query → Run.
-- Safe to re-run: every statement is idempotent.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  user_id     uuid primary key default auth.uid()
              references auth.users (id) on delete cascade,
  areas       jsonb not null default '[]'::jsonb,
  cap         int   not null default 6,
  work_start  smallint not null default 540,       -- working hours, minutes from midnight (9:00)
  work_end    smallint not null default 1080,      -- 18:00
  break_start smallint not null default 780,       -- 13:00 (break_start = break_end: no break)
  break_end   smallint not null default 840,       -- 14:00
  updated_at  timestamptz not null default now(),  -- client edit time (last-writer-wins key)
  synced_at   timestamptz not null default now(),  -- server receive time (incremental download)
  constraint profiles_areas_is_array check (jsonb_typeof(areas) = 'array' and jsonb_array_length(areas) <= 50),
  constraint profiles_cap_range      check (cap between 1 and 16),
  constraint profiles_work_hours     check (work_start between 0 and 1439 and work_end between 1 and 1440 and work_start < work_end),
  constraint profiles_break          check (break_start between 0 and 1440 and break_end between 0 and 1440 and break_start <= break_end)
);

create table if not exists public.tasks (
  user_id       uuid not null default auth.uid()
                references auth.users (id) on delete cascade,
  id            text not null,
  title         text not null default '',
  area_id       text not null default '',
  due_date      date,
  due_time      time,
  priority      smallint not null default 0,
  status        text not null default 'todo',
  waiting_for   text not null default '',
  estimate_min  int  not null default 0,
  recurrence    text not null default '',
  kind          text not null default '',            -- '' = task, 'app' = appointment
  checklist    jsonb not null default '[]'::jsonb,
  notes         text not null default '',
  done          boolean not null default false,
  done_at       timestamptz,
  deleted_at    timestamptz,                         -- soft delete (tombstone) so deletions sync too
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),  -- client edit time (last-writer-wins key)
  synced_at     timestamptz not null default now(),  -- server receive time (incremental download)

  -- (user_id, id): the same task id may exist for two different accounts
  -- (e.g. the same backup imported twice) without colliding.
  primary key (user_id, id),

  constraint tasks_id_format     check (id ~ '^[A-Za-z0-9_.~:@+-]{1,120}$'),
  constraint tasks_title_len     check (char_length(title) <= 300),
  constraint tasks_area_len      check (char_length(area_id) <= 60),
  constraint tasks_priority      check (priority between 0 and 3),
  constraint tasks_status        check (status in ('todo', 'doing', 'wait')),
  constraint tasks_waiting_len   check (char_length(waiting_for) <= 80),
  constraint tasks_estimate      check (estimate_min between 0 and 1440),
  constraint tasks_recurrence    check (recurrence in ('', 'd', 'wd', 'w', 'm')),
  constraint tasks_kind          check (kind in ('', 'app')),
  constraint tasks_checklist     check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 40),
  constraint tasks_notes_len     check (char_length(notes) <= 4000),
  constraint tasks_done_at       check (done or done_at is null)
);

-- ---------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------

create index if not exists tasks_user_done_due_idx on public.tasks (user_id, done, due_date);
create index if not exists tasks_user_synced_idx   on public.tasks (user_id, synced_at);

-- ---------------------------------------------------------------------
-- 3. Timestamps + last-writer-wins
--
-- updated_at is the moment the edit was made on the device (it may reach
-- the server much later, after an offline period). The trigger:
--   * never accepts a timestamp more than 2 minutes in the future
--     (a device with a wrong clock cannot win forever);
--   * silently drops an UPDATE that is older than what is stored
--     (last-writer-wins: an old offline edit never overwrites a newer one);
--   * always stamps synced_at with server time, used by clients to fetch
--     "everything that changed since I last looked".
-- ---------------------------------------------------------------------

create or replace function public.agenda_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.updated_at is null or new.updated_at > now() + interval '2 minutes' then
    new.updated_at := now();
  end if;

  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at then
      return null;                       -- stale write: keep the newer row
    end if;
    new.user_id := old.user_id;          -- ownership can never change
  end if;

  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch
  before insert or update on public.tasks
  for each row execute function public.agenda_touch();

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch
  before insert or update on public.profiles
  for each row execute function public.agenda_touch();

-- ---------------------------------------------------------------------
-- 4. Row Level Security: each user sees and edits only their own rows
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.tasks    enable row level security;

-- Anonymous (not signed-in) visitors get no access at all.
revoke all on public.profiles from anon;
revoke all on public.tasks    from anon;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.tasks    to authenticated;

drop policy if exists "profiles: select own" on public.profiles;
drop policy if exists "profiles: insert own" on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
drop policy if exists "profiles: delete own" on public.profiles;

create policy "profiles: select own" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "profiles: insert own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "profiles: update own" on public.profiles
  for update to authenticated using ((select auth.uid()) = user_id)
                              with check ((select auth.uid()) = user_id);
create policy "profiles: delete own" on public.profiles
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "tasks: select own" on public.tasks;
drop policy if exists "tasks: insert own" on public.tasks;
drop policy if exists "tasks: update own" on public.tasks;
drop policy if exists "tasks: delete own" on public.tasks;

create policy "tasks: select own" on public.tasks
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "tasks: insert own" on public.tasks
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "tasks: update own" on public.tasks
  for update to authenticated using ((select auth.uid()) = user_id)
                              with check ((select auth.uid()) = user_id);
create policy "tasks: delete own" on public.tasks
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------
-- 5. Realtime: broadcast row changes (RLS still applies to subscribers)
-- ---------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tasks') then
    alter publication supabase_realtime add table public.tasks;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles') then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Migrations for databases created earlier
--
-- Same body as supabase/migrations/002_day_planner.sql (without
-- begin/commit). On an old database it adds the new columns and
-- constraints; on a new one every step is skipped, because the columns
-- and the constraints (same names) already exist.
-- ---------------------------------------------------------------------

-- Attività: tipo (''= attività, 'app' = appuntamento)
alter table public.tasks
  add column if not exists kind text not null default '';

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'tasks_kind' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_kind check (kind in ('', 'app'));
  end if;
end;
$$;

-- Profilo: orario di lavoro e pausa, in minuti dalla mezzanotte
alter table public.profiles
  add column if not exists work_start  smallint not null default 540,
  add column if not exists work_end    smallint not null default 1080,
  add column if not exists break_start smallint not null default 780,
  add column if not exists break_end   smallint not null default 840;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'profiles_work_hours' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_work_hours
      check (work_start between 0 and 1439 and work_end between 1 and 1440 and work_start < work_end);
  end if;
  if not exists (select 1 from pg_constraint
                 where conname = 'profiles_break' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_break
      check (break_start between 0 and 1440 and break_end between 0 and 1440 and break_start <= break_end);
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Calendario (feed iCal per l'app Calendario)
--
-- Same body as supabase/migrations/003_calendar.sql (without
-- begin/commit). Everything here is new, so it is identical on new and
-- old databases; re-running it keeps the active link.
-- ---------------------------------------------------------------------

-- Un link per utente. Il token è una chiave casuale (64 caratteri esadecimali,
-- 244 bit casuali): non contiene nulla di personale. Lo crea solo il database
-- (agenda_feed_rotate); il browser può leggerlo, cancellarlo e cambiare `todos`.
create table if not exists public.calendar_feeds (
  user_id    uuid primary key default auth.uid()
             references auth.users (id) on delete cascade,
  token      text not null,
  todos      boolean not null default false,     -- includere le attività flessibili con data
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now(),
  constraint calendar_feeds_token_format check (token ~ '^[0-9a-f]{64}$')
);
create unique index if not exists calendar_feeds_token_key on public.calendar_feeds (token);

alter table public.calendar_feeds enable row level security;
-- Supabase dà tutti i privilegi ad anon e authenticated sulle tabelle nuove: si tolgono.
revoke all on public.calendar_feeds from public, anon, authenticated;
grant select, delete on public.calendar_feeds to authenticated;
grant update (todos) on public.calendar_feeds to authenticated;   -- il token non si scrive dal browser

drop policy if exists "calendar_feeds: select own" on public.calendar_feeds;
drop policy if exists "calendar_feeds: update own" on public.calendar_feeds;
drop policy if exists "calendar_feeds: delete own" on public.calendar_feeds;
create policy "calendar_feeds: select own" on public.calendar_feeds
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "calendar_feeds: update own" on public.calendar_feeds
  for update to authenticated using ((select auth.uid()) = user_id)
                              with check ((select auth.uid()) = user_id);
create policy "calendar_feeds: delete own" on public.calendar_feeds
  for delete to authenticated using ((select auth.uid()) = user_id);
-- calendar_feeds NON va nella pubblicazione Realtime.

-- Crea il link, o lo cambia: il vecchio smette subito di funzionare. Restituisce il token.
create or replace function public.agenda_feed_rotate()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  insert into public.calendar_feeds (user_id, token) values (uid, tok)
  on conflict (user_id) do update set token = excluded.token, rotated_at = now();
  return tok;
end;
$$;
revoke all on function public.agenda_feed_rotate() from public, anon;
grant execute on function public.agenda_feed_rotate() to authenticated;

-- Dati del feed per la funzione Edge (solo service_role). Token malformato o sconosciuto: null.
-- Un solo accesso via indice unico; righe minime (niente note, aree, checklist, «in attesa di»).
-- Dentro: appuntamenti (anche fatti), attività aperte a ora fissa, attività aperte con data
-- se todos; mai le eliminate. Finestra: da 120 giorni fa a 400 giorni avanti, più le
-- ripetizioni aperte di qualunque data (la funzione ne calcola le prossime occorrenze).
create or replace function public.agenda_feed(p_token text)
returns jsonb
language sql
stable
security definer  -- legge tasks e calendar_feeds come proprietario: service_role non ha privilegi su queste tabelle
set search_path = ''
as $$
  select jsonb_build_object(
    'todos', f.todos,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'title', x.title, 'due_date', x.due_date,
               'due_time', to_char(x.due_time, 'HH24:MI'), 'estimate_min', x.estimate_min,
               'recurrence', x.recurrence, 'kind', x.kind, 'done', x.done, 'updated_at', x.updated_at)
             order by x.due_date, x.due_time nulls first, x.id)
      from (select t.id, t.title, t.due_date, t.due_time, t.estimate_min, t.recurrence, t.kind, t.done, t.updated_at
              from public.tasks t
             where t.user_id = f.user_id
               and t.deleted_at is null
               and t.due_date is not null
               and (t.kind = 'app' or (not t.done and (t.due_time is not null or f.todos)))
               and ((t.due_date between z.today - 120 and z.today + 400)
                    or (t.recurrence <> '' and not t.done))
             order by t.due_date desc
             limit 4000) x),
      '[]'::jsonb))
  from public.calendar_feeds f
  cross join (select (now() at time zone 'Europe/Rome')::date as today) z
  where p_token ~ '^[0-9a-f]{64}$'
    and f.token = p_token;
$$;
-- Supabase dà EXECUTE ad anon e authenticated sulle funzioni nuove: va tolto esplicitamente.
revoke all on function public.agenda_feed(text) from public, anon, authenticated;
grant execute on function public.agenda_feed(text) to service_role;

-- PostgREST rilegge lo schema (così l'API vede subito le colonne nuove)
notify pgrst, 'reload schema';
