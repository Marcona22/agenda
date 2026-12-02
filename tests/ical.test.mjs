import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../plan.js';
import { esc, fold, buildIcs, handle, romeToday, romeOffset, romeToUtc, step, nextDate, nextId, series, add, wanted, utcStamp } from '../supabase/functions/agenda-ical/index.ts';

const TODAY = '2026-12-02';
const R = (id, o) => ({ id, title: id, due_date: TODAY, due_time: null, estimate_min: 0, recurrence: '', kind: 'app', done: false, updated_at: '2026-12-01T10:15:00.123456+00:00', ...o });
const unfold = s => s.replace(/\r\n /g, '');
const events = s => unfold(s).split('BEGIN:VEVENT').slice(1).map(b => b.split('END:VEVENT')[0].split('\r\n').filter(Boolean));
const byUid = s => Object.fromEntries(events(s).map(e => [e.find(l => l.startsWith('UID:')).slice(4), e]));
const enc = new TextEncoder();
const TOK = 'a'.repeat(64);

test('date helpers are an exact copy of plan.js (3 years, every rule)', () => {
  for (let d = '2026-01-01'; d < '2028-12-31'; d = P.add(d, 1)) {
    assert.equal(add(d, 1), P.add(d, 1));
    for (const r of ['d', 'wd', 'w', 'm']) { assert.equal(step(d, r), P.step(d, r), d + r); assert.equal(nextDate(d, r, TODAY), P.nextDate({ d, r }, TODAY)); }
  }
  for (const r of ['d', 'wd', 'w', 'm']) for (const d of ['2026-01-31', '2026-11-11', '2026-12-05', '2027-02-28'])
    assert.deepEqual(series(d, r, TODAY, '2027-06-30'), P.series({ d, r }, TODAY, '2027-06-30'), d + r);
  for (let i = 0; i < 500; i++) { const id = 't' + (i * 7919).toString(36) + 'x' + i; assert.equal(nextId(id), P.nextId(id)); }
});
test('RFC 5545 TEXT escaping: backslash, semicolon, comma, newlines, control characters', () => {
  assert.equal(esc('Pranzo, poi; c:\\x\nfine'), 'Pranzo\\, poi\\; c:\\\\x\\nfine');
  assert.equal(esc('x\r\ny\rz'), 'x\\ny\\nz');
  assert.equal(esc('a\u0000b\u0007c\u007f\td'), 'abc\td');
  assert.equal(esc(null), '');
});
test('folding at 75 octets with multibyte UTF-8: never splits a character, unfolds back', () => {
  for (const s of ['SUMMARY:' + 'è'.repeat(100), 'SUMMARY:' + 'àé😀 Riunione, budget; '.repeat(12), 'X'.repeat(300)]) {
    const f = fold(s);
    for (const l of f.split('\r\n')) { assert.ok(enc.encode(l).length <= 75, l); new TextDecoder('utf-8', { fatal: true }).decode(enc.encode(l)); }
    assert.ok(f.split('\r\n').slice(1).every(l => l.startsWith(' ')));
    assert.equal(unfold(f), s);
  }
  const x75 = 'X'.repeat(75); assert.equal(fold(x75), x75); assert.equal(fold(x75 + 'Y'), x75 + '\r\n Y');
});
test('envelope: CRLF only, one VTIMEZONE, every line <= 75 octets, deterministic', () => {
  const feed = { todos: false, rows: [R('a', { due_time: '10:00:00', estimate_min: 90, title: 'è'.repeat(80) })] };
  const s = buildIcs(feed, TODAY);
  assert.ok(s.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:'));
  assert.ok(s.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(s) && !/\r[^\n]/.test(s));
  assert.equal(s.split('BEGIN:VTIMEZONE').length, 2);
  assert.equal(s.split('BEGIN:VEVENT').length, s.split('END:VEVENT').length);
  for (const l of s.split('\r\n')) assert.ok(enc.encode(l).length <= 75);
  assert.equal(buildIcs(feed, TODAY), s);
  assert.ok(s.includes('X-WR-CALNAME:Agenda') && s.includes('TZID:Europe/Rome'));
});
test('timed vs all-day, stable UID, DTSTAMP/LAST-MODIFIED from updated_at, defaults', () => {
  const E = byUid(buildIcs({ todos: false, rows: [
    R('a', { due_time: '10:00:00', estimate_min: 45, title: 'Dentista, controllo' }), R('d', { due_time: '09:00' }), R('ad', {}),
    R('n', { due_time: '23:30', estimate_min: 90 }), R('fx', { kind: '', due_time: '15:00' }),
  ] }, TODAY));
  assert.ok(E['a@agenda'].includes('DTSTART;TZID=Europe/Rome:20261202T100000'));
  assert.ok(E['a@agenda'].includes('DTEND;TZID=Europe/Rome:20261202T104500'));
  assert.ok(E['a@agenda'].includes('SUMMARY:Dentista\\, controllo'));
  assert.ok(E['a@agenda'].includes('DTSTAMP:20261201T101500Z') && E['a@agenda'].includes('LAST-MODIFIED:20261201T101500Z'));
  assert.ok(E['a@agenda'].includes('TRANSP:OPAQUE'));
  assert.ok(E['d@agenda'].includes('DTEND;TZID=Europe/Rome:20261202T100000'));                         // appointment: 60 min
  assert.ok(E['fx@agenda'].includes('DTEND;TZID=Europe/Rome:20261202T153000'));                        // fixed task: 30 min
  assert.ok(E['fx@agenda'].includes('SUMMARY:fx'));                                                     // no ☐ on a timed task
  assert.ok(E['n@agenda'].includes('DTEND;TZID=Europe/Rome:20261203T010000'));                         // past midnight
  assert.ok(E['ad@agenda'].includes('DTSTART;VALUE=DATE:20261202') && E['ad@agenda'].includes('DTEND;VALUE=DATE:20261203'));
  assert.ok(E['ad@agenda'].includes('TRANSP:TRANSPARENT'));
  assert.ok(!buildIcs({ todos: false, rows: [R('x', { title: '  ' })] }, TODAY).includes('SUMMARY:\r\n'));
  assert.ok(buildIcs({ todos: false, rows: [R('x', { title: '  ' })] }, TODAY).includes('SUMMARY:Senza titolo'));
});
test('Europe/Rome offsets match the tz database, every hour 2026-2030', () => {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'longOffset' });
  for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2031, 0, 1); ms += 3600e3) {
    const z = fmt.formatToParts(ms).find(p => p.type === 'timeZoneName').value;   // GMT+01:00 / GMT+02:00
    assert.equal(romeOffset(ms), z === 'GMT+02:00' ? 120 : 60, new Date(ms).toISOString());
  }
});
test('DST 2026-03-29 (gap) and 2026-10-25 (repeated hour): RFC 5545 reading, exact durations', () => {
  assert.equal(new Date(romeToUtc('2026-03-29', 90)).toISOString(), '2026-03-29T00:30:00.000Z');   // 01:30 CET
  assert.equal(new Date(romeToUtc('2026-03-29', 150)).toISOString(), '2026-03-29T01:30:00.000Z');  // 02:30 does not exist: offset before the gap
  assert.equal(new Date(romeToUtc('2026-03-29', 210)).toISOString(), '2026-03-29T01:30:00.000Z');  // 03:30 CEST
  assert.equal(new Date(romeToUtc('2026-10-25', 150)).toISOString(), '2026-10-25T00:30:00.000Z');  // 02:30 twice: first (CEST)
  assert.equal(new Date(romeToUtc('2026-10-25', 210)).toISOString(), '2026-10-25T02:30:00.000Z');  // 03:30 CET
  const E = byUid(buildIcs({ todos: false, rows: [
    R('s1', { due_date: '2026-03-29', due_time: '01:30', estimate_min: 120 }),
    R('s2', { due_date: '2026-03-29', due_time: '10:00', estimate_min: 60 }),
    R('s3', { due_date: '2026-03-29', due_time: '02:30', estimate_min: 60 }),
    R('a1', { due_date: '2026-10-25', due_time: '01:30', estimate_min: 120 }),
    R('a2', { due_date: '2026-10-25', due_time: '10:00', estimate_min: 60 }),
    R('ad', { due_date: '2026-03-29' }),
  ] }, '2026-03-01'));
  assert.ok(E['s1@agenda'].includes('DTSTART;TZID=Europe/Rome:20260329T013000'));
  assert.ok(E['s1@agenda'].includes('DTEND;TZID=Europe/Rome:20260329T043000'));      // 2 real hours across the gap
  assert.ok(E['s2@agenda'].includes('DTSTART;TZID=Europe/Rome:20260329T100000') && E['s2@agenda'].includes('DTEND;TZID=Europe/Rome:20260329T110000'));
  assert.ok(E['s3@agenda'].includes('DTSTART;TZID=Europe/Rome:20260329T023000') && E['s3@agenda'].includes('DTEND;TZID=Europe/Rome:20260329T043000'));
  assert.ok(E['a1@agenda'].includes('DTEND;TZID=Europe/Rome:20261025T023000'));      // 2 real hours across the repeated hour
  assert.ok(E['a2@agenda'].includes('DTEND;TZID=Europe/Rome:20261025T110000'));
  assert.ok(E['ad@agenda'].includes('DTEND;VALUE=DATE:20260330'));
});
test('what goes in: appointments (done too), open timed tasks, flexible tasks only on request', () => {
  const rows = [R('app'), R('appdone', { done: true }), R('fix', { kind: '', due_time: '15:00' }), R('fixdone', { kind: '', due_time: '15:00', done: true }),
    R('flex', { kind: '' }), R('flexdone', { kind: '', done: true })];
  assert.deepEqual(Object.keys(byUid(buildIcs({ todos: false, rows }, TODAY))).sort(), ['app@agenda', 'appdone@agenda', 'fix@agenda']);
  const on = byUid(buildIcs({ todos: true, rows }, TODAY));
  assert.deepEqual(Object.keys(on).sort(), ['app@agenda', 'appdone@agenda', 'fix@agenda', 'flex@agenda']);
  assert.ok(on['flex@agenda'].includes('SUMMARY:☐ flex') && on['flex@agenda'].includes('DTSTART;VALUE=DATE:20261202'));
  assert.equal(wanted(R('x', { kind: '' }), false), false);
  assert.equal(Object.keys(byUid(buildIcs({ todos: 'yes', rows }, TODAY))).length, 3);       // only true enables it
});
test('window: 120 days back, 400 ahead; malformed rows dropped', () => {
  const E = byUid(buildIcs({ todos: false, rows: [R('old', { due_date: add(TODAY, -121) }), R('edge', { due_date: add(TODAY, -120) }),
    R('far', { due_date: add(TODAY, 401) }), R('bad id', {}), R('bd', { due_date: '2026-13' }), R('br', { recurrence: 'y' }), null] }, TODAY));
  assert.deepEqual(Object.keys(E), ['edge@agenda']);
});
test('recurrence: expanded occurrences (no RRULE), same dates as the app, no doubles', () => {
  const s = buildIcs({ todos: false, rows: [R('w', { due_time: '10:00', recurrence: 'w' })] }, TODAY);
  assert.ok(!s.includes('RRULE:FREQ=WEEKLY') && !s.includes('EXDATE'));
  const E = byUid(s), uids = Object.keys(E);
  assert.equal(uids[0], 'w@agenda'); assert.equal(uids[1], 'w-20261209@agenda');
  assert.equal(uids.length, 1 + series(TODAY, 'w', TODAY, add(TODAY, 180)).length);
  assert.ok(E['w-20261209@agenda'].includes('DTSTART;TZID=Europe/Rome:20261209T100000'));
  // overdue weekly: the real row stays on its date, the forecast resumes today (= nextDate)
  const L = Object.keys(byUid(buildIcs({ todos: false, rows: [R('l', { due_date: '2026-11-11', recurrence: 'w' })] }, TODAY)));
  assert.deepEqual(L.slice(0, 3), ['l@agenda', 'l-20261202@agenda', 'l-20261209@agenda']);
  // monthly from the 31st drifts like step(): 28 Feb, then 28 Mar
  const M = Object.keys(byUid(buildIcs({ todos: false, rows: [R('m', { due_date: '2027-01-31', recurrence: 'm' })] }, '2027-01-15')));
  assert.deepEqual(M.slice(0, 3), ['m@agenda', 'm-20270228@agenda', 'm-20270328@agenda']);
  // a done row is one event; when the next row exists, only that one projects
  assert.equal(events(buildIcs({ todos: false, rows: [R('dn', { recurrence: 'w', done: true })] }, TODAY)).length, 1);
  const both = byUid(buildIcs({ todos: false, rows: [R('a', { recurrence: 'w', due_date: '2026-11-25' }), R(nextId('a'), { recurrence: 'w' })] }, TODAY));
  assert.ok(!Object.keys(both).some(u => u.startsWith('a-')));
  assert.ok(both[`${nextId('a')}-20261209@agenda`]);
  // the forecast is capped
  assert.ok(events(buildIcs({ todos: false, rows: [R('d', { recurrence: 'd' })] }, TODAY)).length <= 1 + 200);
});
test('a hostile title stays inside SUMMARY', () => {
  const s = buildIcs({ todos: false, rows: [R('h', { title: 'x\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:pwn;,\\' })] }, TODAY);
  const L = unfold(s).split('\r\n');
  assert.equal(L.filter(l => l === 'BEGIN:VEVENT').length, 1);              // whole lines: the injected text is not a line
  assert.equal(L.filter(l => l.startsWith('SUMMARY:')).length, 1);
  assert.ok(L.includes('SUMMARY:x\\nEND:VEVENT\\nBEGIN:VEVENT\\nSUMMARY:pwn\\;\\,\\\\'));
});
test('romeToday and utcStamp', () => {
  assert.equal(romeToday(new Date('2026-12-01T23:30:00Z')), '2026-12-02');
  assert.equal(romeToday(new Date('2026-07-01T21:59:00Z')), '2026-07-01');
  assert.equal(romeToday(new Date('2026-07-01T22:00:00Z')), '2026-07-02');
  assert.equal(utcStamp('2026-12-02T08:15:00.123456+00:00', 'X'), '20261202T081500Z');
  assert.equal(utcStamp('garbage', 'X'), 'X');
});

/* HTTP handler with a fake fetch */
const req = (path, o = {}) => new Request('https://x.supabase.co/agenda-ical/' + path, o);
const env = { url: 'https://x.supabase.co/', key: 'eyJhbGciOi.test.key' };
const fake = (body, status = 200) => { const calls = []; const f = async (url, o) => { calls.push({ url, o }); return typeof body === 'function' ? body() : new Response(JSON.stringify(body), { status }); }; f.calls = calls; return f; };
test('handler: 404 without a database call on a malformed token', async () => {
  for (const p of ['short.ics', 'A'.repeat(64) + '.ics', 'a'.repeat(63), '', "x' or 1=1"]) {
    const f = fake({ todos: false, rows: [] }), r = await handle(req(p), env, f);
    assert.equal(r.status, 404, p); assert.equal(f.calls.length, 0); assert.equal(await r.text(), 'Non trovato');
  }
});
test('handler: unknown token 404, valid 200 text/calendar, RPC call shape', async () => {
  assert.equal((await handle(req(TOK + '.ics'), env, fake(null))).status, 404);
  const f = fake({ todos: false, rows: [R('a', { due_time: '10:00' })] }), r = await handle(req(TOK + '.ics'), env, f, new Date('2026-12-02T09:00:00Z'));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok((await r.text()).includes('UID:a@agenda'));
  assert.equal(f.calls[0].url, 'https://x.supabase.co/rest/v1/rpc/agenda_feed');
  assert.deepEqual(JSON.parse(f.calls[0].o.body), { p_token: TOK });
  assert.equal(f.calls[0].o.headers.Authorization, 'Bearer ' + env.key);
  assert.equal((await handle(req(TOK), env, fake({ todos: false, rows: [] }))).status, 200);   // .ics is optional
});
test('handler: new sb_secret_ keys only in apikey', async () => {
  const f = fake({ todos: false, rows: [] });
  await handle(req(TOK + '.ics'), { url: 'https://x.supabase.co', key: 'sb_secret_abc' }, f);
  assert.equal(f.calls[0].o.headers.apikey, 'sb_secret_abc'); assert.equal(f.calls[0].o.headers.Authorization, undefined);
});
test('handler: ETag / 304 (also weak and lists), HEAD, 405', async () => {
  const body = { todos: false, rows: [R('a')] }, r = await handle(req(TOK + '.ics'), env, fake(body));
  const tag = r.headers.get('etag'); assert.match(tag, /^"[0-9a-f]{32}"$/);
  assert.equal((await handle(req(TOK + '.ics', { headers: { 'If-None-Match': tag } }), env, fake(body))).status, 304);
  assert.equal((await handle(req(TOK + '.ics', { headers: { 'If-None-Match': `"x", W/${tag}` } }), env, fake(body))).status, 304);
  const h = await handle(req(TOK + '.ics', { method: 'HEAD' }), env, fake(body));
  assert.equal(h.status, 200); assert.equal(await h.text(), '');
  const p = await handle(req(TOK + '.ics', { method: 'POST' }), env, fake(body));
  assert.equal(p.status, 405); assert.equal(p.headers.get('allow'), 'GET, HEAD');
});
test('handler: 503 with Retry-After on database errors, bad JSON, network failure, missing env', async () => {
  const quiet = console.error; console.error = () => {};
  try {
    for (const f of [fake({ message: 'x' }, 500), fake(() => new Response('<html>', { status: 200 })), fake(() => { throw new Error('net'); }), fake({ rows: 'x' })]) {
      const r = await handle(req(TOK + '.ics'), env, f);
      assert.equal(r.status, 503); assert.equal(r.headers.get('retry-after'), '300');
    }
    assert.equal((await handle(req(TOK + '.ics'), {}, fake({ todos: false, rows: [] }))).status, 503);
  } finally { console.error = quiet; }
});
