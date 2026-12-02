-- =====================================================================
-- Agenda — 002: piano della giornata
-- Esegui in Supabase → SQL Editor PRIMA di pubblicare la nuova versione dell'app.
-- Ripetibile: rieseguirlo non cambia nulla.
-- =====================================================================
begin;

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

commit;

-- PostgREST rilegge lo schema (così l'API vede subito le colonne nuove)
notify pgrst, 'reload schema';
