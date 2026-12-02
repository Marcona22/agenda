// agenda-ical — feed iCalendar in sola lettura per l'app Calendario (iPhone e Mac).
// Supabase → Edge Functions → Deploy a new function → Via Editor, nome «agenda-ical»:
// incolla tutto questo file come index.ts → Deploy. Poi, nella pagina della funzione,
// DISATTIVA «Enforce JWT verification» (verify_jwt = false): il Calendario non manda credenziali.
// Indirizzo: https://<ref>.supabase.co/functions/v1/agenda-ical/<token di 64 caratteri>.ics
// L'unica chiave è il token casuale nel percorso. La chiave di servizio arriva SOLO
// dall'ambiente della funzione (SUPABASE_SERVICE_ROLE_KEY, iniettata da Supabase):
// mai nel browser, mai nel repository. Nessun import: lo stesso file è provato con node --test.

export type Row = { id: string; title: string; due_date: string; due_time: string | null; estimate_min: number;
  recurrence: string; kind: string; done: boolean; updated_at: string };
export type Feed = { todos: boolean; rows: Row[] };

const TZ = 'Europe/Rome';
const PAST = 120, FUTURE = 400, AHEAD = 180, MAX_SERIES = 200, MAX_EVENTS = 5000;
const DEF_APP = 60, DEF_TASK = 30;                                   // as plan.js
const TOKEN_RE = /^[0-9a-f]{64}$/, ID_RE = /^[A-Za-z0-9_.~:@+-]{1,120}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d/;
const REC = ['', 'd', 'wd', 'w', 'm'];
const enc = new TextEncoder();

/* ---- dates: same rules as plan.js (step, nextDate, nextId, series); a parity test compares them ---- */
const pad = (n: number) => String(n).padStart(2, '0');
const toD = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const add = (s: string, n: number) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const isWork = (s: string) => { const g = toD(s).getUTCDay(); return g !== 0 && g !== 6; };
export function step(s: string, r: string): string {
  if (r === 'd') return add(s, 1);
  if (r === 'wd') { let x = add(s, 1); while (!isWork(x)) x = add(x, 1); return x; }
  if (r === 'w') return add(s, 7);
  const d = toD(s), n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  const last = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0)).getUTCDate();
  n.setUTCDate(Math.min(d.getUTCDate(), last)); return ymd(n);
}
export function nextDate(d: string, r: string, today: string): string {
  let x = step(d || today, r), i = 0; while (x < today && i++ < 800) x = step(x, r); return x;
}
export function nextId(id: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'r' + (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
export function series(d: string, r: string, today: string, until: string, max = MAX_SERIES): string[] {
  const out: string[] = []; if (!r || !d) return out;
  let x = nextDate(d, r, today);
  while (x <= until && out.length < max) { out.push(x); x = step(x, r); }
  return out;
}
// The runtime clock is UTC: "today" is the calendar day in Rome.
export const romeToday = (now: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/* ---- Europe/Rome: EU rule (since 1996), the same one published in VTIMEZONE ---- */
const lastSun = (y: number, m: number) => { const d = new Date(Date.UTC(y, m, 0)); return d.getUTCDate() - d.getUTCDay(); };
// UTC offset in minutes at a UTC instant: +120 from the last Sunday of March 01:00Z to the last Sunday of October 01:00Z.
export function romeOffset(ms: number): number {
  const y = new Date(ms).getUTCFullYear();
  return ms >= Date.UTC(y, 2, lastSun(y, 3), 1) && ms < Date.UTC(y, 9, lastSun(y, 10), 1) ? 120 : 60;
}
// Rome wall time (day, minutes) -> UTC ms, as RFC 5545 §3.3.5 reads it: a time in the spring gap
// uses the offset before the gap; a time that occurs twice in autumn is the first occurrence.
export function romeToUtc(day: string, min: number): number {
  const base = toD(day).getTime() + min * 60e3, cest = base - 120 * 60e3, cet = base - 60 * 60e3;
  if (romeOffset(cest) === 120) return cest;
  if (romeOffset(cet) === 60) return cet;
  return cet;                                                        // gap: offset before it (+01:00)
}
const romeLocal = (ms: number) => { const d = new Date(ms + romeOffset(ms) * 60e3);
  return `${ymd(d).replace(/-/g, '')}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`; };

/* ---- RFC 5545 text ---- */
export const esc = (s: unknown) => String(s ?? '').replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
  .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
// At most 75 octets per physical line (the leading space of a continuation counts),
// never inside a UTF-8 sequence. Lines are joined with CRLF by the caller.
export function fold(line: string): string {
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = []; let cur = '', n = 0, lim = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > lim) { out.push(cur); cur = ''; n = 0; lim = 74; }
    cur += ch; n += b;
  }
  out.push(cur); return out.join('\r\n ');
}
const d8 = (d: string) => d.replace(/-/g, '');
export const utcStamp = (iso: unknown, fb: string) => {
  const ms = Date.parse(String(iso || '').replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '') : fb;
};
const VTIMEZONE = ['BEGIN:VTIMEZONE', `TZID:${TZ}`, `X-LIC-LOCATION:${TZ}`,
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE'];

/* ---- calendar ---- */
const okRow = (r: Row) => !!r && typeof r.id === 'string' && ID_RE.test(r.id) && typeof r.due_date === 'string' &&
  DATE_RE.test(r.due_date) && REC.includes(String(r.recurrence || ''));
const timeOf = (r: Row) => TIME_RE.test(String(r.due_time || '')) ? String(r.due_time).slice(0, 5) : '';
// What goes in: every appointment (done ones too: they happened); open tasks with a fixed time;
// open flexible tasks only when the owner asked for them (todos), as all-day «☐ » events.
// Deleted rows never reach this function (the SQL drops them).
export const wanted = (r: Row, todos: boolean) => r.kind === 'app' || (!r.done && (!!timeOf(r) || todos));

function vevent(r: Row, day: string, uid: string, stamp: string): string[] {
  const tm = timeOf(r), app = r.kind === 'app', est = Number(r.estimate_min);
  const len = est > 0 ? Math.min(1440, Math.round(est)) : (app ? DEF_APP : DEF_TASK);
  const L = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`];
  if (tm) {
    const s = +tm.slice(0, 2) * 60 + +tm.slice(3, 5);
    L.push(`DTSTART;TZID=${TZ}:${d8(day)}T${tm.replace(':', '')}00`,
      `DTEND;TZID=${TZ}:${romeLocal(romeToUtc(day, s) + len * 60e3)}`);   // exact duration, also across DST
  } else L.push(`DTSTART;VALUE=DATE:${d8(day)}`, `DTEND;VALUE=DATE:${d8(add(day, 1))}`);  // DTEND is exclusive
  const title = String(r.title || '').trim() || 'Senza titolo';
  L.push(`SUMMARY:${esc((!app && !tm ? '☐ ' : '') + title)}`, `TRANSP:${tm ? 'OPAQUE' : 'TRANSPARENT'}`, 'END:VEVENT');
  return L;
}
// Pure: same input, same text (stable ETag). today = Rome calendar day.
export function buildIcs(feed: Feed, today: string): string {
  const todos = !!(feed && feed.todos === true);
  const rows = (feed && Array.isArray(feed.rows) ? feed.rows : []).filter(r => okRow(r) && wanted(r, todos));
  const ids = new Set(rows.map(r => r.id)), from = add(today, -PAST), to = add(today, FUTURE), until = add(today, AHEAD);
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Agenda//Calendario 1.0//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Agenda', `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT30M', 'X-PUBLISHED-TTL:PT30M', ...VTIMEZONE];
  let n = 0;
  for (const r of rows) {
    const stamp = utcStamp(r.updated_at, '19700101T000000Z');
    if (r.due_date >= from && r.due_date <= to && n++ < MAX_EVENTS) out.push(...vevent(r, r.due_date, `${r.id}@agenda`, stamp));
    // Open recurring row: the next occurrences, exactly as the app will create them. Projected only
    // from the last open row of a series (if its next row already exists, that one projects).
    if (r.recurrence && !r.done && !ids.has(nextId(r.id)))
      for (const d of series(r.due_date, r.recurrence, today, until))
        if (n++ < MAX_EVENTS) out.push(...vevent(r, d, `${r.id}-${d8(d)}@agenda`, stamp));
  }
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}

/* ---- HTTP ---- */
const BASE: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const text = (status: number, body: string, extra: Record<string, string> = {}) => new Response(body,
  { status, headers: { ...BASE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const notFound = () => text(404, 'Non trovato');
const later = () => text(503, 'Riprova più tardi', { 'Retry-After': '300' });
async function sha256hex(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}
export type Env = { url?: string; key?: string };
export async function handle(req: Request, env: Env, f: typeof fetch = fetch, now: Date = new Date()): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405, headers: { ...BASE, Allow: 'GET, HEAD' } });
  const last = new URL(req.url).pathname.split('/').filter(Boolean).pop() || '';
  const token = last.endsWith('.ics') ? last.slice(0, -4) : last;
  if (!TOKEN_RE.test(token)) return notFound();                         // malformed: no database hit
  if (!env.url || !env.key) { console.error('agenda-ical: SUPABASE_URL o chiave mancanti'); return later(); }
  const key = env.key;
  let res: Response;
  try {
    res = await f(`${env.url.replace(/\/+$/, '')}/rest/v1/rpc/agenda_feed`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      // Legacy service_role keys are JWTs (eyJ…) and also go in Authorization; new sb_secret_ keys only in apikey.
      headers: { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ p_token: token }) });
  } catch (_e) { console.error('agenda-ical: database non raggiungibile'); return later(); }   // never log the token
  if (!res.ok) { console.error('agenda-ical: rpc', res.status); return later(); }
  let feed: Feed | null;
  try { feed = await res.json(); } catch (_e) { return later(); }
  if (feed === null) return notFound();                                  // unknown or revoked token
  if (typeof feed !== 'object' || !Array.isArray(feed.rows)) return later();
  const body = buildIcs(feed, romeToday(now)), etag = `"${(await sha256hex(body)).slice(0, 32)}"`;
  const h = { ...BASE, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="agenda.ics"',
    'Cache-Control': 'private, max-age=300', ETag: etag };
  const inm = (req.headers.get('if-none-match') || '').split(',').map(s => s.trim().replace(/^W\//, ''));
  if (inm.includes(etag)) return new Response(null, { status: 304, headers: h });
  return new Response(req.method === 'HEAD' ? null : body, { status: 200, headers: h });
}

const D = (globalThis as any).Deno;
if (D && typeof D.serve === 'function') D.serve((req: Request) => handle(req,
  { url: D.env.get('SUPABASE_URL'), key: D.env.get('AGENDA_SECRET_KEY') || D.env.get('SUPABASE_SERVICE_ROLE_KEY') }));
