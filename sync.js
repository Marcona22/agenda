// sync.js — Supabase adapter for Agenda.
// Owns: authentication (email OTP), local cache, offline write queue,
// incremental download, Realtime subscription and the sync status line.
// The UI (app.js) talks to it only through the hooks passed to init()
// and the exported functions below.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm';

const BATCH = 200;   // rows per upsert
const PAGE = 1000;   // rows per download page (PostgREST default max)
const MARGIN = 60e3; // re-read the last minute on every incremental pull

let sb = null, hooks = null, user = null, channel = null;
let pending = {};          // task id -> row waiting to be uploaded
let pendingProfile = null; // profile row waiting to be uploaded
let stamps = {};           // task id -> updated_at (ms) of the version we hold
let profileStamp = 0;
let since = null;          // highest server synced_at already downloaded
let flushing = false, again = false, lastError = null, pulled = false;
let retryTimer = null, retryDelay = 2000, flushTimer = null, cacheTimer = null;
let pulling = null, idleWaiters = [];
let schemaWarned = false;  // "run migration 002" toast already shown in this session
let base = '';             // project URL without trailing slash (calendar feed link)
// Saved session not renewed yet (weak network, iPhone waking up): the app works on the local copy,
// sends and downloads nothing, and keeps renewing instead of asking for a new code.
// authFailed: a renewal really failed (status shows «Riconnessione…» instead of «Collegamento…»).
let authWait = false, authFailed = false, authTimer = null, authDelay = 5000, resuming = false;

/* ---------- helpers ---------- */
const iso = ms => new Date(ms).toISOString();
// Postgres returns microseconds; trim to milliseconds so every browser parses it.
const toMs = s => (s ? Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1')) || 0 : 0);
const readJSON = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
const key = s => `agenda:${user.id}:${s}`;
const isDataError = e => !!(e && typeof e.code === 'string' && /^(22|23)/.test(e.code));
// Unknown column: the client is newer than the database (migration 002 not run yet).
const isSchemaError = e => !!(e && (e.code === 'PGRST204' || e.code === '42703'));
// Refresh token of the session saved by supabase-js for this user (null if none / other user).
function storedRefresh(uid) {
  const s = readJSON('agenda-auth');
  const tok = s && (s.refresh_token || (s.currentSession && s.currentSession.refresh_token));
  const id = s && ((s.user && s.user.id) || (s.currentSession && s.currentSession.user && s.currentSession.user.id));
  return tok && (!uid || !id || id === uid) ? tok : null;
}
const pendingCount = () => Object.keys(pending).length + (pendingProfile ? 1 : 0);

function toRow(id, t, u, deleted) {
  t = t || {};
  return {
    user_id: user.id, id,
    title: t.t || '', area_id: t.a || '',
    due_date: t.d || null, due_time: t.tm || null,
    priority: t.pr || 0, status: t.s || 'todo', waiting_for: t.wf || '',
    estimate_min: t.est || 0, recurrence: t.r || '',
    // Only when the caller knows the field: an older app.js (cached during an update) has no
    // `k`, and must leave the stored kind alone instead of turning an appointment into a task.
    ...('k' in t ? { kind: t.k === 'app' ? 'app' : '' } : {}),
    checklist: Array.isArray(t.sub) ? t.sub : [], notes: t.n || '',
    done: !!t.done, done_at: t.done && t.dt ? iso(t.dt) : null,
    created_at: iso(t.c || u), updated_at: iso(u),
    deleted_at: deleted ? iso(u) : null,
  };
}
function fromRow(r) {
  return {
    t: r.title, a: r.area_id, d: r.due_date || '', tm: (r.due_time || '').slice(0, 5),
    pr: r.priority, s: r.status, wf: r.waiting_for, est: r.estimate_min, r: r.recurrence,
    sub: r.checklist, n: r.notes, done: r.done,
    k: r.kind === 'app' ? 'app' : '',
    dt: r.done_at ? toMs(r.done_at) : null, c: r.created_at ? toMs(r.created_at) : 0,
  };
}

/* ---------- persistence ---------- */
function saveQueue() { if (user) writeJSON(key('queue'), { pending, pendingProfile }); }
function saveCache() {
  clearTimeout(cacheTimer); cacheTimer = null;
  if (!user) return;
  const s = hooks.snapshot();
  if (!writeJSON(key('cache'), { ...s, stamps, profileStamp, since })) hooks.notify('Memoria locale piena: la copia offline non è aggiornata.');
}
function saveCacheSoon() { if (!cacheTimer) cacheTimer = setTimeout(saveCache, 400); }
addEventListener('pagehide', () => { if (cacheTimer) saveCache(); });

/* ---------- status line ---------- */
function status() {
  if (!user) return;
  const n = pendingCount();
  let msg, cls = '';
  if (!navigator.onLine) { msg = n ? `Offline – modifiche in attesa (${n})` : 'Offline'; cls = 'warn'; }
  else if (authWait && authFailed) { msg = n ? `Riconnessione… (${n} in attesa)` : 'Riconnessione…'; cls = 'warn'; }
  else if (lastError && lastError.where === 'schema') {
    msg = 'Database da aggiornare' + (n ? ` (${n} in attesa)` : ''); cls = 'warn';
  }
  else if (lastError) { msg = 'Errore di sincronizzazione' + (n ? ` (${n} in attesa)` : ''); cls = 'warn'; }
  else if (n) msg = `Sincronizzazione… (${n})`;
  else if (!pulled) msg = 'Collegamento…';
  else { msg = 'Sincronizzata'; cls = 'ok'; }
  hooks.status(msg, cls, n);
}

/* ---------- incoming data ---------- */
function applyRows(rows) {
  let changed = false;
  for (const r of rows) {
    if (!r || typeof r.id !== 'string') continue;
    const u = toMs(r.updated_at), p = pending[r.id];
    if (p) {
      if (toMs(p.updated_at) > u) continue;   // our newer edit is still on its way
      delete pending[r.id];                    // server already has this or something newer
    }
    if ((stamps[r.id] || 0) > u) continue;     // older than what we show
    stamps[r.id] = u;
    hooks.applyTask(r.id, r.deleted_at ? null : fromRow(r));
    changed = true;
  }
  if (changed) { saveQueue(); saveCacheSoon(); hooks.changed(); }
  status();
}
function applyProfileRow(r) {
  if (!r) return;
  const u = toMs(r.updated_at);
  if (pendingProfile) {
    if (toMs(pendingProfile.updated_at) > u) return;
    pendingProfile = null; saveQueue();
  }
  if (profileStamp > u) return;
  profileStamp = u;
  // wh is null when the server has no working-hours columns yet: the app keeps its value.
  const wh = r.work_start == null ? null
    : { s: r.work_start, e: r.work_end, bs: r.break_start, be: r.break_end };
  hooks.applyProfile({ areas: r.areas, cap: r.cap, wh });
  saveCacheSoon(); hooks.changed(); status();
}

/* ---------- download ---------- */
function pull() {
  if (!pulling) pulling = doPull().finally(() => { pulling = null; });
  return pulling;
}
async function doPull() {
  if (!user || !navigator.onLine || authWait) return;
  const uid = user.id;
  if (!(await sessionOk()) || !user || user.id !== uid) return;
  try {
    const { data: prof, error: pe } = await sb.from('profiles').select('*').eq('user_id', uid).maybeSingle();
    if (pe) throw pe;
    if (!user || user.id !== uid) return;
    if (prof) applyProfileRow(prof);
    else if (!pendingProfile) hooks.initProfile();

    const full = !since;
    let from = full ? null : iso(toMs(since) - MARGIN), max = since, prevFrom;
    for (;;) {
      let q = sb.from('tasks').select('*').eq('user_id', uid)
        .order('synced_at', { ascending: true }).order('id', { ascending: true }).limit(PAGE);
      if (from) q = q.gte('synced_at', from);
      if (full) q = q.is('deleted_at', null);
      const { data, error } = await q;
      if (error) throw error;
      if (!user || user.id !== uid) return;
      applyRows(data);
      if (data.length) {
        const last = data[data.length - 1].synced_at;
        if (!max || toMs(last) > toMs(max)) max = last;
      }
      if (data.length < PAGE) break;
      prevFrom = from; from = data[data.length - 1].synced_at;
      if (from === prevFrom) break; // safety: never loop on a page of identical timestamps
    }
    since = max; pulled = true;
    if (lastError && lastError.where === 'pull') lastError = null;
    saveCacheSoon();
  } catch (e) {
    lastError = Object.assign(e || {}, { where: 'pull' });
    console.warn('Agenda: download non riuscito', e && e.message);
  }
  status();
}
async function refetch(ids) {
  const { data, error } = await sb.from('tasks').select('*').eq('user_id', user.id).in('id', ids);
  if (!error && data) {
    for (const r of data) stamps[r.id] = 0; // the server's version wins: show it
    applyRows(data);
  }
}

/* ---------- upload ---------- */
function flushSoon(ms = 250) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, ms); }
function retryLater() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(flush, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 60e3);
}
async function upload(batch) {
  const { data, error } = await sb.from('tasks')
    .upsert(batch, { onConflict: 'user_id,id' }).select('id');
  if (error) {
    if (!isDataError(error)) throw error;
    if (batch.length > 1) { for (const r of batch) await upload([r]); return; }
    // A single row the database refuses: drop it so it cannot block the queue forever.
    if (pending[batch[0].id] === batch[0]) delete pending[batch[0].id];
    saveQueue();
    hooks.notify('Un’attività non è stata salvata: dati non validi.');
    console.warn('Agenda: riga rifiutata', error.message);
    return;
  }
  const got = new Set((data || []).map(r => r.id)), stale = [];
  for (const r of batch) {
    if (pending[r.id] === r) delete pending[r.id];
    if (!got.has(r.id)) stale.push(r.id); // ignored by last-writer-wins: someone was newer
  }
  saveQueue();
  if (stale.length) await refetch(stale);
}
async function flush() {
  clearTimeout(flushTimer); flushTimer = null;
  if (!user) return;
  if (flushing) { again = true; return; }
  if (!navigator.onLine || authWait || !pendingCount()) { status(); settleIdle(); return; }
  flushing = true; status();
  const uid = user.id;
  try {
    if (!(await sessionOk()) || !user || user.id !== uid) return;
    if (pendingProfile) {
      const p = pendingProfile;
      const { data, error } = await sb.from('profiles').upsert(p, { onConflict: 'user_id' }).select('user_id, areas, cap, updated_at');
      if (error) throw error;
      if (!user || user.id !== uid) return;
      if (pendingProfile === p) pendingProfile = null;
      saveQueue();
      if (!data || !data.length) { // stale: fetch the newer profile
        const r = await sb.from('profiles').select('*').eq('user_id', uid).maybeSingle();
        if (r.data) { profileStamp = 0; applyProfileRow(r.data); }
      }
    }
    for (;;) {
      if (!user || user.id !== uid) return;
      const batch = Object.values(pending).slice(0, BATCH);
      if (!batch.length) break;
      await upload(batch);
      status();
    }
    if (lastError && lastError.where !== 'pull') lastError = null;
    retryDelay = 2000;
  } catch (e) {
    lastError = Object.assign(e || {}, { where: 'push' });
    console.warn('Agenda: invio non riuscito', e && e.message);
    if (isSchemaError(e)) {
      lastError.where = 'schema';
      if (!schemaWarned) {
        schemaWarned = true;
        hooks.notify('Database da aggiornare: esegui la migrazione 002 in Supabase. Le modifiche restano su questo dispositivo.');
      }
    }
    // Without a valid session supabase-js sends the anon key: the database answers 42501.
    if (e && (e.code === '42501' || e.code === 'PGRST301' || e.code === 'PGRST303')) {
      if (!(await sessionOk())) return;
    }
    retryLater();
  } finally {
    flushing = false; status();
    if (again) { again = false; flush(); } else settleIdle();
  }
}
function settleIdle() {
  if (flushing || (navigator.onLine && !authWait && pendingCount() && !lastError)) return;
  const w = idleWaiters; idleWaiters = [];
  w.forEach(f => f({ left: pendingCount(), error: lastError }));
}
const whenIdle = () => new Promise(res => { idleWaiters.push(res); settleIdle(); });

/* ---------- realtime ---------- */
function subscribe() {
  if (channel || !user || authWait) return;
  const uid = user.id;
  channel = sb.channel('agenda-' + uid)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: 'user_id=eq.' + uid },
      p => { if (p.new && p.new.id && user && user.id === uid) applyRows([p.new]); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: 'user_id=eq.' + uid },
      p => { if (p.new && p.new.user_id && user && user.id === uid) applyProfileRow(p.new); })
    .subscribe(st => { if (st === 'SUBSCRIBED') pull(); });
}
function unsubscribe() { if (channel) { sb.removeChannel(channel); channel = null; } }

/* ---------- lifecycle ---------- */
function begin(u) {
  user = { id: u.id, email: u.email || '' };
  writeJSON('agenda:last-user', user);
  const c = readJSON(key('cache')), q = readJSON(key('queue'));
  pending = (q && q.pending) || {}; pendingProfile = (q && q.pendingProfile) || null;
  stamps = (c && c.stamps) || {}; profileStamp = (c && c.profileStamp) || 0; since = (c && c.since) || null;
  lastError = null; pulled = false; retryDelay = 2000;
  hooks.load(c ? { areas: c.areas, cap: c.cap, wh: c.wh, tasks: c.tasks } : null);
  status();
  if (navigator.onLine && !authWait) { subscribe(); pull().then(flush); }
  return user;
}
function end() {
  unsubscribe();
  [retryTimer, flushTimer, cacheTimer].forEach(clearTimeout);
  retryTimer = flushTimer = cacheTimer = null;
  user = null; pending = {}; pendingProfile = null; stamps = {}; profileStamp = 0; since = null;
  lastError = null; pulled = false; schemaWarned = false;
  authWait = authFailed = false; clearTimeout(authTimer); authTimer = null; authDelay = 5000;
}

// True when supabase-js has a valid session (renewing it if expired). Otherwise: if a session is
// still saved the failure was temporary (network) → wait and retry; if not, it was revoked → code.
async function sessionOk() {
  let s = null;
  try { ({ data: { session: s } } = await sb.auth.getSession()); } catch (e) { s = null; }
  if (s && s.user) return true;
  if (!user) return false;
  if (storedRefresh(user.id)) { if (!authWait) { authWait = authFailed = true; status(); resume(); } }
  else hooks.needLogin();
  return false;
}

// Renews the saved session in the background with getSession() (one renewal only if expired).
// Note: auth-js caches a failed renewal of the same token for 60 s; an explicit trigger
// (back online, app in front, «Sincronizza ora») clears that cache to retry at once.
async function resume(now) {
  clearTimeout(authTimer); authTimer = null;
  if (!user || !authWait || !navigator.onLine || resuming) return; // 'online' / visibilitychange call us again
  if (now && 'lastRefreshFailure' in sb.auth) sb.auth.lastRefreshFailure = null;
  const uid = user.id;
  resuming = true;
  let s = null;
  try { ({ data: { session: s } } = await sb.auth.getSession()); } catch (e) { s = null; }
  finally { resuming = false; }
  if (!user || user.id !== uid || !authWait) return;
  if (s && s.user) {
    if (s.user.id !== uid) { end(); hooks.needLogin(); return; }
    authWait = authFailed = false; authDelay = 5000; lastError = null; status();
    subscribe(); pull().then(flush);
    return;
  }
  if (!storedRefresh(uid)) { authWait = authFailed = false; status(); hooks.needLogin(); return; }
  authFailed = true; status();
  authTimer = setTimeout(resume, authDelay);
  authDelay = Math.min(authDelay * 2, 60e3);
}

addEventListener('online', () => { if (!user) return; if (authWait) { authDelay = 5000; resume(true); return; } retryDelay = 2000; lastError = null; subscribe(); flush(); pull(); });
addEventListener('offline', status);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (cacheTimer) saveCache(); return; }
  if (user && navigator.onLine) { if (authWait) { resume(true); return; } subscribe(); pull(); flush(); }
});

/* ---------- public API ---------- */

// Returns the signed-in user, or null when the login screen is needed.
export async function init(cfg, h) {
  hooks = h;
  base = String(cfg.SUPABASE_URL).replace(/\/+$/, '');
  sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'agenda-auth' },
  });
  sb.auth.onAuthStateChange(ev => {
    if (ev === 'SIGNED_OUT' && user) { end(); hooks.needLogin(); }
    else if ((ev === 'TOKEN_REFRESHED' || ev === 'SIGNED_IN') && user) {
      if (authWait) setTimeout(resume, 0);
      else if (lastError || !pulled) setTimeout(() => { if (!user || authWait) return; lastError = null; subscribe(); pull().then(flush); }, 0);
    }
  });
  // Session saved on this device: open the local copy at once (getSession may take ~25 s
  // offline while supabase-js retries) and connect in the background. Never ask for a code here.
  const last = readJSON('agenda:last-user');
  if (last && last.id && storedRefresh(last.id)) { authWait = true; begin(last); resume(); return user; }
  let session = null;
  try { ({ data: { session } } = await sb.auth.getSession()); } catch (e) { session = null; }
  if (session && session.user) return begin(session.user);
  return null;
}

export async function sendCode(email) {
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) throw error;
}

export async function verifyCode(email, token) {
  const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  if (!data || !data.user) throw new Error('Accesso non riuscito');
  if (user && user.id !== data.user.id) end();
  authWait = authFailed = false; clearTimeout(authTimer); authTimer = null;
  return user && user.id === data.user.id ? (subscribe(), pull().then(flush), user) : begin(data.user);
}

// Signs out this device only; other devices stay signed in. Local copy is removed.
export async function signOut() {
  const id = user && user.id;
  end();
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* offline: local session is cleared anyway */ }
  if (id) { localStorage.removeItem(`agenda:${id}:cache`); localStorage.removeItem(`agenda:${id}:queue`); }
  localStorage.removeItem('agenda:last-user');
}

export function saveTask(id, obj, prev) {
  if (!user) return;
  const now = Math.max(Date.now(), (stamps[id] || 0) + 1);
  stamps[id] = now;
  pending[id] = toRow(id, obj || prev, now, !obj);
  saveQueue(); saveCacheSoon(); status(); flushSoon();
}

export function saveProfile(areas, cap, wh) {
  if (!user) return;
  const now = Math.max(Date.now(), profileStamp + 1);
  profileStamp = now;
  // An older app.js calls saveProfile(areas, cap): keep the stored working hours.
  const w = wh && typeof wh === 'object'
    ? { work_start: wh.s, work_end: wh.e, break_start: wh.bs, break_end: wh.be } : {};
  pendingProfile = { user_id: user.id, areas, cap, ...w, updated_at: iso(now) };
  saveQueue(); saveCacheSoon(); status(); flushSoon();
}

// Queues many tasks at once (backup import) and resolves when the upload settles.
export async function importTasks(entries) {
  if (!user) return { left: entries.length, error: new Error('not signed in') };
  for (const [id, obj] of entries) {
    const now = Math.max(Date.now(), (stamps[id] || 0) + 1);
    stamps[id] = now;
    pending[id] = toRow(id, obj, now, false);
  }
  saveQueue(); saveCache(); status();
  const done = whenIdle();
  flush();
  return done;
}

export function syncNow() { if (!user) return; if (authWait) { authDelay = 5000; resume(true); return; } lastError = null; retryDelay = 2000; subscribe(); flush(); pull(); }
export const currentUser = () => user;
export const queued = () => pendingCount();

/* ---------- calendar feed (Preferenze → Calendario) ---------- */
// Online only, never queued: explicit actions that fail without the network.
// The token lives only in memory in app.js (never in localStorage, cache or backup).
const feedKind = e => !navigator.onLine || /fetch|network|load failed/i.test(String(e && e.message)) ? 'offline'
  : e && /^(PGRST202|PGRST205|42P01|42883)$/.test(String(e.code)) ? 'schema' : 'other';
const feedFail = e => { throw Object.assign(new Error(String((e && e.message) || 'feed')), { kind: feedKind(e) }); };
export async function feedGet() {          // {tok, todos} | null
  if (!user) feedFail({});
  const { data, error } = await sb.from('calendar_feeds').select('token, todos').eq('user_id', user.id).maybeSingle();
  if (error) feedFail(error);
  return data ? { tok: data.token, todos: !!data.todos } : null;
}
export async function feedRotate() {       // creates or changes the link: returns the new token
  const { data, error } = await sb.rpc('agenda_feed_rotate');
  if (error || typeof data !== 'string') feedFail(error || {});
  return data;
}
export async function feedTodos(on) {
  if (!user) feedFail({});
  const { data, error } = await sb.from('calendar_feeds').update({ todos: !!on }).eq('user_id', user.id).select('user_id');
  if (error) feedFail(error);
  // No row: the feed was turned off on another device (an update of 0 rows is not an error).
  if (!data || !data.length) throw Object.assign(new Error('feed gone'), { kind: 'gone' });
}
export async function feedOff() {
  const { error } = await sb.from('calendar_feeds').delete().eq('user_id', user.id);
  if (error) feedFail(error);
}
export const feedUrl = tok => /^[0-9a-f]{64}$/.test(tok || '') ? `${base}/functions/v1/agenda-ical/${tok}.ics` : '';
