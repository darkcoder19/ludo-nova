// Puzzles: the jigsaw itself. Pieces live in "world" units (one piece = S), the board's top-left is (0, 0)
// and the loose pieces lie around it. Everything here is plain data, so the host can run it and send it.

export type Level = 'easy' | 'medium' | 'hard' | 'extreme';
export const LEVELS: { k: Level; name: string; n: number; note: string }[] = [
  { k: 'easy', name: 'Easy', n: 4, note: 'about 16 pieces' },
  { k: 'medium', name: 'Medium', n: 6, note: 'about 40 pieces' },
  { k: 'hard', name: 'Hard', n: 8, note: 'about 70 pieces' },
  { k: 'extreme', name: 'Extreme', n: 10, note: '100+ pieces, some turned around' },
];

export const S = 100;   // one piece
export const T = 32;    // how far a tab reaches out of its square
export const SNAP = 22; // how close counts as "fits"

/** x, y = where the piece's square sits; r = quarter turns; g = its group (pieces joined together); l = on the board for good */
export interface Piece { x: number; y: number; r: number; g: number; l: 0 | 1 }
export type Lay = 'center' | 'wide' | 'tall';
export interface Puzzle {
  /** where the loose pieces sit: 'center' = the board in the middle with half the pieces in a tray each side (a laptop),
   *  'tall' = under it (a phone), 'wide' = all on the right (older puzzles).
   *  Both keep the board big; puzzles made before this have no lay and use the old roomy table. */
  lay?: Lay;
  /** 'center'/'wide': how wide each tray beside the board is, sized so the table matches the host's screen */
  tw?: number;
  id: string; pic: string; level: Level; cols: number; rows: number; seed: number;
  pieces: Piece[];
  /** group → player holding it right now */
  held: Record<string, string>;
  start: number; done: number;
  /** pieces each player put on the board */
  by: Record<string, number>;
}
export interface Player { id: string; name: string; color: string; on: boolean }
/** an idea for the next puzzle from someone who isn't the host (pic '' = random); only the host starts it */
export interface Suggestion { by: string; pic: string; level: Level }
export interface State { puzzle: Puzzle | null; players: Player[]; now: number; suggest?: Suggestion | null }

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function grid(level: Level, aspect: number) {
  const n = LEVELS.find((l) => l.k === level)!.n;
  return aspect >= 1 ? { rows: n, cols: Math.max(n, Math.round(n * aspect)) } : { cols: n, rows: Math.max(n, Math.round(n / aspect)) };
}

/** how big the pile of loose pieces is, next to the board (1 = the board's size) */
const TRAY = 1.1, GAP = 0.6 * S;

/** the two trays of a 'center' table, to draw them like the sides of an open box */
export function trays(pz: Puzzle) {
  if (pz.lay !== 'center') return [];
  const W = pz.cols * S, H = pz.rows * S, t = pz.tw ?? 0.6 * W;
  return [{ x: -GAP - t - T, y: -T, w: t + 2 * T, h: H + 2 * T }, { x: W + GAP - T, y: -T, w: t + 2 * T, h: H + 2 * T }];
}

/** the table: the board plus room around it for the loose pieces */
export function table(cols: number, rows: number, lay?: Puzzle['lay'], tw?: number) {
  const W = cols * S, H = rows * S;
  if (lay === 'center') { const t = tw ?? 0.6 * W; return { x0: -GAP - t - T, y0: -T, x1: W + GAP + t + T, y1: H + T }; }
  if (lay === 'wide') return { x0: -T, y0: -T, x1: W + 0.4 * S + (tw ?? TRAY * W) + T, y1: H + T };
  if (lay === 'tall') return { x0: -T * 2, y0: -T * 2, x1: W + T * 2, y1: H + 0.4 * S + TRAY * H + T };
  return { x0: -0.28 * W - T, y0: -T * 2, x1: 1.28 * W + T, y1: 2.42 * H + T };
}

/** tabs of every piece: [top, right, bottom, left], 1 = sticks out, -1 = a hole, 0 = a flat border */
export function shapes(cols: number, rows: number, seed: number): [number, number, number, number][] {
  const R = rng(seed ^ 0x5eed);
  const h = Array.from({ length: rows - 1 }, () => Array.from({ length: cols }, () => (R() < 0.5 ? 1 : -1)));
  const v = Array.from({ length: rows }, () => Array.from({ length: cols - 1 }, () => (R() < 0.5 ? 1 : -1)));
  const out: [number, number, number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    out.push([r ? -h[r - 1][c] : 0, c < cols - 1 ? v[r][c] : 0, r < rows - 1 ? h[r][c] : 0, c ? -v[r][c - 1] : 0]);
  return out;
}

/** the outline of one piece, its square from (0, 0) to (S, S) */
export function piecePath(e: [number, number, number, number]): Path2D {
  const p = new Path2D();
  p.moveTo(0, 0);
  side(p, 0, 0, S, 0, e[0]); side(p, S, 0, S, S, e[1]); side(p, S, S, 0, S, e[2]); side(p, 0, S, 0, 0, e[3]);
  p.closePath();
  return p;
}
function side(p: Path2D, x0: number, y0: number, x1: number, y1: number, t: number) {
  if (!t) { p.lineTo(x1, y1); return; }
  const dx = x1 - x0, dy = y1 - y0, nx = dy * t, ny = -dx * t; // outward, clockwise round the piece
  const P = (a: number, b: number): [number, number] => [x0 + dx * a + nx * b, y0 + dy * a + ny * b];
  const C = (a: number, b: number, c: number, d: number, e: number, f: number) => p.bezierCurveTo(...P(a, b), ...P(c, d), ...P(e, f));
  p.lineTo(...P(0.36, 0));
  C(0.42, 0, 0.43, 0.08, 0.4, 0.13);
  C(0.33, 0.24, 0.42, 0.3, 0.5, 0.3);
  C(0.58, 0.3, 0.67, 0.24, 0.6, 0.13);
  C(0.57, 0.08, 0.58, 0, 0.64, 0);
  p.lineTo(x1, y1);
}

/** each tray's width on a 'center' table, so the table has the shape of the screen (scr = width / height) */
export function trayWidth(cols: number, rows: number, scr: number) {
  const W = cols * S, H = rows * S;
  return Math.round(Math.max(1.2 * S, 0.25 * W, Math.min(1.2 * W, (scr * (H + 2 * T) - W - 2 * GAP - 2 * T) / 2)));
}

/** a screen changed shape: make both trays tw wide, keeping each loose group at the same spot in its tray */
export function retray(pz: Puzzle, tw: number) {
  const W = pz.cols * S, old = pz.tw ?? tw; if (pz.lay !== 'center' || old === tw) return;
  const seen = new Set<number>();
  for (const p of pz.pieces) {
    if (p.l || seen.has(p.g) || pz.held[p.g]) continue;
    seen.add(p.g);
    const a = pz.pieces[members(pz, p.g)[0]];
    let x: number;
    if (a.x < -GAP / 2) { const f = (a.x + GAP + old) / Math.max(1, old - S); x = -GAP - tw + Math.max(0, Math.min(1, f)) * Math.max(0, tw - S); }
    else if (a.x > W + GAP / 2) { const f = (a.x - W - GAP) / Math.max(1, old - S); x = W + GAP + Math.max(0, Math.min(1, f)) * Math.max(0, tw - S); }
    else continue;
    moveGroup(pz, p.g, x, a.y);
  }
  pz.tw = tw;
}

/** scr = the host screen's width / height where the table goes */
export function newPuzzle(pic: string, level: Level, aspect: number, lay: Lay = 'tall', scr = 2): Puzzle {
  const seed = Math.floor(Math.random() * 2 ** 31);
  const { cols, rows } = grid(level, aspect);
  const R = rng(seed), W = cols * S, H = rows * S;
  // the pile fills the rest of the screen, so the board can be as tall as the screen
  const tw = lay === 'center'
    ? trayWidth(cols, rows, scr)
    : Math.round(Math.max(0.65 * W, Math.min(2.2 * W, scr * (H + 2 * T) - W - 0.4 * S - 2 * T)));
  const order = Array.from({ length: cols * rows }, (_, i) => i).sort(() => R() - 0.5);
  const pieces: Piece[] = new Array(cols * rows);
  order.forEach((i, k) => {
    let x: number, y: number;
    if (lay === 'center') { x = (k % 2 ? W + GAP : -GAP - tw) + R() * (tw - S); y = R() * (H - S); }
    else if (lay === 'wide') { x = W + 0.4 * S + R() * (tw - S); y = R() * (H - S); }
    else { x = R() * (W - S); y = H + 0.4 * S + R() * (TRAY * H - S); }
    pieces[i] = { x: Math.round(x), y: Math.round(y), r: level === 'extreme' && R() < 0.75 ? 1 + Math.floor(R() * 3) : 0, g: i, l: 0 };
  });
  return { id: Math.random().toString(36).slice(2, 9), pic, level, cols, rows, seed, pieces, held: {}, start: Date.now(), done: 0, by: {}, lay, ...(lay !== 'tall' ? { tw } : {}) };
}

export const members = (pz: Puzzle, g: number) => { const m: number[] = []; pz.pieces.forEach((p, i) => { if (p.g === g) m.push(i); }); return m; };

/** puts group g with its first piece at (x, y); returns how far it moved */
export function moveGroup(pz: Puzzle, g: number, x: number, y: number): [number, number] {
  const m = members(pz, g); if (!m.length) return [0, 0];
  const a = pz.pieces[m[0]], dx = Math.round(x) - a.x, dy = Math.round(y) - a.y;
  if (dx || dy) for (const i of m) { pz.pieces[i].x += dx; pz.pieces[i].y += dy; }
  return [dx, dy];
}

/** after a drop: join group g to any neighbour it now fits, then to the board. Returns the pieces newly on the board. */
export function settle(pz: Puzzle, g: number, by: string): number {
  const { cols, rows } = pz;
  for (let again = true; again;) {
    again = false;
    const mem = members(pz, g);
    search: for (const i of mem) {
      const p = pz.pieces[i]; if (p.r) continue;
      const r = Math.floor(i / cols), c = i % cols;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const rr = r + dr, cc = c + dc; if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const q = pz.pieces[rr * cols + cc]; if (q.g === g || q.r) continue;
        const held = pz.held[q.g]; if (held && held !== by) continue;
        const ddx = q.x - (p.x + dc * S), ddy = q.y - (p.y + dr * S);
        if (Math.hypot(ddx, ddy) > SNAP) continue;
        for (const k of mem) { const o = pz.pieces[k]; o.x += ddx; o.y += ddy; o.g = q.g; }
        delete pz.held[g]; g = q.g; again = true;
        break search;
      }
    }
  }
  const mem = members(pz, g), a = pz.pieces[mem[0]];
  let placed = 0;
  const loose = mem.filter((i) => !pz.pieces[i].l);
  if (!a.r && loose.length) {
    const ax = (mem[0] % cols) * S, ay = Math.floor(mem[0] / cols) * S;
    if (a.l || Math.hypot(a.x - ax, a.y - ay) <= SNAP) {
      const dx = ax - a.x, dy = ay - a.y;
      for (const i of mem) { const o = pz.pieces[i]; o.x += dx; o.y += dy; o.l = 1; }
      placed = loose.length;
    }
  }
  if (placed) {
    pz.by[by] = (pz.by[by] ?? 0) + placed;
    delete pz.held[g];
    if (!pz.done && pz.pieces.every((p) => p.l)) pz.done = Date.now();
  }
  return placed;
}

/** is the world point (wx, wy) on piece p (with path `path`)? */
export function hits(ctx: CanvasRenderingContext2D, path: Path2D, p: Piece, wx: number, wy: number) {
  let lx = wx - p.x, ly = wy - p.y;
  if (lx < -T || ly < -T || lx > S + T || ly > S + T) return false;
  if (p.r) {
    const th = (p.r * Math.PI) / 2, dx = lx - S / 2, dy = ly - S / 2;
    lx = dx * Math.cos(th) + dy * Math.sin(th) + S / 2; ly = -dx * Math.sin(th) + dy * Math.cos(th) + S / 2;
  }
  return ctx.isPointInPath(path, lx, ly);
}

export const COLORS = ['#ff4f8b', '#4fb6ff', '#ffc24f', '#7cf29a'];
