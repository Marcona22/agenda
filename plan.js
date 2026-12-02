// plan.js — pure helpers shared by app.js and the Node tests.
// No DOM, no network, no Date.now(): every input comes from the caller.

/* dates (local calendar days, YYYY-MM-DD) */
export const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const add = (s, n) => { const d = toD(s); d.setDate(d.getDate() + n); return ymd(d); };
export const wstart = s => add(s, -((toD(s).getDay() + 6) % 7));
export const isWork = s => { const g = toD(s).getDay(); return g !== 0 && g !== 6; };
export const nextWork = s => { let x = add(s, 1); while (!isWork(x)) x = add(x, 1); return x; };
export function step(s, r) {
  if (r === 'd') return add(s, 1);
  if (r === 'wd') return nextWork(s);
  if (r === 'w') return add(s, 7);
  const d = toD(s), day = d.getDate(), n = new Date(d.getFullYear(), d.getMonth() + 1, 1), last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
  n.setDate(Math.min(day, last)); return ymd(n);
}

/* hygiene */
export const okDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
export const okTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
export const num = (v, lo, hi, d) => typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
export const toMin = s => { const t = okTime(s); return t ? +t.slice(0, 2) * 60 + +t.slice(3) : -1; };
export const hhmm = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

/* working hours (minutes from local midnight) */
export const DEF_WH = Object.freeze({ s: 540, e: 1080, bs: 780, be: 840 });
export function cleanWh(o) {
  o = o && typeof o === 'object' ? o : {};
  let s = num(o.s, 0, 1439, DEF_WH.s), e = num(o.e, 1, 1440, DEF_WH.e);
  if (s >= e) { s = DEF_WH.s; e = DEF_WH.e; }
  let bs = num(o.bs, 0, 1440, DEF_WH.bs), be = num(o.be, 0, 1440, DEF_WH.be);
  if (bs > be) { bs = 0; be = 0; }
  return { s, e, bs, be };
}

/* day planner */
export const DEF_APP = 60, DEF_TASK = 30, MIN_GAP = 5, GRID = 5;
const RANK = { brk: 0, app: 1, fix: 2, task: 3, free: 4 };
const dur = t => t.est > 0 ? t.est : (t.k === 'app' ? DEF_APP : DEF_TASK);
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byWork = (x, y) => ((y.s === 'doing') - (x.s === 'doing')) || cmp(x.d, y.d) || (y.pr - x.pr) || (x.c - y.c) || cmp(x.id, y.id);

/**
 * plan(day, tasks, opts) -> DayPlan   (pure, deterministic)
 *  day   'YYYY-MM-DD'
 *  tasks [{id, ...norm()}]  — every task; the function filters
 *  opts  { wh:{s,e,bs,be}, cap:hours 1..16, today:'YYYY-MM-DD', nowMin:0..1439 }
 */
export function plan(day, tasks, opts) {
  const wh = cleanWh(opts.wh), capMin = num(opts.cap, 1, 16, 6) * 60;
  const isToday = day === opts.today, nowMin = isToday ? num(opts.nowMin, 0, 1439, 0) : -1;
  const open = tasks.filter(t => t && !t.done);
  const blocks = [], over = [], untimed = [];

  // 1. fixed blocks: tasks of this day that have a time
  const fixed = open.filter(t => t.d === day && toMin(t.tm) >= 0)
    .map(t => { const s = toMin(t.tm), e = Math.min(1440, s + dur(t)); return { id: t.id, type: t.k === 'app' ? 'app' : 'fix', s, e, est0: !t.est, past: isToday && e <= nowMin, overlap: false }; })
    .sort((a, b) => a.s - b.s || RANK[a.type] - RANK[b.type] || cmp(a.id, b.id));
  let endMax = -1, prev = null;
  for (const b of fixed) { if (b.s < endMax) { b.overlap = true; if (prev) prev.overlap = true; } if (b.e > endMax) { endMax = b.e; prev = b; } }
  blocks.push(...fixed);
  for (const t of open) if (t.d === day && t.k === 'app' && toMin(t.tm) < 0) untimed.push(t.id);
  untimed.sort();

  // 2. free gaps inside the working window
  const start = isToday ? Math.max(wh.s, Math.ceil(nowMin / GRID) * GRID) : wh.s;
  const busy = fixed.map(b => [b.s, b.e]);
  if (wh.be > wh.bs) busy.push([wh.bs, wh.be]);
  busy.sort((a, b) => a[0] - b[0]);
  const gaps = []; let cur = start;
  for (const [s, e] of busy) { if (e <= cur) continue; if (s >= wh.e) break; if (s > cur) gaps.push({ s: cur, e: Math.min(s, wh.e) }); cur = Math.max(cur, e); }
  if (cur < wh.e) gaps.push({ s: cur, e: wh.e });
  for (let i = gaps.length - 1; i >= 0; i--) if (gaps[i].e - gaps[i].s < MIN_GAP) gaps.splice(i, 1);
  const free = gaps.reduce((n, g) => n + g.e - g.s, 0);

  // 3. budget: operative hours (cap) minus timed operative work still ahead
  const fixedOp = fixed.filter(b => b.type === 'fix').reduce((n, b) => n + Math.max(0, b.e - Math.max(b.s, isToday ? nowMin : 0)), 0);
  const budget = Math.max(0, Math.min(capMin - fixedOp, free));

  // 4. greedy, earliest gap that fits, in work order; tasks are never split
  const pool = open.filter(t => t.k !== 'app' && t.s !== 'wait' && t.d &&
    (isToday ? (t.d < day || (t.d === day && toMin(t.tm) < 0)) : (t.d === day && toMin(t.tm) < 0))).sort(byWork);
  let used = 0;
  for (const t of pool) {
    const n = dur(t), maxGap = gaps.reduce((m, g) => Math.max(m, g.e - g.s), 0);
    if (isToday && start >= wh.e) { over.push({ id: t.id, dur: n, why: 'tardi', maxGap: 0 }); continue; }
    if (used + n > budget) { over.push({ id: t.id, dur: n, why: free < n || maxGap < n ? 'spazio' : 'capacita', maxGap }); continue; }
    const g = gaps.find(g => g.e - g.s >= n);
    if (!g) { over.push({ id: t.id, dur: n, why: 'spazio', maxGap }); continue; }
    blocks.push({ id: t.id, type: 'task', s: g.s, e: g.s + n, est0: !t.est, past: false, overlap: false, late: t.d < day });
    g.s += n; used += n;
    if (g.e - g.s < MIN_GAP) gaps.splice(gaps.indexOf(g), 1);
  }
  for (const g of gaps) blocks.push({ id: null, type: 'free', s: g.s, e: g.e });
  if (wh.be > wh.bs) blocks.push({ id: null, type: 'brk', s: wh.bs, e: wh.be, past: isToday && wh.be <= nowMin });
  blocks.sort((a, b) => a.s - b.s || RANK[a.type] - RANK[b.type] || cmp(a.id || '', b.id || ''));

  return {
    day, isToday, nowMin, wh, start, blocks, over, untimed,
    stats: { free, budget, planned: used, overflow: over.reduce((n, o) => n + o.dur, 0), apps: fixed.filter(b => b.type === 'app').length, ended: isToday && start >= wh.e },
  };
}

// Moving a task to day d (or '' = no date). The time of an overdue task is expired (§4.1):
// it is dropped, so the task becomes flexible again. Appointments keep their time (§6.4) and
// recurring tasks keep it too (it belongs to the series, the next occurrences reuse it).
export const moveTo = (t, d, today) =>
  t.k !== 'app' && !t.r && t.tm && t.d && t.d < today ? { ...t, d, tm: '' } : { ...t, d };

// First working day after `from` (excluded) where `task` fits, up to 30 calendar days. '' if none.
// `from` is today. The candidate is tried as it would be written by moveTo(); a 'wait' task is
// tried as if it were active, otherwise it would never be planned and any day would "fit".
export function firstFit(task, from, tasks, opts) {
  let d = from;
  for (let i = 0; i < 30; i++) {
    d = nextWork(d);
    const ts = tasks.map(x => x.id === task.id ? { ...moveTo(x, d, from), s: x.s === 'wait' ? 'todo' : x.s } : x);
    if (!plan(d, ts, opts).over.some(o => o.id === task.id)) return d;
  }
  return '';
}

// Morning review queue: overdue first (by date, priority, creation), then undated.
export function reviewQueue(tasks, today) {
  const open = tasks.filter(t => t && !t.done);
  const late = open.filter(t => t.d && t.d < today).sort((x, y) => cmp(x.d, y.d) || cmp(x.tm || '99', y.tm || '99') || (y.pr - x.pr) || (x.c - y.c) || cmp(x.id, y.id));
  const nd = open.filter(t => !t.d).sort((x, y) => (y.pr - x.pr) || (x.c - y.c) || cmp(x.id, y.id));
  return [...late, ...nd].map(t => t.id);
}
// Next occurrence strictly after today (for "Salta alla prossima").
export function skipDate(t, today) { let x = step(t.d || today, t.r), i = 0; while (x <= today && i++ < 800) x = step(x, t.r); return x; }

/* quick-add parser */
const WD = { dom: 0, domenica: 0, lun: 1, 'lunedì': 1, lunedi: 1, mar: 2, 'martedì': 2, martedi: 2, mer: 3, 'mercoledì': 3, mercoledi: 3, gio: 4, 'giovedì': 4, giovedi: 4, ven: 5, 'venerdì': 5, venerdi: 5, sab: 6, sabato: 6 };
const RW = { giorno: 'd', giorni: 'd', 'giorno.': 'd', feriali: 'wd', settimana: 'w', mese: 'm' };
const APP_RE = /(^|[^\p{L}])(riunione|incontro|appuntamento|call|meeting|videochiamata|chiamata|telefonata|visita|colloquio|webinar|dentista|medico)(?![\p{L}])/iu;
const hm = s => { const m = String(s || '').match(/^(\d{1,2})(?:[:.](\d{2}))?$/); return m && +m[1] < 24 && +(m[2] || 0) < 60 ? +m[1] * 60 + +(m[2] || 0) : null; };
const lw = s => String(s || '').toLowerCase().replace(/[’`]/g, "'");
// Duration starting at token i: returns [minutes, tokensUsed] or null.
function durAt(w, i) {
  const l = lw(w[i]), nx = lw(w[i + 1]); let m;
  if (!l) return null;
  if ((m = l.match(/^(\d{1,3})(m|min)$/))) return [Math.min(1440, +m[1]), 1];
  if ((m = l.match(/^(\d{1,2})h(\d{1,2})?m?$/))) return [Math.min(1440, +m[1] * 60 + (+m[2] || 0)), 1];
  if (l === "mezz'ora" || l === 'mezzora') return [30, 1];
  if (l === "un'ora") return [60, 1];
  if (/^\d{1,3}$/.test(l) && +l > 0 && /^(min|minuti|minuto)$/.test(nx)) return [Math.min(1440, +l), 2];
  if (/^\d{1,2}$/.test(l) && +l > 0 && +l <= 24 && /^(ora|ore)$/.test(nx)) return [Math.min(1440, +l * 60), 2];
  return null;
}
export function parse(str, ctx = {}) {
  const now = ctx.now || new Date(), areas = ctx.areas || [], T = ymd(now), dow = now.getDay();
  const r = { t: '', a: null, d: null, tm: null, pr: null, est: null, r: null, k: null }, keep = [], w = String(str || '').trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < w.length; i++) {
    const l = lw(w[i]), nx = lw(w[i + 1]); let m, x, y, du;
    if (l === 'oggi') { r.d = T; continue; }
    if (l === 'domani') { r.d = add(T, 1); continue; }
    if (l === 'dopodomani') { r.d = add(T, 2); continue; }
    if (Object.hasOwn(WD, l)) { r.d = add(T, (WD[l] - dow + 7) % 7); continue; }
    if ((m = l.match(/^(\d{1,2})\/(\d{1,2})$/)) && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) { const yy = now.getFullYear(); let s = `${yy}-${pad(+m[2])}-${pad(+m[1])}`; if (s < T) s = `${yy + 1}-${pad(+m[2])}-${pad(+m[1])}`; r.d = s; continue; }
    if (l === 'dalle' && (x = hm(nx)) !== null && lw(w[i + 2]) === 'alle' && (y = hm(lw(w[i + 3]))) !== null && y > x) { r.tm = hhmm(x); r.est = y - x; r.k = 'app'; i += 3; continue; }
    if ((m = l.match(/^(\d{1,2}(?:[:.]\d{2})?)-(\d{1,2}(?:[:.]\d{2})?)$/)) && /[:.]/.test(l) && (x = hm(m[1])) !== null && (y = hm(m[2])) !== null && y > x) { r.tm = hhmm(x); r.est = y - x; r.k = 'app'; continue; }
    if (l === 'alle' && (m = nx.match(/^(\d{1,2})(?:[:.](\d{2}))?$/)) && +m[1] < 24 && +(m[2] || 0) < 60) { r.tm = `${pad(+m[1])}:${m[2] || '00'}`; i++; continue; }
    if ((m = l.match(/^(\d{1,2})[:.](\d{2})$/)) && +m[1] < 24 && +m[2] < 60) { r.tm = `${pad(+m[1])}:${m[2]}`; continue; }
    if (l === 'per' && durAt(w, i + 1)) continue;
    if ((du = durAt(w, i))) { r.est = du[0]; i += du[1] - 1; continue; }
    if (l === 'ogni' && Object.hasOwn(RW, nx)) { r.r = RW[nx]; i++; continue; }
    if (l === 'ogni' && Object.hasOwn(WD, nx)) { r.r = 'w'; r.d = add(T, (WD[nx] - dow + 7) % 7); i++; continue; }
    if (/^!+$/.test(l)) { r.pr = 3; continue; }
    if (l.length > 1 && l[0] === '#') { const a = areas.find(z => z.name.toLowerCase().startsWith(l.slice(1))); if (a) { r.a = a.id; continue; } }
    keep.push(w[i]);
  }
  r.t = keep.join(' ');
  if (r.tm && !r.k && APP_RE.test(r.t)) r.k = 'app';
  return r;
}

/* recurrence (nextDate and nextId moved here from app.js, same semantics) */
// Date of the occurrence created when `t` is completed on `today` (app.js complete()):
// the step after t.d, skipping the ones already past (an overdue daily task resumes today).
export function nextDate(t, today) { let x = step(t.d || today, t.r), i = 0; while (x < today && i++ < 800) x = step(x, t.r); return x; }
// Id of that occurrence: derived from the completed one, so two devices create the same row.
export function nextId(id) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'r' + (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
// Projected (never stored) dates of an open recurring task after its own date, up to `until`:
// what repeated completions would create (nextDate() first, then step()). [] if done or not recurring.
export function series(t, today, until, max = 200) {
  if (!t || !t.r || t.done || !t.d) return [];
  const out = []; let x = nextDate(t, today);
  while (x <= until && out.length < max) { out.push(x); x = step(x, t.r); }
  return out;
}
