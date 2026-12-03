// sarvimo.com/games/puzzles — a photo jigsaw two (or more) people solve at the same time, each on their own phone.
// Locked: the code opens the pictures (they are kept on the server, not in this app).
import { useEffect, useReducer, useRef, useState } from 'react';
import { loadProfile, saveProfile } from '../game/profile';
import { LEVELS, newPuzzle, type Level } from './geom';
import { clockSkew, guest, host, savedHost, layFor, type Events, type Net } from './net';
import { View } from './view';
import './puzzle.css';

/** a photo; `img` and `aspect` once it has loaded (only the one a puzzle needs is fetched) */
type Pic = { id: string; url: string; credit: string; img?: HTMLImageElement; aspect?: number; wait?: Promise<Pic> };
const BASE = import.meta.env.BASE_URL;
const CODE_KEY = 'puzzle-code';

async function unlock(code: string): Promise<Pic[]> {
  const r = await fetch(`${BASE}api/puzzle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const d = (await r.json().catch(() => ({}))) as { pics?: { id: string; url: string; credit?: string }[]; error?: string };
  if (!r.ok || !d.pics) throw new Error(d.error || 'Could not open. Try again.');
  return d.pics.map((p) => ({ id: p.id, url: p.url, credit: p.credit ?? '' }));
}
function load(p: Pic): Promise<Pic> {
  return (p.wait ??= (async () => {
    const img = new Image(); img.src = p.url;
    await img.decode();
    p.img = img; p.aspect = img.naturalWidth / img.naturalHeight;
    return p;
  })().catch((e) => { p.wait = undefined; throw e; }));
}
const roomParam = () => new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '';
const setRoomParam = (code: string) => { const u = new URL(location.href); u.searchParams.delete('join'); if (code) u.searchParams.set('room', code); else u.searchParams.delete('room'); history.replaceState(null, '', u); };
const randomPic = (pics: Pic[], not?: string) => { const l = pics.length > 1 ? pics.filter((p) => p.id !== not) : pics; return l[Math.floor(Math.random() * l.length)]; };

export default function PuzzleApp() {
  const [pics, setPics] = useState<Pic[] | null>(null);
  const [checking, setChecking] = useState(() => { try { return !!localStorage.getItem(CODE_KEY); } catch { return false; } });
  const [net, setNet] = useState<Net | null>(null);
  const [name, setName] = useState(() => loadProfile().name || '');
  const [err, setErr] = useState('');

  // a code typed here before opens straight away
  useEffect(() => {
    let code = ''; try { code = localStorage.getItem(CODE_KEY) ?? ''; } catch { /* */ }
    if (!code) return;
    unlock(code).then(setPics, () => { try { localStorage.removeItem(CODE_KEY); } catch { /* */ } }).finally(() => setChecking(false));
  }, []);

  if (!pics) return <Lock checking={checking} onOpen={(p) => setPics(p)} />;
  if (net) return <Play net={net} pics={pics} onLeave={() => { net.leave(); setNet(null); setRoomParam(''); }} />;
  return <Menu pics={pics} name={name} err={err} onName={(n) => { setName(n); const p = loadProfile(); saveProfile({ ...p, name: n }); }} onNet={setNet} onErr={setErr} />;
}

function Lock({ checking, onOpen }: { checking: boolean; onOpen: (p: Pic[]) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (c = code) => {
    if (c.length < 6 || busy) return;
    setBusy(true); setErr('');
    try { const p = await unlock(c); try { localStorage.setItem(CODE_KEY, c); } catch { /* */ } onOpen(p); }
    catch (e) { setErr((e as Error).message); setCode(''); }
    finally { setBusy(false); }
  };
  return (
    <div className="pz pz-center">
      <a className="pz-back" href={BASE}>← All games</a>
      <div className="pz-lock">
        <div className="pz-lockicon">🧩<i>🔒</i></div>
        <h1>Puzzles</h1>
        <p>{checking ? 'Opening…' : 'This game is locked. Enter its code.'}</p>
        {!checking && <>
          <input className="pz-code" inputMode="numeric" autoComplete="off" maxLength={6} value={code} placeholder="••••••" autoFocus
            onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); setErr(''); if (v.length === 6) void go(v); }}
            onKeyDown={(e) => e.key === 'Enter' && void go()} />
          <button className="pz-btn" disabled={code.length < 6 || busy} onClick={() => void go()}>{busy ? 'Opening…' : 'Unlock'}</button>
          {err && <p className="pz-err">{err}</p>}
        </>}
      </div>
    </div>
  );
}

function makeEvents(view: React.MutableRefObject<View | null>, bump: () => void, onCode?: (c: string) => void, onStatus?: (st: string, msg?: string) => void): Events {
  return {
    onFull: () => { view.current?.full(); bump(); },
    onMoved: (g, dx, dy) => view.current?.moved(g, dx, dy),
    onCursor: (id, x, y) => view.current?.cursor(id, x, y),
    onStatus: (st, msg) => onStatus?.(st, msg),
    onCode: (c) => { setRoomParam(c); onCode?.(c); bump(); },
  };
}

/** a Net whose events can be pointed at the play screen once it exists */
function makeNet(make: (ev: Events) => Net): Net {
  const relay: Events = { onFull: () => hooks.ev?.onFull(), onMoved: (...a) => hooks.ev?.onMoved(...a), onCursor: (...a) => hooks.ev?.onCursor(...a), onStatus: (...a) => hooks.ev?.onStatus(...a), onCode: (c) => { setRoomParam(c); hooks.ev?.onCode(c); } };
  return make(relay);
}
const hooks: { ev: Events | null } = { ev: null };

function Menu({ pics, name, err, onName, onNet, onErr }: { pics: Pic[]; name: string; err: string; onName: (n: string) => void; onNet: (n: Net) => void; onErr: (e: string) => void }) {
  const [join, setJoin] = useState(roomParam);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState('');
  const me = () => ({ id: loadProfile().id, name: name.trim() || 'Player' });
  const start = (level: Level) => {
    if (busy) return;
    setBusy(true);
    load(pics.find((p) => p.id === choice) ?? randomPic(pics)).then((pic) => onNet(makeNet((ev) => host(me(), ev, newPuzzle(pic.id, level, pic.aspect!, ...layFor())))), () => onErr('The photo did not load. Try again.')).finally(() => setBusy(false));
  };
  const enter = (code: string) => {
    const c = code.trim().toUpperCase(); if (c.length < 4) return;
    const saved = savedHost();
    onErr('');
    if (saved?.code === c) onNet(makeNet((ev) => host(me(), ev, null, saved)));
    else onNet(makeNet((ev) => guest(c, me(), ev)));
  };
  // opened from a shared link: straight into that room
  const auto = useRef(false);
  useEffect(() => { if (!auto.current && roomParam()) { auto.current = true; enter(roomParam()); } });

  return (
    <div className="pz pz-menu">
      <a className="pz-back" href={BASE}>← All games</a>
      <header>
        <div className="pz-hero">🧩</div>
        <h1>Puzzles</h1>
        <p>One photo, broken into pieces. Solve it together, at the same time, each on your own phone.</p>
      </header>
      <label className="pz-name">Your name <input value={name} maxLength={14} placeholder="Your name" onChange={(e) => onName(e.target.value)} /></label>
      <h2>Photo</h2>
      <PhotoChoice pics={pics} value={choice} onChange={setChoice} />
      <h2>Pick a level</h2>
      <div className="pz-levels">
        {LEVELS.map((l, k) => (
          <button key={l.k} className={`pz-level lv${k}`} onClick={() => start(l.k)}>
            <b>{l.name}</b><small>{l.note}</small><i>{'♥'.repeat(k + 1)}</i>
          </button>
        ))}
      </div>
      <p className="pz-hint">Share the room code and the other person joins your table.</p>
      <h2>Join the other person</h2>
      <div className="pz-join">
        <input value={join} maxLength={5} placeholder="Room code" onChange={(e) => setJoin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && enter(join)} />
        <button className="pz-btn" disabled={join.length < 5} onClick={() => enter(join)}>Join</button>
      </div>
      {err && <p className="pz-err">{err}</p>}
    </div>
  );
}

/** which photo the next puzzle uses: '' = a random one */
function PhotoChoice({ pics, value, onChange }: { pics: Pic[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const cur = pics.find((p) => p.id === value);
  const pick = (id: string) => { onChange(id); setOpen(false); };
  return (
    <>
      <button className="pz-photo" onClick={() => setOpen(true)}>
        {cur ? <img src={cur.url} alt="" /> : <span>🎲</span>}
        <b>{cur ? 'This photo' : 'A random photo'}</b><small>Change</small>
      </button>
      {open && (
        <div className="pz-sheet" onClick={() => setOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <h2>Pick a photo</h2>
            <div className="pz-grid">
              <button className={value ? '' : 'on'} onClick={() => pick('')}><span>🎲</span><small>Random</small></button>
              {pics.map((p) => <button key={p.id} className={p.id === value ? 'on' : ''} onClick={() => pick(p.id)}><img loading="lazy" src={p.url} alt="" /></button>)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Play({ net, pics, onLeave }: { net: Net; pics: Pic[]; onLeave: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef<View | null>(null);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [status, setStatus] = useState<{ st: string; msg?: string }>({ st: 'connecting' });
  const [peek, setPeek] = useState(false);
  const [levels, setLevels] = useState(false);
  const [choice, setChoice] = useState('');
  const [seenDone, setSeenDone] = useState('');
  const [toast, setToast] = useState('');
  const known = useRef<Set<string> | null>(null);
  const picOf = (id: string) => pics.find((p) => p.id === id);
  // the canvas looks photos up through this, so it always sees the newest list (it can be fetched again)
  const picsNow = useRef(pics); picsNow.current = pics;

  if (import.meta.env.DEV) (window as unknown as { __pz: Net }).__pz = net; // for testing in the browser
  hooks.ev = makeEvents(view, bump, undefined, (st, msg) => setStatus({ st, msg }));
  useEffect(() => {
    view.current = new View(cv.current!, net, (id) => picsNow.current.find((p) => p.id === id)?.img);
    view.current.onChange = () => setPeek(false);
    bump();
    return () => { view.current?.dispose(); view.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net]);
  // the timer
  useEffect(() => { const t = setInterval(bump, 1000); return () => clearInterval(t); }, []);
  // someone came in
  const players = net.st.players;
  useEffect(() => {
    if (!players.length) return;
    const first = !known.current; known.current ??= new Set();
    for (const p of players) {
      if (!first && p.id !== net.me && p.on && !known.current.has(p.id)) { setToast(`${p.name} joined ♥`); setTimeout(() => setToast(''), 2600); }
      if (p.on) known.current.add(p.id); else known.current.delete(p.id);
    }
  });

  const pz = net.st.puzzle;
  const pic = pz ? picOf(pz.pic) : undefined;
  useEffect(() => {
    // keep trying until the photo is in (a phone in the background can drop the first try)
    let stop = false, t = 0;
    const go = () => { if (pic && !pic.img && !stop) load(pic).then(() => view.current?.rebuild(), () => { t = window.setTimeout(go, 2000); }); };
    go();
    return () => { stop = true; clearTimeout(t); };
  }, [pic]);
  const placed = pz ? pz.pieces.filter((p) => p.l).length : 0;
  const now = Date.now() - (net.host ? 0 : clockSkew);
  const secs = pz ? Math.max(0, Math.floor(((pz.done || now) - pz.start) / 1000)) : 0;
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const start = (picId: string, level: Level) => load(pics.find((p) => p.id === picId) ?? randomPic(pics, pz?.pic)).then((p) => net.fresh(p.id, level, p.aspect!), () => {});
  const fresh = (level: Level) => {
    setLevels(false);
    if (net.host) { void start(choice, level); return; }
    net.suggest(choice, level); setToast(`Sent to ${hostName} ♥`); setTimeout(() => setToast(''), 2200);
  };
  const hostName = players[0]?.name ?? 'the host';
  const idea = net.host ? net.st.suggest : null;
  const ideaPic = idea?.pic ? picOf(idea.pic) : undefined;
  const share = async () => {
    const url = `${location.origin}${BASE}puzzles?room=${net.code}`;
    try { if (navigator.share) await navigator.share({ title: 'Puzzles', text: `Solve this puzzle with me. Room ${net.code}`, url }); else { await navigator.clipboard.writeText(url); setToast('Link copied'); setTimeout(() => setToast(''), 1800); } } catch { /* closed */ }
  };
  const lvName = LEVELS.find((l) => l.k === pz?.level)?.name ?? '';
  const done = !!pz?.done && seenDone !== pz.id;

  return (
    <div className="pz pz-play">
      <canvas ref={cv} className="pz-canvas" />
      <div className="pz-top">
        <button className="pz-ic" onClick={onLeave} aria-label="Leave">←</button>
        <div className="pz-stat"><b>{lvName}</b><span>⏱ {clock}</span><span>🧩 {placed}/{pz?.pieces.length ?? 0}</span></div>
        <div className="pz-people">{players.map((p) => <i key={p.id} title={p.name} style={{ background: p.color, opacity: p.on ? 1 : 0.35 }}>{p.name.slice(0, 1).toUpperCase()}</i>)}</div>
        {net.code && <button className="pz-room" onClick={() => void share()}>Room <b>{net.code}</b> ↗</button>}
      </div>
      {status.st !== 'online' && <div className="pz-status">{status.msg ?? (status.st === 'connecting' ? 'Connecting…' : status.st)}{status.st === 'closed' && <button className="pz-btn sm" onClick={onLeave}>Back</button>}</div>}
      {players.length < 2 && status.st === 'online' && net.host && <div className="pz-wait">Waiting for the other person? Send them room <b>{net.code}</b> (and the game's code).</div>}
      <div className="pz-tools">
        <button className="pz-ic" onClick={() => setPeek((v) => !v)} aria-label="See the photo">🖼️</button>
        <button className="pz-ic wide" onClick={() => setLevels(true)}>{net.host ? 'New puzzle' : 'Suggest'}</button>
      </div>
      {pz?.level === 'extreme' && <div className="pz-tip">Tap a piece to turn it</div>}
      {toast && <div className="pz-toast">{toast}</div>}
      {idea && !levels && (
        <div className="pz-idea">
          {ideaPic ? <img src={ideaPic.url} alt="" /> : <span>🎲</span>}
          <p><b>{players.find((p) => p.id === idea.by)?.name ?? 'They'} suggests</b>{LEVELS.find((l) => l.k === idea.level)?.name} · {ideaPic ? 'this photo' : 'a random photo'}</p>
          <button className="pz-btn sm" onClick={() => { void start(idea.pic, idea.level); }}>Start</button>
          <button className="pz-btn sm ghost" onClick={() => net.dismiss()}>Not now</button>
        </div>
      )}
      {peek && pic && <div className="pz-peek" onClick={() => setPeek(false)}><img src={pic.url} alt="How it should look" />{pic.credit && <small className="pz-credit">{pic.credit}</small>}<small>Tap to close</small></div>}
      {levels && (
        <div className="pz-sheet" onClick={() => setLevels(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            {net.host ? <><h2>New puzzle</h2><p>For both of you. Pick a photo, or let it be a surprise.</p></> : <><h2>Suggest a puzzle</h2><p>{hostName} starts the next one. Send your idea.</p></>}
            <PhotoChoice pics={pics} value={choice} onChange={setChoice} />
            <div className="pz-levels">{LEVELS.map((l, k) => <button key={l.k} className={`pz-level lv${k}`} onClick={() => fresh(l.k)}><b>{l.name}</b><small>{l.note}</small><i>{'♥'.repeat(k + 1)}</i></button>)}</div>
            <button className="pz-btn ghost" onClick={() => setLevels(false)}>Keep playing</button>
          </div>
        </div>
      )}
      {done && pz && (
        <div className="pz-done">
          <div className="pz-hearts">{Array.from({ length: 24 }, (_, k) => <i key={k} style={{ left: `${(k * 37) % 100}%`, animationDelay: `${(k % 8) * 0.35}s`, fontSize: `${14 + (k % 5) * 6}px` }}>♥</i>)}</div>
          <div className="pz-card">
            {pic && <img src={pic.url} alt="" />}
            <h2>Solved together ♥</h2>
            <p>{lvName} · {clock}</p>
            {pic?.credit && <small className="pz-credit">{pic.credit}</small>}
            <ul>{players.map((p) => <li key={p.id}><i style={{ background: p.color }} />{p.name}<b>{pz.by[p.id] ?? 0} pieces</b></li>)}</ul>
            <button className="pz-btn" onClick={() => { setSeenDone(pz.id); setLevels(true); }}>{net.host ? 'Next puzzle' : 'Suggest the next one'}</button>
            <button className="pz-btn ghost" onClick={() => setSeenDone(pz.id)}>Look at it</button>
          </div>
        </div>
      )}
    </div>
  );
}
