// Puzzles: draws the table on a canvas and turns touches into moves. Drag a piece (joined pieces move together),
// tap a loose piece to turn it (Extreme), drag empty table to look around, pinch or scroll to zoom.
import { sfx } from '../game/sound';
import { hits, members, moveGroup, piecePath, S, shapes, T, table, type Puzzle } from './geom';
import type { Net } from './net';

type Pt = { x: number; y: number };

export class View {
  private ctx: CanvasRenderingContext2D;
  private hit = document.createElement('canvas').getContext('2d')!;
  private pid = '';
  private paths: Path2D[] = [];
  private loose: HTMLCanvasElement[] = [];
  private flat: HTMLCanvasElement[] = [];
  private crop = { sx: 0, sy: 0, sw: 1, sh: 1 };
  private img: HTMLImageElement | null = null;
  private s = 1; private ox = 0; private oy = 0; private w = 1; private h = 1; private dpr = 1;
  private off = new Map<number, Pt>();
  private cursors = new Map<string, Pt & { tx: number; ty: number; seen: number }>();
  private z = new Map<number, number>(); private zc = 1;
  private drag: { g: number; i: number; dx: number; dy: number; sx: number; sy: number; moved: boolean; pid: number } | null = null;
  private ptrs = new Map<number, Pt>();
  private pan: { pid: number; x: number; y: number } | null = null;
  private pinch: { d: number; s: number; wx: number; wy: number } | null = null;
  private dirty = true; private raf = 0; private dead = false;
  private lastPlaced = -1; private lastGroups = -1;
  ghost = false;
  /** called when the player taps a spot with nothing on it (to close pop-ups) */
  onChange: () => void = () => {};

  constructor(private cv: HTMLCanvasElement, private net: Net, private pic: (id: string) => HTMLImageElement | undefined) {
    this.ctx = cv.getContext('2d')!;
    cv.style.touchAction = 'none';
    cv.addEventListener('pointerdown', this.down);
    cv.addEventListener('pointermove', this.move);
    cv.addEventListener('pointerup', this.up);
    cv.addEventListener('pointercancel', this.up);
    cv.addEventListener('wheel', this.wheel, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('resize', this.resize);
    this.resize();
    this.full();
    const loop = () => { if (this.dead) return; this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() { this.dead = true; cancelAnimationFrame(this.raf); removeEventListener('resize', this.resize); }

  private get pz(): Puzzle | null { return this.net.st.puzzle; }

  /** the table changed as a whole */
  full() {
    const pz = this.pz;
    if (pz && pz.id !== this.pid) this.build(pz);
    if (pz) {
      const placed = pz.pieces.filter((p) => p.l).length, groups = new Set(pz.pieces.map((p) => p.g)).size;
      if (this.lastPlaced >= 0 && (placed > this.lastPlaced || groups < this.lastGroups)) click(placed > this.lastPlaced);
      this.lastPlaced = placed; this.lastGroups = groups;
      if (this.drag && pz.held[this.drag.g] && pz.held[this.drag.g] !== this.net.me) this.drag = null;
    }
    this.dirty = true;
  }
  /** the photo arrived: cut the pieces again */
  rebuild() { this.pid = ''; this.full(); }
  moved(g: number, dx: number, dy: number) {
    const pz = this.pz; if (!pz) return;
    for (const i of members(pz, g)) { const o = this.off.get(i) ?? { x: 0, y: 0 }; o.x -= dx; o.y -= dy; this.off.set(i, o); }
    this.z.set(g, ++this.zc); this.dirty = true;
  }
  cursor(id: string, x: number, y: number) {
    const c = this.cursors.get(id);
    if (c) { c.tx = x; c.ty = y; c.seen = Date.now(); } else this.cursors.set(id, { x, y, tx: x, ty: y, seen: Date.now() });
    this.dirty = true;
  }

  private build(pz: Puzzle) {
    this.pid = pz.id; this.off.clear(); this.z.clear(); this.drag = null; this.lastPlaced = -1;
    const img = this.pic(pz.pic) ?? null; this.img = img;
    const edges = shapes(pz.cols, pz.rows, pz.seed);
    this.paths = edges.map(piecePath);
    const W = pz.cols * S, H = pz.rows * S, ba = W / H;
    if (img) {
      const iw = img.naturalWidth, ih = img.naturalHeight;
      this.crop = iw / ih > ba ? { sx: (iw - ih * ba) / 2, sy: 0, sw: ih * ba, sh: ih } : { sx: 0, sy: (ih - iw / ba) / 2, sw: iw, sh: iw / ba };
    }
    const n = pz.pieces.length, k = this.crop.sw / W;
    const q = Math.max(0.6, Math.min(2, k * Math.min(2, devicePixelRatio || 1), Math.sqrt(7_500_000 / n) / (S + 2 * T)));
    const size = Math.ceil((S + 2 * T) * q);
    const draw = (i: number, shadow: boolean) => {
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const c = cv.getContext('2d')!, path = this.paths[i];
      c.scale(q, q); c.translate(T, T);
      if (shadow) { c.save(); c.shadowColor = 'rgba(20,0,20,.55)'; c.shadowBlur = 6 * q; c.shadowOffsetY = 2.5 * q; c.fillStyle = '#000'; c.fill(path); c.restore(); }
      c.save(); c.clip(path);
      if (img) c.drawImage(img, this.crop.sx, this.crop.sy, this.crop.sw, this.crop.sh, -(i % pz.cols) * S, -Math.floor(i / pz.cols) * S, W, H);
      else { c.fillStyle = '#7a2a55'; c.fillRect(-T, -T, S + 2 * T, S + 2 * T); }
      if (shadow) { c.lineWidth = 6; c.strokeStyle = 'rgba(255,255,255,.16)'; c.stroke(path); }
      c.restore();
      c.lineWidth = shadow ? 1.6 : 0.8; c.strokeStyle = shadow ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.14)'; c.stroke(path);
      return cv;
    };
    this.loose = []; this.flat = [];
    for (let i = 0; i < n; i++) { this.loose.push(draw(i, true)); this.flat.push(draw(i, false)); }
    this.fit();
  }

  private resize = () => {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2.5, devicePixelRatio || 1); this.w = r.width || 1; this.h = r.height || 1;
    this.cv.width = Math.round(this.w * this.dpr); this.cv.height = Math.round(this.h * this.dpr);
    if (this.pz) this.fit();
    this.dirty = true;
  };

  /** the whole table on screen (under the top bar) */
  fit() {
    const pz = this.pz; if (!pz) return;
    const tb = table(pz.cols, pz.rows), top = 64, bottom = 80;
    const avail = Math.max(50, this.h - top - bottom);
    this.s = Math.min(this.w / (tb.x1 - tb.x0), avail / (tb.y1 - tb.y0));
    this.ox = this.w / 2 - ((tb.x0 + tb.x1) / 2) * this.s;
    this.oy = top + avail / 2 - ((tb.y0 + tb.y1) / 2) * this.s;
    this.dirty = true;
  }
  zoom(f: number, at?: Pt) {
    const p = at ?? { x: this.w / 2, y: this.h / 2 };
    const wx = (p.x - this.ox) / this.s, wy = (p.y - this.oy) / this.s;
    this.s = Math.max(0.05, Math.min(4, this.s * f));
    this.ox = p.x - wx * this.s; this.oy = p.y - wy * this.s; this.dirty = true;
  }

  private world(e: { clientX: number; clientY: number }) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    return { x, y, wx: (x - this.ox) / this.s, wy: (y - this.oy) / this.s };
  }
  private order(pz: Puzzle) {
    return pz.pieces.map((_, i) => i).filter((i) => !pz.pieces[i].l).sort((a, b) => (this.z.get(pz.pieces[a].g) ?? 0) - (this.z.get(pz.pieces[b].g) ?? 0) || a - b);
  }
  private pick(wx: number, wy: number) {
    const pz = this.pz; if (!pz) return -1;
    const ord = this.order(pz);
    for (let k = ord.length - 1; k >= 0; k--) if (hits(this.hit, this.paths[ord[k]], pz.pieces[ord[k]], wx, wy)) return ord[k];
    return -1;
  }

  private down = (e: PointerEvent) => {
    const p = this.world(e);
    this.ptrs.set(e.pointerId, { x: p.x, y: p.y });
    this.cv.setPointerCapture(e.pointerId);
    this.onChange();
    if (this.ptrs.size === 2 && !this.drag) {
      const [a, b] = [...this.ptrs.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      this.pan = null; this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: this.s, wx: (mx - this.ox) / this.s, wy: (my - this.oy) / this.s };
      return;
    }
    if (this.ptrs.size > 1) return;
    const pz = this.pz;
    const i = pz && !pz.done ? this.pick(p.wx, p.wy) : -1;
    if (i >= 0 && pz) {
      const g = pz.pieces[i].g, held = pz.held[g];
      if (held && held !== this.net.me) { sfx.tap(); return; }
      const a = pz.pieces[members(pz, g)[0]];
      this.drag = { g, i, dx: p.wx - a.x, dy: p.wy - a.y, sx: p.x, sy: p.y, moved: false, pid: e.pointerId };
      this.z.set(g, ++this.zc);
      this.net.grab(g);
      this.dirty = true;
    } else this.pan = { pid: e.pointerId, x: p.x, y: p.y };
  };
  private move = (e: PointerEvent) => {
    const p = this.world(e);
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: p.x, y: p.y });
    if (this.pinch && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      this.s = Math.max(0.05, Math.min(4, this.pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d)));
      this.ox = mx - this.pinch.wx * this.s; this.oy = my - this.pinch.wy * this.s; this.dirty = true;
      return;
    }
    const d = this.drag, pz = this.pz;
    if (d && d.pid === e.pointerId && pz) {
      if (Math.hypot(p.x - d.sx, p.y - d.sy) > 6) d.moved = true;
      const x = p.wx - d.dx, y = p.wy - d.dy;
      moveGroup(pz, d.g, x, y);
      this.net.move(d.g, x, y);
      this.net.cursor(p.wx, p.wy);
      this.dirty = true;
      return;
    }
    if (this.pan && this.pan.pid === e.pointerId) {
      this.ox += p.x - this.pan.x; this.oy += p.y - this.pan.y; this.pan.x = p.x; this.pan.y = p.y; this.dirty = true;
    }
    if (e.pointerType === 'mouse' || this.ptrs.size) this.net.cursor(p.wx, p.wy);
  };
  private up = (e: PointerEvent) => {
    this.ptrs.delete(e.pointerId);
    if (this.ptrs.size < 2) this.pinch = null;
    if (this.pan?.pid === e.pointerId) this.pan = null;
    const d = this.drag, pz = this.pz;
    if (!d || d.pid !== e.pointerId) return;
    this.drag = null;
    if (!pz) return;
    if (!d.moved && pz.level === 'extreme' && members(pz, d.g).length === 1) { this.net.rot(d.i); sfx.tap(); }
    else this.net.drop(d.g);
    this.dirty = true;
  };
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.world(e);
    this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p);
  };

  private frame() {
    const pz = this.pz;
    for (const [i, o] of this.off) { o.x *= 0.7; o.y *= 0.7; if (Math.abs(o.x) < 0.5 && Math.abs(o.y) < 0.5) this.off.delete(i); this.dirty = true; }
    for (const c of this.cursors.values()) { if (Math.abs(c.tx - c.x) + Math.abs(c.ty - c.y) > 0.5) { c.x += (c.tx - c.x) * 0.35; c.y += (c.ty - c.y) * 0.35; this.dirty = true; } }
    if (!this.dirty) return;
    this.dirty = false;
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!pz) return;
    ctx.setTransform(dpr * this.s, 0, 0, dpr * this.s, dpr * this.ox, dpr * this.oy);
    const W = pz.cols * S, H = pz.rows * S;
    // the board
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, 0, W, H);
    if (this.img && (this.ghost || pz.level === 'easy')) { ctx.globalAlpha = 0.2; ctx.drawImage(this.img, this.crop.sx, this.crop.sy, this.crop.sw, this.crop.sh, 0, 0, W, H); ctx.globalAlpha = 1; }
    ctx.lineWidth = 3 / this.s; ctx.strokeStyle = 'rgba(255,200,225,.45)'; ctx.setLineDash([10 / this.s, 8 / this.s]); ctx.strokeRect(0, 0, W, H); ctx.setLineDash([]);
    const sz = S + 2 * T;
    pz.pieces.forEach((p, i) => { if (p.l) ctx.drawImage(this.flat[i], p.x - T, p.y - T, sz, sz); });
    const players = new Map(this.net.st.players.map((p) => [p.id, p]));
    const ord = this.order(pz);
    for (const i of ord) {
      const p = pz.pieces[i], o = this.off.get(i), x = p.x + (o?.x ?? 0), y = p.y + (o?.y ?? 0);
      ctx.save(); ctx.translate(x + S / 2, y + S / 2); if (p.r) ctx.rotate((p.r * Math.PI) / 2);
      ctx.drawImage(this.loose[i], -S / 2 - T, -S / 2 - T, sz, sz);
      const by = pz.held[p.g];
      if (by) { ctx.translate(-S / 2, -S / 2); ctx.lineWidth = 4 / this.s + 2; ctx.strokeStyle = by === this.net.me ? 'rgba(255,255,255,.75)' : players.get(by)?.color ?? '#fff'; ctx.stroke(this.paths[i]); }
      ctx.restore();
    }
    // the others' fingers
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = Date.now();
    for (const [id, c] of this.cursors) {
      const pl = players.get(id); if (!pl || id === this.net.me || now - c.seen > 8000) continue;
      const x = this.ox + c.x * this.s, y = this.oy + c.y * this.s;
      ctx.fillStyle = pl.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 4, y + 16); ctx.lineTo(x + 8, y + 10); ctx.lineTo(x + 15, y + 9); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.font = '600 12px system-ui, sans-serif';
      const tw = ctx.measureText(pl.name).width;
      ctx.beginPath(); ctx.roundRect(x + 12, y + 14, tw + 12, 18, 9); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(pl.name, x + 18, y + 27);
    }
  }
}

let ac: AudioContext | null = null;
/** a soft wooden click when pieces join; a brighter one when they land on the board */
function click(board: boolean) {
  try {
    ac ??= new AudioContext();
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(board ? 880 : 520, t); o.frequency.exponentialRampToValueAtTime(board ? 1320 : 300, t + 0.08);
    g.gain.setValueAtTime(0.14, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.13);
    navigator.vibrate?.(board ? 18 : 10);
  } catch { /* no sound */ }
}
