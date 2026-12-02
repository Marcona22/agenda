-- =====================================================================
-- Agenda — 003: calendario (feed iCal per l'app Calendario di iPhone e Mac)
-- Esegui in Supabase → SQL Editor PRIMA di creare la funzione agenda-ical
-- e prima di pubblicare la nuova versione dell'app.
-- Ripetibile: rieseguirlo non cambia nulla (il link attivo resta lo stesso).
-- Attività e profilo non cambiano: Mese e trascinamento non toccano lo schema.
-- =====================================================================
begin;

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

commit;

-- PostgREST rilegge lo schema (così l'API vede subito la tabella e le funzioni nuove)
notify pgrst, 'reload schema';
