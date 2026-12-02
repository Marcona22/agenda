import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, add, step, nextDate, nextId, series, DEF_WH } from '../plan.js';
import { addMonth, okMonth, monthGrid, ghosts, monthIndex, dayTasks, cellOrder, dayInfo, readDrop, slotMin, dropPatch, undoPatch, seriesNote, verdict } from '../cal.js';
import { classify, edgeSpeed, LONG } from '../dnd.js';

const D = '2026-12-02'; // mercoledì
const T = (id, o) => ({ id, t: id, a: 'lavoro', d: D, tm: '', pr: 0, s: 'todo', wf: '', est: 0, r: '', sub: [], n: '', done: false, dt: null, c: 1, k: '', ...o });
const O = (o = {}) => ({ wh: DEF_WH, cap: 8, today: D, nowMin: 0, ...o });
const C = (o = {}) => ({ today: D, nowMin: 600, frac: 0, tasks: [], opts: O(), ...o });

/* recurrence helpers moved to plan.js */
test('nextDate: same rule as the old app.js nextDate (skips past occurrences, may land on today)', () => {
  assert.equal(nextDate({ d: '2026-11-25', r: 'w' }, D), '2026-12-02');     // overdue weekly resumes today
  assert.equal(nextDate({ d: '2026-11-11', r: 'w' }, D), '2026-12-02');
  assert.equal(nextDate({ d: D, r: 'd' }, D), '2026-12-03');
  assert.equal(nextDate({ d: '2026-12-04', r: 'wd' }, D), '2026-12-07');    // Friday -> Monday
  assert.equal(nextDate({ d: '', r: 'd' }, D), '2026-12-03');
  const old = (t, today) => { let x = step(t.d || today, t.r), i = 0; while (x < today && i++ < 800) x = step(x, t.r); return x; };
  for (let d = '2026-01-01'; d < '2027-06-30'; d = add(d, 3)) for (const r of ['d', 'wd', 'w', 'm']) assert.equal(nextDate({ d, r }, D), old({ d, r }, D));
});
test('nextId is deterministic and changes with the id', () => {
  assert.equal(nextId('tabc'), nextId('tabc'));
  assert.notEqual(nextId('tabc'), nextId('tabd'));
  assert.match(nextId('x'), /^r[0-9a-z]+$/);
});
test('series: projected dates (never the past ones), monthly drift, limits', () => {
  assert.deepEqual(series(T('w', { d: D, r: 'w' }), D, '2026-12-31'), ['2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']);
  assert.deepEqual(series(T('w', { d: '2026-11-11', r: 'w' }), D, '2026-12-16'), ['2026-12-02', '2026-12-09', '2026-12-16']);
  assert.deepEqual(series(T('m', { d: '2027-01-31', r: 'm' }), D, '2027-04-30'), ['2027-02-28', '2027-03-28', '2027-04-28']);
  assert.deepEqual(series(T('f', { d: '2026-12-04', r: 'wd' }), D, '2026-12-08'), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(series(T('x', { r: 'w', done: true }), D, '2027-12-31'), []);
  assert.deepEqual(series(T('x', {}), D, '2027-12-31'), []);
  assert.equal(series(T('x', { r: 'd' }), D, '2030-12-31').length, 200);
});

/* month grid */
test('addMonth / okMonth', () => {
  assert.equal(addMonth('2026-12', 1), '2027-01');
  assert.equal(addMonth('2027-01', -1), '2026-12');
  assert.equal(addMonth('2026-12', -12), '2025-12');
  assert.equal(addMonth('2026-03', 0), '2026-03');
  assert.equal(okMonth('2026-13'), ''); assert.equal(okMonth('2026-12'), '2026-12'); assert.equal(okMonth('x'), '');
});
test('monthGrid: 42 days from the Monday on/before the 1st, no gaps across DST', () => {
  const g = monthGrid('2026-12');
  assert.equal(g.length, 42); assert.equal(g[0], '2026-11-30'); assert.equal(g[41], '2027-01-10');
  assert.equal(monthGrid('2027-02')[0], '2027-02-01');                   // the 1st is a Monday
  assert.equal(monthGrid('2026-03')[0], '2026-02-23');
  for (const ym of ['2026-03', '2026-10', '2027-03', '2027-10']) {
    const m = monthGrid(ym); for (let i = 1; i < 42; i++) assert.equal(m[i], add(m[i - 1], 1));
    assert.ok(m.includes(ym + '-01'));
  }
});

/* forecast */
test('ghosts: occurrences after today only, virtual ids, no doubles when the next row exists', () => {
  const w = T('w', { d: '2026-11-25', r: 'w', tm: '10:00', k: 'app' });
  const g = ghosts([w, T('plain')], D, '2026-12-20');
  assert.deepEqual(g.map(x => x.d), ['2026-12-09', '2026-12-16']);       // not today: the overdue row is today's
  assert.ok(g.every(x => x.ghost && x.src === 'w' && x.id.includes('#') && x.tm === '10:00'));
  assert.deepEqual(ghosts([w, T(nextId('w'), { d: '2026-12-02', r: 'w' })], D, '2026-12-10').map(x => x.id), [`${nextId('w')}#2026-12-09`]);
  assert.deepEqual(ghosts([T('d', { r: 'w', done: true })], D, '2027-01-31'), []);
});

/* month index and day info */
test('dayTasks feeds plan() exactly what it reads (property test, 300 random tasks)', () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const tasks = Array.from({ length: 300 }, (_, i) => T('t' + i, { d: rnd(5) ? add(D, rnd(40) - 15) : '', tm: rnd(3) ? '' : `${String(8 + rnd(10)).padStart(2, '0')}:${rnd(2) ? '00' : '30'}`,
    est: [0, 15, 30, 60, 120][rnd(5)], k: rnd(4) ? '' : 'app', done: !rnd(6), s: ['todo', 'doing', 'wait'][rnd(3)], pr: rnd(4), r: rnd(8) ? '' : 'w' }));
  const idx = monthIndex(tasks, D), gh = ghosts(tasks, D, add(D, 40)), opts = O({ nowMin: 610 });
  for (let i = -3; i < 30; i++) {
    const day = add(D, i);
    assert.deepEqual(plan(day, dayTasks(idx, day, D, gh), opts), plan(day, tasks.concat(gh), opts), day);
  }
});
test('cellOrder: timed first (appointment wins a tie), then untimed appointments, then flexible', () => {
  const l = [T('f1', { pr: 1 }), T('ua', { k: 'app' }), T('t11', { tm: '11:00' }), T('a10', { tm: '10:00', k: 'app' }), T('x10', { tm: '10:00' }), T('f3', { pr: 3 })];
  assert.deepEqual(l.sort(cellOrder).map(t => t.id), ['a10', 'x10', 't11', 'ua', 'f3', 'f1']);
});
test('dayInfo: levels, counts, past days', () => {
  const opts = O({ cap: 6, today: '2026-12-01' }), today = '2026-12-01';
  const info = (tasks, day = D) => dayInfo(day, monthIndex(tasks, today), today, opts);
  assert.equal(info([]).level, 'none');
  assert.equal(info([T('a', { est: 150 }), T('b', { est: 150 })]).level, 'ok');   // 300/360 = 83% (tasks are never split)
  assert.equal(info([T('a', { est: 150 }), T('b', { est: 180 })]).level, 'high');  // 330/360 = 92%
  const o = info([T('m', { k: 'app', tm: '09:00', est: 480 }), T('a', { est: 120 })]);
  assert.equal(o.level, 'over'); assert.equal(o.overN, 1); assert.equal(o.apps, 1); assert.equal(o.todos, 1);
  const p = dayInfo('2026-11-28', monthIndex([T('l', { d: '2026-11-28' }), T('dn', { d: '2026-11-28', done: true })], today), today, opts);
  assert.equal(p.level, 'late'); assert.deepEqual(p.items.map(t => t.id), ['l']);
  assert.equal(dayInfo('2026-11-27', monthIndex([], today), today, opts).level, 'past');
  const w = T('w', { d: '2026-12-01', r: 'w', k: 'app', tm: '10:00' }), gh = ghosts([w], today, '2026-12-31');
  assert.deepEqual(dayInfo('2026-12-08', monthIndex([w], today), today, opts, gh).ghosts.map(g => g.src), ['w']);
});

/* drag and drop */
test('readDrop validates the DOM strings', () => {
  assert.deepEqual(readDrop({ drop: '2026-12-04' }), { type: 'day', d: '2026-12-04' });
  assert.deepEqual(readDrop({ drop: 'none' }), { type: 'none' });
  assert.deepEqual(readDrop({ drop: 'd1' }), { type: 'rel', rel: 'd1' });
  assert.deepEqual(readDrop({ drop: 'free' }), { type: 'rel', rel: 'free' });
  assert.deepEqual(readDrop({ drop: D, s: '600', e: '720' }), { type: 'time', d: D, s: 600, e: 720 });
  assert.deepEqual(readDrop({ drop: D, s: '600' }), { type: 'time', d: D, s: 600, e: null });
  for (const bad of [{ drop: '2026-12-04"><img>' }, { drop: '' }, {}, null, { drop: D, s: 'x' }, { drop: D, s: '700', e: '600' }, { drop: D, s: '-5' }, { drop: 'javascript:' }])
    assert.equal(readDrop(bad), null, JSON.stringify(bad));
});
test('slotMin: gap start, then quarter hours, never past e-len', () => {
  assert.equal(slotMin(600, 720, 30, 0), 600);
  assert.equal(slotMin(600, 720, 30, 0.99), 690);
  assert.equal(slotMin(600, 720, 30, 0.5), 645);
  assert.equal(slotMin(605, 720, 30, 0), 605);
  assert.equal(slotMin(605, 720, 30, 0.2), 615);
  assert.equal(slotMin(600, 610, 60, 0.9), 600);                          // task longer than the gap
  assert.equal(slotMin(600, 720, 30, NaN), 600);
});
test('dropPatch: day targets (moveTo rule)', () => {
  const late = T('l', { d: '2026-11-28', tm: '09:00' });
  assert.deepEqual(dropPatch(late, { type: 'day', d: '2026-12-04' }, C()).n, { ...late, d: '2026-12-04', tm: '' });  // expired time dropped
  const app = T('a', { k: 'app', tm: '10:00' });
  assert.equal(dropPatch(app, { type: 'day', d: '2026-12-04' }, C()).n.tm, '10:00');                                 // appointment keeps time
  assert.equal(dropPatch(T('r', { r: 'w', tm: '08:00', d: '2026-11-25' }), { type: 'day', d: D }, C()).n.tm, '08:00'); // series keeps time
  assert.deepEqual(dropPatch(T('x'), { type: 'day', d: D }, C()), { why: 'È già qui', same: true });
  assert.equal(dropPatch(T('x'), { type: 'day', d: '2026-12-01' }, C()).why, 'Non nei giorni passati');
  assert.equal(dropPatch(T('x', { done: true }), { type: 'day', d: '2026-12-04' }, C()).why, 'Già fatta');
  assert.equal(dropPatch(T('x'), null, C()).why, 'Rilascia su un giorno');
});
test('dropPatch: no date (clears the time), refused for series and appointments', () => {
  const r = dropPatch(T('x', { tm: '15:00' }), { type: 'none' }, C());
  assert.equal(r.kind, 'none'); assert.equal(r.n.d, ''); assert.equal(r.n.tm, '');
  assert.equal(dropPatch(T('x', { r: 'w' }), { type: 'none' }, C()).why, 'Le attività che si ripetono hanno sempre una data');
  assert.equal(dropPatch(T('x', { k: 'app' }), { type: 'none' }, C()).why, 'Un appuntamento ha bisogno di una data');
  assert.equal(dropPatch(T('x', { d: '' }), { type: 'none' }, C()).same, true);
});
test('dropPatch: times on the timeline', () => {
  const r = dropPatch(T('x', { est: 30 }), { type: 'time', d: D, s: 660, e: 780 }, C({ frac: 0.5 }));
  assert.equal(r.kind, 'time'); assert.equal(r.n.tm, '11:45'); assert.equal(r.n.d, D);
  assert.equal(dropPatch(T('x'), { type: 'time', d: D, s: 540, e: null }, C()).why, 'Orario passato');   // now 10:00
  assert.equal(dropPatch(T('x'), { type: 'time', d: D, s: 600, e: null }, C()).n.tm, '10:00');
  assert.equal(dropPatch(T('x'), { type: 'time', d: '2026-12-03', s: 540, e: null }, C()).n.tm, '09:00');
  assert.equal(dropPatch(T('x', { tm: '11:00' }), { type: 'time', d: D, s: 660, e: null }, C()).same, true);
  assert.equal(dropPatch(T('x', { d: '' }), { type: 'time', d: '2026-12-03', s: 600, e: null }, C()).n.d, '2026-12-03');
});
test('dropPatch: dock targets (tomorrow, first free day)', () => {
  assert.equal(dropPatch(T('x'), { type: 'rel', rel: 'd1' }, C()).n.d, '2026-12-03');
  assert.equal(dropPatch(T('x', { d: '2026-12-03' }), { type: 'rel', rel: 'd1' }, C()).same, true);
  const busy = [T('b1', { d: '2026-12-03', est: 240 }), T('b2', { d: '2026-12-03', est: 120 })], x = T('x', { est: 120 });
  const f = dropPatch(x, { type: 'rel', rel: 'free' }, C({ tasks: busy.concat([x]), opts: O({ cap: 6 }) }));
  assert.equal(f.n.d, '2026-12-04');
  assert.equal(dropPatch(T('a', { k: 'app' }), { type: 'rel', rel: 'free' }, C()).why, 'Per un appuntamento scegli il giorno');
  assert.equal(dropPatch(T('h', { est: 1440 }), { type: 'rel', rel: 'free' }, C({ tasks: [T('h', { est: 1440 })] })).why, 'Nessun giorno libero nei prossimi 30 giorni');
});
test('undoPatch: restores date and time only, refuses after a later change', () => {
  const prev = T('x', { d: D, tm: '' }), wrote = { ...prev, d: '2026-12-04' };
  assert.deepEqual(undoPatch({ ...wrote, t: 'renamed elsewhere' }, wrote, prev), { ...wrote, t: 'renamed elsewhere', d: D, tm: '' });
  assert.equal(undoPatch({ ...wrote, d: '2026-12-05' }, wrote, prev), null);
  assert.equal(undoPatch(undefined, wrote, prev), null);                  // deleted elsewhere: stays deleted
  assert.equal(undoPatch({ ...wrote, done: true }, wrote, prev), null);
});
test('seriesNote: what happens to the next occurrences', () => {
  const w = T('w', { r: 'w', d: D });                                   // Wednesday
  assert.equal(seriesNote(w, dropPatch(w, { type: 'day', d: '2026-12-03' }, C())), ' · da ora si ripete di giovedì');
  assert.equal(seriesNote(w, dropPatch(w, { type: 'day', d: '2026-12-09' }, C())), '');   // same weekday
  const m = T('m', { r: 'm', d: D });
  assert.equal(seriesNote(m, dropPatch(m, { type: 'day', d: '2026-12-04' }, C())), ' · da ora si ripete il 4 del mese');
  assert.equal(seriesNote(T('d', { r: 'd' }), dropPatch(T('d', { r: 'd' }), { type: 'day', d: '2026-12-04' }, C())), '');
  assert.equal(seriesNote(w, dropPatch(w, { type: 'time', d: D, s: 900, e: null }, C())), ' · vale anche per le prossime');
  assert.equal(seriesNote(T('x'), dropPatch(T('x'), { type: 'day', d: '2026-12-04' }, C())), '');
});
test('verdict: fits / does not fit / overlaps, before the drop', () => {
  const opts = O({ cap: 6, today: '2026-12-01' }), busy = [T('b1', { d: '2026-12-03', est: 240 }), T('b2', { d: '2026-12-03', est: 90 })];
  assert.equal(verdict({ ...T('x', { est: 30 }), d: '2026-12-03' }, busy, opts), 'ok');
  assert.equal(verdict({ ...T('x', { est: 60 }), d: '2026-12-03' }, busy, opts), 'over');
  const m = T('m', { d: '2026-12-03', k: 'app', tm: '10:00', est: 60 });
  assert.equal(verdict({ ...T('a', { k: 'app', tm: '10:30' }), d: '2026-12-03' }, [m], opts), 'overlap');
  assert.equal(verdict({ ...T('a', { k: 'app', tm: '11:00' }), d: '2026-12-03' }, [m], opts), 'ok');
  assert.equal(verdict({ ...T('a', { k: 'app' }), d: '2026-12-03' }, [m], opts), '');   // no time: takes no room
  assert.equal(verdict({ ...T('w', { est: 30, s: 'wait' }), d: '2026-12-03' }, busy, opts), 'ok');
  assert.equal(verdict({ ...T('w', { est: 60, s: 'wait' }), d: '2026-12-03' }, busy, opts), 'over');   // judged as if active
});

/* gesture math of dnd.js (DOM-free part) */
test('classify: long press vs scroll vs mouse drag', () => {
  assert.equal(classify(true, 3, 100), 'wait');
  assert.equal(classify(true, 5, LONG), 'drag');
  assert.equal(classify(true, 12, 50), 'scroll');
  assert.equal(classify(false, 3, 0), 'wait');
  assert.equal(classify(false, 6, 0), 'drag');
});
test('edgeSpeed: bands below a sticky header and above the dock/tabs', () => {
  assert.equal(edgeSpeed(400, 0, 800), 0);
  assert.equal(edgeSpeed(0, 0, 800), -18);
  assert.equal(edgeSpeed(28, 0, 800), -9);
  assert.equal(edgeSpeed(800, 0, 800), 18);
  assert.equal(edgeSpeed(100, 300, 800), 0);                             // on the sticky grid: never scroll
  assert.equal(edgeSpeed(300, 300, 800), -18);
});

/* review fixes, part 2 */
test('ghosts: the cap counts inside the shown grid, not from today (far months are complete)', () => {
  const daily = T('dd', { r: 'd' }), weekly = T('ww', { r: 'w' }), wd = T('wd', { r: 'wd' });
  const g3 = monthGrid('2027-03'), g = ghosts([daily], D, g3[41], g3[0]);
  assert.equal(g.length, 42);
  assert.deepEqual([g[0].d, g[41].d], [g3[0], g3[41]]);
  const g8 = monthGrid('2028-03');
  assert.equal(ghosts([weekly], D, g8[41], g8[0]).length, 6);
  const g2 = monthGrid('2027-02'), w2 = ghosts([daily, wd], D, g2[41], g2[0]);
  assert.equal(w2.filter(x => x.src === 'dd').length, 42);
  assert.equal(w2.filter(x => x.src === 'wd').length, 30);
  assert.ok(ghosts([daily], D, g3[41], g3[0]).every(x => x.d >= g3[0] && x.d > D));
  assert.equal(ghosts([daily], D, add(D, 400)).length, 62);            // default from = today: same cap as before
});
test('verdict counts the forecasts of the target day, like the cell and the panel', () => {
  const opts = O({ cap: 1, today: D }), rr = T('rr', { d: '2026-12-03', r: 'w', est: 60, pr: 3 });
  assert.equal(verdict({ ...T('x', { est: 60 }), d: '2026-12-10' }, [rr], opts), 'over');
  assert.equal(verdict({ ...T('x', { est: 60 }), d: '2026-12-11' }, [rr], opts), 'ok');
  // the recurring task itself moved to the 10th: its old series (the forecast on the 10th) is not counted
  assert.equal(verdict({ ...rr, d: '2026-12-10' }, [rr], opts), 'ok');
});
test('seriesNote: a time drop on another day says both the new weekday and the time', () => {
  const w = T('w', { d: '2026-12-07', r: 'w' });                        // Monday
  assert.equal(seriesNote(w, dropPatch(w, { type: 'time', d: '2026-12-10', s: 600, e: null }, C())), ' · da ora si ripete di giovedì · vale anche per le prossime');
  const m = T('m', { d: '2026-12-07', r: 'm' });
  assert.equal(seriesNote(m, dropPatch(m, { type: 'time', d: '2026-12-10', s: 600, e: null }, C())), ' · da ora si ripete il 10 del mese · vale anche per le prossime');
});
test('edgeSpeed: never scrolls with the finger on the dock / tab bar (below `bottom`)', () => {
  assert.equal(edgeSpeed(801, 0, 800), 0);
  assert.equal(edgeSpeed(767, 0, 608), 0);
  assert.equal(edgeSpeed(800, 0, 800), 18);
});
