import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** `vite dev` only: runs the serverless routes in api/ (as Vercel does), with the keys from .env.local. */
function devApi(): Plugin {
  return {
    name: 'dev-api',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, loadEnv('development', process.cwd(), ''));
      server.middlewares.use(async (req, res, next) => {
        const m = req.url?.match(/^\/games\/api\/([a-z-]+)/);
        if (!m) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${m[1]}.ts`);
          const fn = mod[req.method ?? 'GET'];
          if (!fn) { res.statusCode = 405; res.end(); return; }
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string') as [string, string][]);
          const out: Response = await fn(new Request(`http://localhost${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
          res.statusCode = out.status;
          out.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await out.arrayBuffer()));
        } catch (e) { res.statusCode = 500; res.end(String(e)); }
      });
    },
  };
}

// Served at sarvimo.com/games (proxied) and /games on this Vercel project.
export default defineConfig({ base: '/games/', plugins: [react(), devApi()] });
