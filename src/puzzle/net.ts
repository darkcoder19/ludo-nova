// Puzzles: playing at the same time. The host's browser keeps the true table; everyone moves pieces on their
// own screen straight away and tells the host, who passes the moves on about 12 times a second and settles
// every drop (joins, board) for all. The pictures never travel here: each phone opens them with the code.
import { openGuest, openHost, type GuestLink, type Status } from '../shared/link';
import { COLORS, LEVELS, members, moveGroup, newPuzzle, retray, settle, trayWidth, type Lay, type Level, type Puzzle, type State } from './geom';

export const PREFIX = 'puzzles-v1-';
const TICK = 80;

type In =
  | { t: 'hello'; id: string; name: string; a?: number } | { t: 'scr'; a: number }
  | { t: 'grab'; g: number } | { t: 'drop'; g: number } | { t: 'rot'; i: number }
  | { t: 'in'; g?: number; x?: number; y?: number; cx?: number; cy?: number }
  | { t: 'new'; pic: string; level: Level; aspect: number }
  | { t: 'suggest'; pic: string; level: Level } | { t: 'nosuggest' };
type Out = { t: 'tick'; full?: State; mv?: [number, number, number, string][]; cur?: [string, number, number][] };

export interface Events {
  /** the whole table changed (a drop, a join, a new puzzle) */
  onFull(): void;
  /** someone else moved group g by (dx, dy): for smoothing */
  onMoved(g: number, dx: number, dy: number): void;
  onCursor(id: string, x: number, y: number): void;
  onStatus(st: Status, msg?: string): void;
  onCode(code: string): void;
}
export interface Net {
  me: string; host: boolean; code: string;
  st: State;
  grab(g: number): void; move(g: number, x: number, y: number): void; drop(g: number): void; rot(i: number): void;
  cursor(x: number, y: number): void;
  /** the host: start a new puzzle for everyone */
  fresh(pic: string, level: Level, aspect: number): void;
  /** the others: ask the host for this one */
  suggest(pic: string, level: Level): void;
  /** the host: say no to the suggestion */
  dismiss(): void;
  leave(): void;
}

const SAVE = 'puzzle-host';
export const savedHost = (): { code: string; st: State } | null => { try { return JSON.parse(localStorage.getItem(SAVE) || 'null'); } catch { return null; } };

export function host(me: { id: string; name: string }, ev: Events, first: Puzzle | null, resume?: { code: string; st: State }): Net {
  const st: State = resume?.st ?? { puzzle: first, players: [], now: Date.now() };
  st.players = st.players.filter((p) => p.id === me.id);
  if (!st.players.length) st.players.push({ id: me.id, name: me.name, color: COLORS[0], on: true });
  if (st.puzzle) st.puzzle.held = {};
  const links = new Map<GuestLink, string>();
  // everyone's screen shape: the table takes the narrowest, so the board fills the height on every laptop
  const screens = new Map<string, number>();
  const narrowest = () => Math.min(screenShape(), ...st.players.filter((p) => p.on && p.id !== me.id).map((p) => screens.get(p.id) ?? 9));
  const refit = () => {
    const pz = st.puzzle; if (!pz || pz.lay !== 'center' || pz.done) return;
    const tw = trayWidth(pz.cols, pz.rows, narrowest());
    if (pz.tw && Math.abs(tw - pz.tw) <= pz.tw * 0.05) return;
    retray(pz, tw); full = true; ev.onFull();
  };
  let rs = 0;
  const onResize = () => { clearTimeout(rs); rs = window.setTimeout(refit, 400); };
  addEventListener('resize', onResize);
  const pendMv = new Map<number, [number, number, string]>(), pendCur = new Map<string, [number, number]>();
  let full = true, lastSave = 0;

  const handle = (id: string, m: In) => {
    const pz = st.puzzle;
    if (m.t === 'suggest') {
      if (id === me.id || !LEVELS.some((l) => l.k === m.level)) return;
      st.suggest = { by: id, pic: String(m.pic ?? '').slice(0, 80), level: m.level }; full = true; ev.onFull(); return;
    }
    if (m.t === 'nosuggest') { if (id === me.id) { st.suggest = null; full = true; ev.onFull(); } return; }
    if (m.t === 'scr') { if (id !== me.id && m.a > 0.3 && m.a < 8) { screens.set(id, m.a); refit(); } return; }
    if (m.t === 'new' && id !== me.id) return; // only the host picks the next puzzle
    if (m.t === 'new') { st.suggest = null; st.puzzle = newPuzzle(String(m.pic).slice(0, 80), m.level, Number(m.aspect) || 1, layFor()[0], narrowest()); pendMv.clear(); full = true; ev.onFull(); return; }
    if (m.t === 'in') {
      if (typeof m.cx === 'number' && typeof m.cy === 'number') { pendCur.set(id, [Math.round(m.cx), Math.round(m.cy)]); if (id !== me.id) ev.onCursor(id, m.cx, m.cy); }
      if (pz && typeof m.g === 'number' && pz.held[m.g] === id && typeof m.x === 'number' && typeof m.y === 'number') {
        const [dx, dy] = moveGroup(pz, m.g, m.x, m.y);
        pendMv.set(m.g, [Math.round(m.x), Math.round(m.y), id]);
        if (id !== me.id && (dx || dy)) ev.onMoved(m.g, dx, dy);
      }
      return;
    }
    if (!pz || pz.done) return;
    if (m.t === 'grab') {
      const mem = members(pz, m.g);
      if (mem.length && !pz.pieces[mem[0]].l && (!pz.held[m.g] || pz.held[m.g] === id)) pz.held[m.g] = id;
      full = true;
    } else if (m.t === 'drop') {
      if (pz.held[m.g] !== id) return;
      delete pz.held[m.g]; settle(pz, m.g, id); full = true; ev.onFull();
    } else if (m.t === 'rot') {
      const p = pz.pieces[m.i]; if (!p || p.l || members(pz, p.g).length !== 1) return;
      if (pz.held[p.g] && pz.held[p.g] !== id) return;
      p.r = (p.r + 1) % 4; delete pz.held[p.g]; settle(pz, p.g, id); full = true; ev.onFull();
    }
  };

  const tick = setInterval(() => {
    const out: Out = { t: 'tick' };
    if (full) { st.now = Date.now(); out.full = st; full = false; pendMv.clear(); }
    else if (pendMv.size) out.mv = [...pendMv].map(([g, [x, y, by]]) => [g, x, y, by]);
    if (pendCur.size) out.cur = [...pendCur].map(([id, [x, y]]) => [id, x, y]);
    pendMv.clear(); pendCur.clear();
    if (out.full || out.mv || out.cur) link.broadcast(out, links.keys());
    if (out.full && Date.now() - lastSave > 1500) { lastSave = Date.now(); try { localStorage.setItem(SAVE, JSON.stringify({ code: net.code, st })); } catch { /* full */ } }
  }, TICK);

  const link = openHost(PREFIX, {
    onCode: (c) => { net.code = c; ev.onCode(c); },
    onStatus: ev.onStatus,
    onData: (l, raw) => {
      const m = raw as In; if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        const id = String(m.id).slice(0, 40), name = String(m.name ?? '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
        if (id === me.id) return;
        links.set(l, id);
        const p = st.players.find((x) => x.id === id);
        if (p) { p.on = true; p.name = name; }
        else st.players.push({ id, name, color: COLORS[st.players.length % COLORS.length], on: true });
        if (typeof m.a === 'number' && m.a > 0.3 && m.a < 8) screens.set(id, m.a);
        full = true; ev.onFull(); refit();
        return;
      }
      const id = links.get(l); if (id) handle(id, m);
    },
    onClose: (l) => {
      const id = links.get(l); links.delete(l);
      if (!id || [...links.values()].includes(id)) return;
      const p = st.players.find((x) => x.id === id); if (p) p.on = false;
      if (st.puzzle) for (const g of Object.keys(st.puzzle.held)) if (st.puzzle.held[g] === id) delete st.puzzle.held[g];
      full = true; ev.onFull();
    },
  }, resume?.code);

  const net: Net = {
    me: me.id, host: true, code: resume?.code ?? '', st,
    grab: (g) => handle(me.id, { t: 'grab', g }),
    move: (g, x, y) => handle(me.id, { t: 'in', g, x, y }),
    drop: (g) => handle(me.id, { t: 'drop', g }),
    rot: (i) => handle(me.id, { t: 'rot', i }),
    cursor: (x, y) => handle(me.id, { t: 'in', cx: x, cy: y }),
    fresh: (pic, level, aspect) => handle(me.id, { t: 'new', pic, level, aspect }),
    suggest: () => {},
    dismiss: () => handle(me.id, { t: 'nosuggest' }),
    leave: () => { clearInterval(tick); removeEventListener('resize', onResize); link.close(); try { localStorage.removeItem(SAVE); } catch { /* */ } },
  };
  return net;
}

export function guest(code: string, me: { id: string; name: string }, ev: Events): Net {
  const st: State = { puzzle: null, players: [], now: Date.now() };
  let drag: { g: number; x: number; y: number } | null = null, cur: [number, number] | null = null, dirty = false;
  const link = openGuest(PREFIX, code, me.id, { t: 'hello', id: me.id, name: me.name, a: screenShape() } satisfies In, {
    onStatus: ev.onStatus,
    onFail: (msg) => ev.onStatus('closed', msg),
    onData: (raw) => {
      const m = raw as Out; if (!m || m.t !== 'tick') return;
      ev.onStatus('online');
      if (m.full) {
        st.puzzle = m.full.puzzle; st.players = m.full.players; st.now = m.full.now; st.suggest = m.full.suggest ?? null;
        clockSkew = Date.now() - m.full.now;
        if (drag && st.puzzle) { const h = st.puzzle.held[drag.g]; if (h && h !== me.id) drag = null; else moveGroup(st.puzzle, drag.g, drag.x, drag.y); }
        ev.onFull();
      }
      if (m.mv && st.puzzle) for (const [g, x, y, by] of m.mv) {
        if (by === me.id) continue;
        const [dx, dy] = moveGroup(st.puzzle, g, x, y);
        if (dx || dy) ev.onMoved(g, dx, dy);
      }
      if (m.cur) for (const [id, x, y] of m.cur) if (id !== me.id) ev.onCursor(id, x, y);
    },
  });
  const send = (m: In) => link.send(m);
  let rs = 0;
  const onResize = () => { clearTimeout(rs); rs = window.setTimeout(() => send({ t: 'scr', a: screenShape() }), 400); };
  addEventListener('resize', onResize);
  const tick = setInterval(() => {
    if (!dirty) return; dirty = false;
    send({ t: 'in', ...(drag ? { g: drag.g, x: Math.round(drag.x), y: Math.round(drag.y) } : {}), ...(cur ? { cx: cur[0], cy: cur[1] } : {}) });
  }, TICK);
  return {
    me: me.id, host: false, code: code.toUpperCase(), st,
    grab: (g) => { drag = null; if (st.puzzle) st.puzzle.held[g] = me.id; send({ t: 'grab', g }); },
    move: (g, x, y) => { drag = { g, x, y }; dirty = true; },
    drop: (g) => {
      if (drag) send({ t: 'in', g: drag.g, x: Math.round(drag.x), y: Math.round(drag.y) });
      drag = null; send({ t: 'drop', g });
    },
    rot: (i) => { drag = null; send({ t: 'rot', i }); },
    cursor: (x, y) => { cur = [Math.round(x), Math.round(y)]; dirty = true; },
    fresh: () => {},
    suggest: (pic, level) => send({ t: 'suggest', pic, level }),
    dismiss: () => {},
    leave: () => { clearInterval(tick); removeEventListener('resize', onResize); link.close(); },
  };
}

/** the host's screen picks the layout: board in the middle with trays each side on a laptop, pieces under it on a phone */
export const layFor = (): [Lay, number] => [innerWidth > innerHeight ? 'center' : 'tall', screenShape()];
/** width / height of the space the table gets (under the top bar) */
export const screenShape = () => Math.round((innerWidth / Math.max(1, innerHeight - 62)) * 100) / 100;

/** this phone's clock minus the host's (guests only; 0 on the host) */
export let clockSkew = 0;
