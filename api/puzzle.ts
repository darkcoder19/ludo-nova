// POST { code } — the locked Puzzles game. The pictures and the code live in a private Storage bucket
// ("puzzles": config.json holds the code, pics/ the pictures, credits.json who took the free ones), never in this public repo. The right code
// gets short-lived links to every picture; a wrong one counts against the caller.
import { env, json } from './_lib.js';

const tries = new Map<string, { n: number; until: number }>();
const WINDOW = 15 * 60_000, MAX_WRONG = 8;

const storage = (path: string, init: RequestInit = {}) => {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  return fetch(`${env('SUPABASE_URL')}/storage/v1/${path}`, {
    ...init,
    headers: { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' },
  });
};

export async function POST(req: Request) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const now = Date.now(), t = tries.get(ip);
  if (t && t.until > now && t.n >= MAX_WRONG) return json({ error: 'Too many tries. Wait a few minutes.' }, 429);
  let code = '';
  try { code = String(((await req.json()) as { code?: unknown }).code ?? '').trim().slice(0, 20); } catch { /* empty */ }

  const cfg = await storage('object/puzzles/config.json');
  if (!cfg.ok) return json({ error: 'Puzzles are not set up.' }, 503);
  const want = String(((await cfg.json()) as { code?: string }).code ?? '');
  if (!want || code !== want) {
    const cur = t && t.until > now ? t : { n: 0, until: now + WINDOW };
    cur.n++; tries.set(ip, cur);
    return json({ error: 'Wrong code.' }, 403);
  }
  tries.delete(ip);

  const list = await storage('object/list/puzzles', { method: 'POST', body: JSON.stringify({ prefix: 'pics', limit: 200, sortBy: { column: 'name', order: 'asc' } }) });
  const names = ((await list.json()) as { name: string; id: string | null }[]).filter((f) => f.id && /\.(webp|jpe?g|png)$/i.test(f.name)).map((f) => `pics/${f.name}`);
  if (!names.length) return json({ pics: [] });
  const signed = await storage('object/sign/puzzles', { method: 'POST', body: JSON.stringify({ expiresIn: 6 * 3600, paths: names }) });
  const rows = (await signed.json()) as { path: string; signedURL: string }[];
  const base = `${env('SUPABASE_URL')}/storage/v1`;
  const cr = await storage('object/puzzles/credits.json');
  const credits = (cr.ok ? await cr.json().catch(() => ({})) : {}) as Record<string, { by?: string; lic?: string }>;
  return json({ pics: rows.filter((r) => r.signedURL).map((r) => {
    const id = r.path.replace(/^pics\//, ''), c = credits[id];
    return { id, url: base + r.signedURL, credit: c ? `Photo: ${c.by || 'unknown'} · ${c.lic || ''} · Wikimedia Commons` : '' };
  }) });
}
