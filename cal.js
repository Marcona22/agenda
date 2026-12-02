// cal.js — pure helpers for the month view and for drag and drop.
// No DOM, no network, no clock: every input comes from the caller (like plan.js).
import { pad, toD, add, wstart, okDate, num, hhmm, toMin, plan, firstFit, moveTo, nextId, series, DEF_APP, DEF_TASK } from './plan.js';

const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const dur = t => t.est > 0 ? t.est : (t.k === 'app' ? DEF_APP : DEF_TASK);

/* month grid */
// 'YYYY-MM' plus n months (n may be negative).
export function addMonth(ym, n) {
  const [y, m] = String(ym).split('-').map(Number), i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${pad(i % 12 + 1)}`;
}
export const okMonth = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : '';
// Always 6 Monday-first weeks (42 days) from the Monday on or before the 1st:
// the grid keeps the same height from one month to the next.
export function monthGrid(ym) { const s = wstart(ym + '-01'); return Array.from({ length: 42 }, (_, i) => add(s, i)); }

/* forecast of recurring tasks (computed, never stored) */
// Virtual copies of the next occurrences of every open recurring task, after today, up to `to`.
// Same dates the app will create when the task is completed (series() = nextDate() then step()).
// Strictly after today: when the series is overdue, today's slot is already the overdue row
// itself (in today's plan), so a forecast on today would count the same work twice.
// A series whose next row already exists (nextId) is projected from that row only: no doubles.
// The virtual id contains '#', which tasks_id_format never allows in a real id.
// Only dates in [from, to] are returned (the month grid passes its first and last day): the cap
// `max` counts inside that window, never from today, so far months are complete too.
export function ghosts(tasks, today, to, from = today, max = 62) {
  const ids = new Set(tasks.map(t => t && t.id)), out = [];
  for (const t of tasks) {
    if (!t || !t.r || t.done || !t.d || ids.has(nextId(t.id))) continue;
    let n = 0;
    for (const d of series(t, today, to, 100000)) {          // the loop is bounded by `to`
      if (d <= today || d < from) continue;
      out.push({ ...t, id: `${t.id}#${d}`, d, src: t.id, ghost: true, sub: [] });
      if (++n >= max) break;
    }
  }
  return out;
}

/* month index: one pass over the tasks, then per-day work */
// byDay: every task (open or done) by its date; late: open tasks dated before today.
export function monthIndex(tasks, today) {
  const byDay = new Map(), late = [];
  for (const t of tasks) {
    if (!t || !t.d) continue;
    (byDay.get(t.d) || byDay.set(t.d, []).get(t.d)).push(t);
    if (!t.done && t.d < today) late.push(t);
  }
  return { byDay, late };
}
// The tasks plan(day, …) actually reads: those dated `day`, plus the overdue ones when day is today.
// plan(day, dayTasks(...)) === plan(day, all tasks) (property test).
export function dayTasks(idx, day, today, gh = []) {
  const l = (idx.byDay.get(day) || []).concat(gh.filter(g => g.d === day));
  return day === today ? l.concat(idx.late) : l;
}
// Order inside a day cell: timed first (by time, appointment first on a tie),
// then appointments without time, then flexible tasks (doing, priority, creation).
export function cellOrder(x, y) {
  const a = toMin(x.tm), b = toMin(y.tm), ka = a >= 0 ? 0 : x.k === 'app' ? 1 : 2, kb = b >= 0 ? 0 : y.k === 'app' ? 1 : 2;
  return ka - kb || (ka === 0 ? a - b || (y.k === 'app') - (x.k === 'app') : 0)
    || ((y.s === 'doing') - (x.s === 'doing')) || (y.pr - x.pr) || (x.c - y.c) || cmp(x.id, y.id);
}
// Everything a month cell shows. level: 'none' | 'ok' | 'high' (>= 85% of the budget) | 'over'
// (something does not fit) for today and later; 'past' | 'late' (open items left) before today.
export function dayInfo(day, idx, today, opts, gh = []) {
  const all = idx.byDay.get(day) || [], open = all.filter(t => !t.done).sort(cellOrder);
  const g = gh.filter(x => x.d === day).sort(cellOrder);
  const info = { day, past: day < today, isToday: day === today, items: open, ghosts: g,
    apps: open.filter(t => t.k === 'app').length, todos: open.filter(t => t.k !== 'app').length,
    planned: 0, budget: 0, overN: 0, pct: 0, level: 'none' };
  if (info.past) { info.level = open.length ? 'late' : 'past'; return info; }
  const p = plan(day, dayTasks(idx, day, today, gh), opts);
  info.planned = p.stats.planned; info.budget = p.stats.budget; info.overN = p.over.length;
  info.pct = p.stats.budget ? Math.min(100, Math.round(p.stats.planned / p.stats.budget * 100)) : (p.over.length ? 100 : 0);
  info.level = p.over.length ? 'over' : !p.stats.planned ? 'none' : info.pct >= 85 ? 'high' : 'ok';
  return info;
}

/* drag and drop */
// Target of a [data-drop] element, from its dataset (strings from the DOM: everything re-validated).
//   data-drop = 'YYYY-MM-DD' | 'none' | 'd1' (tomorrow) | 'free' (first free day)
//   data-s / data-e (minutes) on a timeline row: a time on that day (e absent = exactly s)
export function readDrop(ds) {
  const v = String((ds && ds.drop) || '');
  if (v === 'none') return { type: 'none' };
  if (v === 'd1' || v === 'free') return { type: 'rel', rel: v };
  const d = okDate(v); if (!d) return null;
  if (ds.s == null || ds.s === '') return { type: 'day', d };
  const s = num(+ds.s, 0, 1439, -1);
  if (s < 0 || !/^\d{1,4}$/.test(String(ds.s))) return null;
  if (ds.e == null || ds.e === '') return { type: 'time', d, s, e: null };
  const e = /^\d{1,4}$/.test(String(ds.e)) ? num(+ds.e, 0, 1440, -1) : -1;
  return e > s ? { type: 'time', d, s, e } : null;
}
// Minute inside a free gap [s,e) for a task of `len` minutes, from the horizontal position
// frac (0..1): the gap start, then the 15-minute marks, never starting after e-len.
export function slotMin(s, e, len, frac) {
  const last = Math.max(s, e - len), c = [s];
  for (let x = Math.ceil((s + 1) / 15) * 15; x <= last; x += 15) c.push(x);
  const f = typeof frac === 'number' && isFinite(frac) ? Math.min(1, Math.max(0, frac)) : 0;
  return c[Math.min(c.length - 1, Math.floor(f * c.length))];
}
// What a drop writes: { n, kind:'day'|'none'|'time', d, m? } or { why, same? } when refused.
// ctx = { today, nowMin, frac, tasks, opts }  (tasks/opts only for 'free').
// Day moves use moveTo() (the rule of the ⋯ menu); taking the date away also clears the time.
export function dropPatch(t, tg, ctx) {
  const today = ctx.today;
  if (!t || t.done) return { why: 'Già fatta' };
  if (!tg) return { why: 'Rilascia su un giorno' };
  if (tg.type === 'rel') {
    if (tg.rel === 'd1') tg = { type: 'day', d: add(today, 1) };
    else {
      if (t.k === 'app') return { why: 'Per un appuntamento scegli il giorno' };
      const d = firstFit(t, today, ctx.tasks || [], ctx.opts || { today });
      if (!d) return { why: 'Nessun giorno libero nei prossimi 30 giorni' };
      tg = { type: 'day', d };
    }
  }
  if (tg.type === 'day') {
    if (tg.d < today) return { why: 'Non nei giorni passati' };
    if (tg.d === t.d) return { why: 'È già qui', same: true };
    return { n: moveTo(t, tg.d, today), kind: 'day', d: tg.d };
  }
  if (tg.type === 'none') {
    if (t.r) return { why: 'Le attività che si ripetono hanno sempre una data' };
    if (t.k === 'app') return { why: 'Un appuntamento ha bisogno di una data' };
    if (!t.d) return { why: 'È già senza data', same: true };
    return { n: { ...moveTo(t, '', today), tm: '' }, kind: 'none', d: '' };
  }
  if (tg.type === 'time') {
    const m = tg.e == null ? tg.s : slotMin(tg.s, tg.e, dur(t), ctx.frac);
    if (tg.d < today || (tg.d === today && m < Math.ceil(num(ctx.nowMin, 0, 1439, 0) / 5) * 5)) return { why: 'Orario passato' };
    if (t.d === tg.d && t.tm === hhmm(m)) return { why: 'È già qui', same: true };
    return { n: { ...t, d: tg.d, tm: hhmm(m) }, kind: 'time', d: tg.d, m };
  }
  return { why: 'Rilascia su un giorno' };
}
// Undo of a move restores only date and time, and only if nobody changed them since
// (another device, or a second move): a title edited elsewhere is kept, a deleted task stays deleted.
export function undoPatch(cur, wrote, prev) {
  if (!cur || !wrote || !!cur.done !== !!wrote.done || cur.d !== wrote.d || cur.tm !== wrote.tm) return null;
  return { ...cur, d: prev.d, tm: prev.tm };
}
// Toast suffix for a recurring task: the next occurrences follow the moved one (complete() uses step(t.d)).
const WDN = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
export function seriesNote(prev, res) {
  if (!prev || !prev.r || !res || !res.n) return '';
  if (res.kind !== 'day' && res.kind !== 'time') return '';
  // A time drop on another day can change both the weekday/day of month and the time: say both.
  const s = res.kind === 'time' && prev.tm !== res.n.tm ? ' · vale anche per le prossime' : '';
  const a = prev.d && toD(prev.d), b = toD(res.n.d);
  if (prev.r === 'w' && (!a || a.getDay() !== b.getDay())) return ` · da ora si ripete di ${WDN[b.getDay()]}` + s;
  if (prev.r === 'm' && (!a || a.getDate() !== b.getDate())) return ` · da ora si ripete il ${b.getDate()} del mese` + s;
  return s;
}
// Preview shown in the ghost before the drop, for a day target:
// 'ok' (fits) | 'over' (would not fit) | 'overlap' (appointment over another timed item) | '' (n/a).
export function verdict(n, tasks, opts) {
  if (!n || !n.d) return '';
  // Same data as the month cell and the day panel: the forecasts of that day included, computed
  // after the move (a recurring task being moved does not count its old series).
  const base = tasks.filter(x => x.id !== n.id).concat([{ ...n, s: n.s === 'wait' ? 'todo' : n.s }]);
  const ts = base.concat(ghosts(base, opts.today, n.d).filter(g => g.d === n.d));
  const p = plan(n.d, ts, opts);
  if (n.k === 'app') { const b = p.blocks.find(x => x.id === n.id); return b ? (b.overlap ? 'overlap' : 'ok') : ''; }
  if (toMin(n.tm) >= 0) { const b = p.blocks.find(x => x.id === n.id); return b && b.overlap ? 'overlap' : 'ok'; }
  return p.over.some(o => o.id === n.id) ? 'over' : 'ok';
}
