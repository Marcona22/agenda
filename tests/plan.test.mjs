import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, firstFit, moveTo, reviewQueue, skipDate, parse, cleanWh, DEF_WH } from '../plan.js';

const D = '2026-12-02'; // mercoledì
const T = (id, o) => ({ id, t: id, a: 'lavoro', d: D, tm: '', pr: 0, s: 'todo', wf: '', est: 0, r: '', sub: [], n: '', done: false, dt: null, c: 1, k: '', ...o });
const O = (o = {}) => ({ wh: DEF_WH, cap: 8, today: '2026-12-01', nowMin: 0, ...o }); // D is "tomorrow": full window
const ids = (p, type) => p.blocks.filter(b => b.type === type).map(b => `${b.id}@${b.s}-${b.e}`);

test('fills gaps between appointments, earliest fit, in work order', () => {
  const p = plan(D, [
    T('m1', { k: 'app', tm: '10:00', est: 60 }),
    T('a', { est: 60, pr: 3 }), T('b', { est: 90 }), T('c', { est: 30 }),
  ], O());
  assert.deepEqual(ids(p, 'app'), ['m1@600-660']);
  assert.deepEqual(ids(p, 'task'), ['a@540-600', 'b@660-750', 'c@750-780']);
  assert.equal(p.stats.planned, 180);
  assert.deepEqual(p.over, []);
  assert.ok(p.blocks.some(b => b.type === 'brk' && b.s === 780 && b.e === 840));
});
test('never splits a task; reports the longest gap', () => {
  const p = plan(D, [T('m', { k: 'app', tm: '10:00', est: 420 }), T('big', { est: 120 })], O()); // 10-17 busy
  assert.equal(p.over[0].id, 'big'); assert.equal(p.over[0].why, 'spazio'); assert.equal(p.over[0].maxGap, 60);
});
test('cap limits operative work, smaller later tasks can still fit', () => {
  const p = plan(D, [T('a', { est: 120, pr: 3 }), T('b', { est: 60, pr: 2 }), T('c', { est: 30, pr: 1 })], O({ cap: 2 }));
  assert.deepEqual(p.over.map(o => [o.id, o.why]), [['b', 'capacita'], ['c', 'capacita']]);
  const q = plan(D, [T('a', { est: 90, pr: 3 }), T('b', { est: 60, pr: 2 }), T('c', { est: 30, pr: 1 })], O({ cap: 2 }));
  assert.deepEqual(q.over.map(o => o.id), ['b']); assert.equal(q.stats.planned, 120);
});
test('timed operative tasks consume cap, appointments do not', () => {
  const p = plan(D, [T('f', { tm: '09:00', est: 60 }), T('m', { k: 'app', tm: '11:00', est: 60 }), T('x', { est: 60 })], O({ cap: 1 }));
  assert.equal(p.stats.budget, 0); assert.equal(p.over[0].id, 'x');
});
test('missing estimate: 30m task, 60m appointment, flagged', () => {
  const p = plan(D, [T('m', { k: 'app', tm: '09:00' }), T('x', {})], O());
  const m = p.blocks.find(b => b.id === 'm'), x = p.blocks.find(b => b.id === 'x');
  assert.equal(m.e - m.s, 60); assert.equal(x.e - x.s, 30); assert.ok(m.est0 && x.est0);
  assert.equal(x.s, 600);
});
test('today starts from now rounded up to 5 minutes and includes overdue', () => {
  const p = plan(D, [T('late', { d: '2026-11-28', est: 30 }), T('x', { est: 30 }), T('fut', { d: '2026-12-05', est: 30 })], { wh: DEF_WH, cap: 8, today: D, nowMin: 10 * 60 + 2 });
  assert.equal(p.start, 605);
  assert.deepEqual(ids(p, 'task'), ['late@605-635', 'x@635-665']);
  assert.equal(p.blocks.find(b => b.id === 'late').late, true);
});
test('doing goes first, wait and done are excluded', () => {
  const p = plan(D, [T('a', { est: 30, pr: 3 }), T('b', { est: 30, s: 'doing' }), T('w', { est: 30, s: 'wait' }), T('d', { est: 30, done: true })], O());
  assert.deepEqual(ids(p, 'task'), ['b@540-570', 'a@570-600']);
});
test('after working hours everything is "tardi"', () => {
  const p = plan(D, [T('x', { est: 30 })], { wh: DEF_WH, cap: 8, today: D, nowMin: 18 * 60 + 30 });
  assert.equal(p.over[0].why, 'tardi'); assert.ok(p.stats.ended);
});
test('overlapping and out-of-hours appointments', () => {
  const p = plan(D, [T('m1', { k: 'app', tm: '09:00', est: 60 }), T('m2', { k: 'app', tm: '09:30', est: 30 }), T('ev', { k: 'app', tm: '20:00', est: 120 }), T('late', { k: 'app', tm: '23:30', est: 120 })], O());
  assert.ok(p.blocks.find(b => b.id === 'm1').overlap && p.blocks.find(b => b.id === 'm2').overlap);
  assert.equal(p.blocks.find(b => b.id === 'late').e, 1440);
  assert.equal(p.stats.free, 540 - 60 - 60); // 9-18 minus 9-10 minus break
});
test('untimed appointment is listed, not planned; deterministic output', () => {
  const tasks = [T('u', { k: 'app' }), T('a', { est: 30 }), T('b', { est: 30 })];
  const p1 = plan(D, tasks, O()), p2 = plan(D, [...tasks].reverse(), O());
  assert.deepEqual(p1.untimed, ['u']); assert.deepEqual(p1, p2);
});
test('no break when bs === be; invalid hours fall back to defaults', () => {
  assert.deepEqual(cleanWh({ s: 600, e: 500 }), DEF_WH);
  assert.deepEqual(cleanWh({ s: 480, e: 1020, bs: 900, be: 800 }), { s: 480, e: 1020, bs: 0, be: 0 });
  assert.deepEqual(cleanWh({ s: '480' }), DEF_WH);
  const p = plan(D, [T('x', { est: 540 })], O({ cap: 9, wh: { s: 540, e: 1080, bs: 0, be: 0 } }));
  assert.deepEqual(p.over, []);
});
test('firstFit skips weekends and full days', () => {
  const tasks = [T('x', { d: '2026-12-04', est: 120 }), T('full', { d: '2026-12-07', k: 'app', tm: '09:00', est: 540 })];
  assert.equal(firstFit(tasks[0], '2026-12-04', tasks, O()), '2026-12-08'); // ven -> (sab, dom, lun pieno) -> mar
});
test('moveTo drops the expired time of an overdue task, not of appointments or recurring ones', () => {
  assert.equal(moveTo(T('l', { d: '2026-11-30', tm: '09:00' }), D, D).tm, '');
  assert.equal(moveTo(T('l', { d: '2026-11-30', tm: '09:00' }), '', D).tm, '');
  assert.equal(moveTo(T('a', { d: '2026-11-30', tm: '09:00', k: 'app' }), D, D).tm, '09:00');
  assert.equal(moveTo(T('r', { d: '2026-11-30', tm: '09:00', r: 'd' }), D, D).tm, '09:00');
  assert.equal(moveTo(T('f', { d: D, tm: '09:00' }), '2026-12-03', D).tm, '09:00'); // not overdue
  // moved to today, the overdue task is planned in a free gap, not left as a past fixed block
  const n = moveTo(T('l', { d: '2026-11-30', tm: '08:00', est: 60 }), D, D);
  const p = plan(D, [n], { wh: DEF_WH, cap: 8, today: D, nowMin: 600 });
  assert.deepEqual(ids(p, 'task'), ['l@600-660']); assert.deepEqual(ids(p, 'fix'), []);
});
test('firstFit tries an overdue timed task as flexible and skips a full day', () => {
  const tasks = [T('late', { d: '2026-11-30', tm: '09:00', est: 120 }), T('full2', { d: '2026-12-03', k: 'app', tm: '09:00', est: 540 })];
  assert.equal(firstFit(tasks[0], D, tasks, O({ today: D, nowMin: 660 })), '2026-12-04');
});
test('firstFit tries a waiting task as active', () => {
  const tasks = [T('w', { d: '', s: 'wait', est: 120 }), T('full2', { d: '2026-12-03', k: 'app', tm: '09:00', est: 540 })];
  assert.equal(firstFit(tasks[0], D, tasks, O({ today: D })), '2026-12-04');
});
test('review queue and skipDate', () => {
  const tasks = [T('n2', { d: '', pr: 0, c: 5 }), T('l2', { d: '2026-11-30' }), T('n1', { d: '', pr: 3, c: 9 }), T('l1', { d: '2026-11-20' }), T('ok', { d: D }), T('dn', { d: '2026-11-01', done: true })];
  assert.deepEqual(reviewQueue(tasks, D), ['l1', 'l2', 'n1', 'n2']);
  assert.equal(skipDate({ d: '2026-11-30', r: 'd' }, D), '2026-12-03');
  assert.equal(skipDate({ d: '2026-11-25', r: 'w' }, D), '2026-12-09');
});

const now = new Date(2026, 11, 2, 9, 0); // mer 2 dic 2026
const areas = [{ id: 'lavoro', name: 'Lavoro' }];
const P = s => parse(s, { now, areas });
test('parse: ranges make appointments', () => {
  assert.deepEqual({ ...P('Riunione con Bianchi dalle 10 alle 11:30') }, { t: 'Riunione con Bianchi', a: null, d: null, tm: '10:00', pr: null, est: 90, r: null, k: 'app' });
  const r = P('Dentista 9:30-10:15 gio'); assert.equal(r.tm, '09:30'); assert.equal(r.est, 45); assert.equal(r.k, 'app'); assert.equal(r.d, '2026-12-03'); assert.equal(r.t, 'Dentista');
  const z = P('Revisione capitoli 3-5'); assert.equal(z.t, 'Revisione capitoli 3-5'); assert.equal(z.tm, null);
  const bad = P('Turno dalle 11 alle 10'); assert.equal(bad.est, null); assert.equal(bad.tm, '10:00'); assert.equal(bad.k, null);
});
test('parse: durations', () => {
  assert.equal(P('Leggere report per 2 ore').est, 120); assert.equal(P('Leggere report per 2 ore').t, 'Leggere report');
  assert.equal(P('Studiare 45 minuti').est, 45);
  assert.equal(P('Bozza 30 min').est, 30);
  assert.equal(P('Bozza 1h30m').est, 90);
  assert.equal(P('Telefonata mezz’ora alle 9').est, 30);
  assert.equal(P("Ordinare un'ora").est, 60);
  assert.equal(P('Fare ora la spesa').t, 'Fare ora la spesa');
  assert.equal(P('Viaggio per Roma').t, 'Viaggio per Roma');
});
test('parse: keyword appointments need a time; old grammar unchanged', () => {
  assert.equal(P('Call fornitore alle 15 30m').k, 'app');
  assert.equal(P('Riunione budget').k, null);
  assert.equal(P('Inviare preventivo ven 15:00').k, null);
  assert.equal(P('Richiamata cliente alle 10').k, null); // "Richiamata" is not "chiamata"
  const r = P('Preparare offerta domani 1h30 #lav !');
  assert.deepEqual([r.t, r.a, r.d, r.est, r.pr], ['Preparare offerta', 'lavoro', '2026-12-03', 90, 3]);
  assert.equal(P('Pagare ogni mese').r, 'm');
});
