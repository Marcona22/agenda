// SQL test on PGlite with minimal Supabase stubs (roles anon / authenticated / service_role,
// auth.uid(), default privileges like Supabase). Not part of `node --test tests/` in the
// project (needs @electric-sql/pglite): run it with
//   node tests/sql-check.mjs <path to pglite dist/index.js>
// Cases: (A) current schema.sql + 003 twice; (B) new schema.sql (with section 7) twice.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = p => fileURLToPath(new URL(p, import.meta.url));
const { PGlite } = await import(process.argv[2]);
const { buildIcs, romeToday } = await import('../supabase/functions/agenda-ical/index.ts');
const oldSchema = readFileSync(process.argv[3], 'utf8');
const newSchema = readFileSync(here('../supabase/schema.sql'), 'utf8');
const mig = readFileSync(here('../supabase/migrations/003_calendar.sql'), 'utf8');
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) fails++; };
const tryq = async fn => { try { return await fn(); } catch (e) { return { err: e.code || e.message }; } };

async function boot() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    create publication supabase_realtime;
    insert into auth.users values ('${A}'), ('${B}');`);
  return db;
}
const as = async (db, who, sql) => {
  const role = who === 'svc' ? 'service_role' : who ? 'authenticated' : 'anon', uid = who && who !== 'svc' ? who : '';
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role ${role};`);
  try { return await db.query(sql); } finally { await db.exec('reset role;'); }
};

async function suite(label, db) {
  const T = s => `[${label}] ${s}`;
  ok(T('tasks table untouched (no new column)'), (await db.query(`select count(*)::int n from information_schema.columns where table_schema='public' and table_name='tasks'`)).rows[0].n === 20);
  const pub = (await db.query(`select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1`)).rows.map(r => r.tablename).join(',');
  ok(T('calendar_feeds not in Realtime'), pub === 'profiles,tasks', pub);

  // rotate
  const r1 = await tryq(() => as(db, A, `select public.agenda_feed_rotate() t`));
  const tok = r1.rows && r1.rows[0].t;
  ok(T('rotate returns 64 hex'), /^[0-9a-f]{64}$/.test(tok || ''), JSON.stringify(r1.err || ''));
  const r2 = (await as(db, A, `select public.agenda_feed_rotate() t`)).rows[0].t;
  ok(T('rotate again: new token, one row'), r2 !== tok && (await db.query(`select count(*)::int n from public.calendar_feeds`)).rows[0].n === 1);
  ok(T('anon cannot rotate'), !!(await tryq(() => as(db, null, `select public.agenda_feed_rotate()`))).err);
  ok(T('owner reads own token'), (await as(db, A, `select token from public.calendar_feeds`)).rows[0].token === r2);
  ok(T('B sees no row of A'), (await as(db, B, `select * from public.calendar_feeds`)).rows.length === 0);
  ok(T('anon cannot read'), !!(await tryq(() => as(db, null, `select * from public.calendar_feeds`))).err);
  ok(T('client cannot write the token'), (await tryq(() => as(db, A, `update public.calendar_feeds set token = '${'0'.repeat(64)}'`))).err === '42501');
  ok(T('client cannot insert'), (await tryq(() => as(db, A, `insert into public.calendar_feeds (user_id, token) values ('${A}', '${'0'.repeat(64)}')`))).err === '42501');
  ok(T('client cannot move the row to B'), (await tryq(() => as(db, A, `update public.calendar_feeds set user_id = '${B}'`))).err === '42501');
  ok(T('owner can switch todos'), (await tryq(() => as(db, A, `update public.calendar_feeds set todos = true`))).affectedRows === 1);
  ok(T('B cannot switch A todos'), (await as(db, B, `update public.calendar_feeds set todos = false`)).affectedRows === 0);
  ok(T('token format enforced'), !!(await tryq(() => db.query(`insert into public.calendar_feeds (user_id, token) values ('${B}', 'abc')`))).err);

  // feed function privileges
  ok(T('authenticated cannot call agenda_feed'), (await tryq(() => as(db, A, `select public.agenda_feed('${r2}')`))).err === '42501');
  ok(T('anon cannot call agenda_feed'), (await tryq(() => as(db, null, `select public.agenda_feed('${r2}')`))).err === '42501');

  // feed content
  await db.exec(`insert into public.tasks (user_id, id, title, due_date, due_time, kind, recurrence, done, deleted_at, estimate_min, notes) values
    ('${A}', 'app1', 'Dentista, controllo', current_date + 1, '10:00', 'app', '', false, null, 45, 'segreto'),
    ('${A}', 'appdone', 'Fatto', current_date - 3, '09:00', 'app', '', true, null, 0, ''),
    ('${A}', 'appdel', 'Cancellato', current_date + 2, '09:00', 'app', '', false, now(), 0, ''),
    ('${A}', 'fix', 'Fissa', current_date, '15:00', '', '', false, null, 30, ''),
    ('${A}', 'fixdone', 'Fissa fatta', current_date, '16:00', '', '', true, null, 30, ''),
    ('${A}', 'flex', 'Flessibile', current_date, null, '', '', false, null, 30, ''),
    ('${A}', 'nodate', 'Senza data', null, null, 'app', '', false, null, 0, ''),
    ('${A}', 'old', 'Vecchio', current_date - 200, '10:00', 'app', '', false, null, 0, ''),
    ('${A}', 'oldrec', 'Riunione', current_date - 300, '09:00', 'app', 'w', false, null, 60, ''),
    ('${A}', 'far', 'Lontano', current_date + 500, '10:00', 'app', '', false, null, 0, ''),
    ('${B}', 'b1', 'Altro utente', current_date, '10:00', 'app', '', false, null, 0, '')`);
  const feed = async t => (await as(db, 'svc', `select public.agenda_feed('${t}') j`)).rows[0].j;
  const j = await feed(r2), ids = j && j.rows.map(r => r.id).sort().join(',');
  ok(T('service_role gets the feed, todos=true includes flexible'), j && j.todos === true && ids === 'app1,appdone,fix,flex,oldrec', ids);
  await as(db, A, `update public.calendar_feeds set todos = false`);
  const j2 = await feed(r2), ids2 = j2.rows.map(r => r.id).sort().join(',');
  ok(T('todos=false: appointments + open timed tasks + open series'), ids2 === 'app1,appdone,fix,oldrec', ids2);
  const a = j2.rows.find(r => r.id === 'app1');
  ok(T('row shape is minimal, time HH:MM'), a.due_time === '10:00' && a.estimate_min === 45 && !('notes' in a) && !('area_id' in a) && Object.keys(a).length === 9, JSON.stringify(a));
  const ics = buildIcs(j2, romeToday(new Date())), uids = [...ics.matchAll(/^UID:(.*)$/gm)].map(m => m[1].trim());
  ok(T('end to end: SQL rows -> .ics'), uids.includes('app1@agenda') && uids.includes('appdone@agenda') && uids.includes('fix@agenda')
    && !uids.includes('oldrec@agenda') && uids.some(u => u.startsWith('oldrec-')) && ics.includes('SUMMARY:Dentista\\, controllo') && !ics.includes('segreto'), uids.slice(0, 6).join(' '));
  ok(T('unknown token -> null'), (await feed('f'.repeat(64))) === null);
  ok(T('old token after rotation -> null'), (await feed(tok)) === null);
  ok(T('malformed token -> null'), (await feed(`x'' or ''1''=''1`)) === null && (await feed('A'.repeat(64))) === null);
  const plan = (await db.query(`explain select * from public.calendar_feeds where token = '${r2}'`)).rows.map(r => Object.values(r)[0]).join(' ');
  ok(T('token lookup can use the unique index'), /calendar_feeds_token_key/.test(plan), plan);

  // disable
  ok(T('owner deletes the link'), (await as(db, A, `delete from public.calendar_feeds`)).affectedRows === 1);
  ok(T('deleted link -> null'), (await feed(r2)) === null);
}

for (const [label, scripts] of [['old+003', [oldSchema, mig, mig]], ['new schema', [newSchema, newSchema]]]) {
  const db = await boot();
  let err = null;
  for (const s of scripts) { const r = await tryq(() => db.exec(s)); if (r && r.err) { err = r.err; break; } }
  ok(`[${label}] scripts run and re-run`, !err, String(err || ''));
  if (!err) await suite(label, db);
}
// same objects either way
{
  const d1 = await boot(); await d1.exec(oldSchema); await d1.exec(mig);
  const d2 = await boot(); await d2.exec(newSchema);
  const q = `select string_agg(column_name||':'||data_type||':'||coalesce(column_default,''), ',' order by ordinal_position) s from information_schema.columns where table_schema='public' and table_name='calendar_feeds'`;
  const g = `select string_agg(privilege_type||'('||column_name||')', ',' order by privilege_type, column_name) s from information_schema.column_privileges where table_schema='public' and table_name='calendar_feeds' and grantee='authenticated'`;
  ok('old+003 and new schema give the same table and grants',
    (await d1.query(q)).rows[0].s === (await d2.query(q)).rows[0].s && (await d1.query(g)).rows[0].s === (await d2.query(g)).rows[0].s);
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
