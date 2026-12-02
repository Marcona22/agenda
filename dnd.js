// dnd.js — drag and drop with Pointer Events (no HTML5 DnD: unreliable on iPhone).
// Touch/pen: long press without moving; moving first = the user is scrolling, give up.
// Mouse: starts after a few pixels with the button down. It knows nothing about tasks:
// app.js says what can be dragged (accept), what a target means (judge) and what a drop
// writes (drop). Importing it touches nothing: listeners are added by initDnd().
export const LONG = 380;          // ms of still press before a touch drag starts
export const SLOP_TOUCH = 8;      // px moved during the press = scroll intent
export const SLOP_MOUSE = 5;      // px moved with the mouse button down = drag
export const EDGE = 56, VMAX = 18; // auto-scroll band (px) and top speed (px per frame)
const NO = 'select,input,textarea,a[href],.chk,.nx,.pm,[data-nodrag]';

// Pure: what a press has become. 'wait' | 'drag' | 'scroll'.
export function classify(touch, dist, elapsed) {
  if (touch) return dist > SLOP_TOUCH ? 'scroll' : elapsed >= LONG ? 'drag' : 'wait';
  return dist > SLOP_MOUSE ? 'drag' : 'wait';
}
// Pure: auto-scroll step (px, negative = up) for a finger at y, between the band edges
// top (bottom of a sticky header, or 0) and bottom (top of the dock / tab bar, or innerHeight).
// Above `top` the finger is on the sticky month grid: never scroll there.
export function edgeSpeed(y, top, bottom, edge = EDGE, vmax = VMAX) {
  if (y < top) return 0;
  if (y > bottom) return 0;                // on the dock / tab bar: the finger is choosing, never scroll
  if (y < top + edge) return -Math.ceil((top + edge - y) / edge * vmax);
  if (y > bottom - edge) return Math.min(vmax, Math.ceil((y - (bottom - edge)) / edge * vmax));
  return 0;
}

let O = null, P = null, raf = 0, quietUntil = 0, lastW = 0;
export const dragging = () => !!(P && P.on);
export function cancelDrag() { end(false); }

// opts = { accept(src)->info|null, judge(info, target|null, P)->{ok, same, text},
//          drop(info, target, P), start(info), end(info), insets(P)->{top, bottom} }
export function initDnd(opts) {
  O = opts; lastW = innerWidth;
  document.addEventListener('pointerdown', down);
  addEventListener('pointermove', move, { passive: true });
  addEventListener('pointerup', e => { if (P && e.pointerId === P.pid) end(true); });
  addEventListener('pointercancel', e => { if (P && e.pointerId === P.pid) end(false); });
  // WebKit decides at touchstart, from the listeners already registered, whether a touch may
  // block scrolling: this one exists from the start and is non-passive. Idle until a drag is on.
  addEventListener('touchmove', e => { if (P && P.on) e.preventDefault(); }, { passive: false });
  addEventListener('scroll', () => { if (P && !P.on) end(false); else if (P) frame(); }, { passive: true });
  addEventListener('keydown', e => { if (P && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } }, true);
  // Only a width change (Duo folded/unfolded, rotation): Safari's toolbar resizes the height while scrolling.
  addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; if (P) end(false); } });
  addEventListener('blur', () => P && end(false));
  addEventListener('hashchange', () => P && end(false));
  document.addEventListener('visibilitychange', () => { if (document.hidden && P) end(false); });
  document.addEventListener('contextmenu', e => { if (P) e.preventDefault(); });
  document.addEventListener('selectstart', e => { if (P) e.preventDefault(); });
  // The click that follows a drag (mouse, or a long press released in place) must not open the editor.
  document.addEventListener('click', e => { if (Date.now() < quietUntil) { e.preventDefault(); e.stopPropagation(); } }, true);
}

function down(e) {
  if (P || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const src = e.target.closest && e.target.closest('[data-drag]');
  if (!src || e.target.closest(NO)) return;
  const info = O.accept(src);
  if (!info) return;
  P = { pid: e.pointerId, touch: e.pointerType !== 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
    t0: Date.now(), src, info, on: false, tgt: null, res: null, ghost: null, label: null };
  // Also on the source: still delivered if the node ever leaves the document mid-gesture.
  P.block = ev => { if (P && P.on) ev.preventDefault(); };
  src.addEventListener('touchmove', P.block, { passive: false });
  if (P.touch) { P.timer = setTimeout(start, LONG); src.classList.add('dnd-press'); }
}
function move(e) {
  if (!P || e.pointerId !== P.pid) return;
  P.x = e.clientX; P.y = e.clientY;
  if (!P.on) {
    const c = classify(P.touch, Math.hypot(P.x - P.x0, P.y - P.y0), Date.now() - P.t0);
    if (c === 'scroll') end(false); else if (c === 'drag' && !P.touch) start();
    return;
  }
  frame();
}
function start() {
  if (!P || P.on) return;
  // A render during the long press replaced the source: on iOS the rest of the gesture would go to
  // the detached node and never reach window (no pointerup): give up instead of hanging.
  if (!P.src.isConnected) { end(false); return; }
  clearTimeout(P.timer); P.on = true;
  P.src.classList.remove('dnd-press'); P.src.classList.add('dnd-src');
  document.body.classList.add('dragging');
  try { getSelection().removeAllRanges(); } catch (e) { /* ignore */ }
  // Appended to body, never inside #v: container-type on #v would make it the box of position:fixed.
  const g = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small');
  g.className = 'dghost'; g.setAttribute('aria-hidden', 'true');
  b.textContent = P.info.title; g.append(b, s); document.body.append(g);   // text only, never markup
  P.ghost = g; P.label = s;
  if (!P.touch) { try { P.src.setPointerCapture(P.pid); } catch (e) { /* ignore */ } }
  if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) { /* ignore */ } }
  O.start && O.start(P.info);
  frame();
}
function frame() { if (!raf) raf = requestAnimationFrame(tick); }
function tick() {
  raf = 0;
  if (!P || !P.on) return;
  const el = document.elementFromPoint(P.x, P.y), tgt = el && el.closest('[data-drop]');
  if (tgt !== P.tgt) { if (P.tgt) P.tgt.classList.remove('drop-ok', 'drop-no'); P.tgt = tgt; }
  const res = O.judge(P.info, tgt, P) || { ok: false, text: '' };
  if (tgt) { tgt.classList.toggle('drop-ok', !!res.ok); tgt.classList.toggle('drop-no', !res.ok && !res.same); }
  P.res = res; P.label.textContent = res.text || ''; P.ghost.classList.toggle('no', !res.ok);
  // Width read after the label is set; on the narrow screen the ghost moves to the left of the
  // finger when it does not fit on the right, and always stays 8px inside the window.
  const gw = P.ghost.offsetWidth, gx = P.x + 12 + gw > innerWidth - 8 ? Math.max(8, P.x - gw - 12) : P.x + 12;
  P.ghost.style.transform = `translate3d(${Math.round(gx)}px,${Math.round(P.y - (P.touch ? 64 : 14))}px,0)`;
  const ins = (O.insets && O.insets(P)) || { top: 0, bottom: innerHeight }, dy = edgeSpeed(P.y, ins.top, ins.bottom);
  if (dy) { scrollBy(0, dy); frame(); }
}
function end(commit) {
  const p = P; P = null;
  if (!p) return;
  clearTimeout(p.timer); if (raf) { cancelAnimationFrame(raf); raf = 0; }
  p.src.removeEventListener('touchmove', p.block);
  p.src.classList.remove('dnd-press', 'dnd-src');
  if (p.tgt) p.tgt.classList.remove('drop-ok', 'drop-no');
  if (!p.on) return;                       // a plain tap or a scroll: the click goes through
  document.body.classList.remove('dragging');
  p.ghost.remove();
  quietUntil = Date.now() + 400;
  O.end && O.end(p.info);                  // idle again before the app writes and renders
  if (commit && p.tgt && p.res && p.res.ok) O.drop(p.info, p.tgt, p);
}
