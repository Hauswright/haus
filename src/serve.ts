// The local service, first piece: serves the Home page to this computer's browser only.
// Bound to 127.0.0.1; answers only to Host 127.0.0.1/localhost (stops DNS-rebinding pages from reaching it);
// only GET/HEAD of a fixed list of files; strict CSP. No data endpoints yet.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CSP } from './safe.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const FILES: Record<string, { path: string; type: string }> = {
  '/': { path: '../ui/index.html', type: 'text/html; charset=utf-8' },
  '/app.css': { path: '../ui/app.css', type: 'text/css; charset=utf-8' },
  '/app.js': { path: '../ui/app.js', type: 'text/javascript; charset=utf-8' },
  '/theme.js': { path: './theme.js', type: 'text/javascript; charset=utf-8' },
  '/mood.js': { path: './mood.js', type: 'text/javascript; charset=utf-8' },
  '/packs.js': { path: './packs.js', type: 'text/javascript; charset=utf-8' },
  '/play.js': { path: './play.js', type: 'text/javascript; charset=utf-8' },
  '/chime.js': { path: './chime.js', type: 'text/javascript; charset=utf-8' },
  '/duet.js': { path: './duet.js', type: 'text/javascript; charset=utf-8' },
};
export const HOME_PORT = 4317;

export function serveHome(port = HOME_PORT): Server {
  const server = createServer((req, res) => {
    const host = String(req.headers.host ?? '');
    const okHost = host === `127.0.0.1:${port}` || host === `localhost:${port}`;
    const f = FILES[(req.url ?? '').split('?')[0]];
    const headers = { 'Content-Security-Policy': CSP + "; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': 'no-store' };
    if (!okHost) { res.writeHead(421, headers).end('wrong host'); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end(); return; }
    if (!f) { res.writeHead(404, headers).end('not here'); return; }
    let body: Buffer;
    try { body = readFileSync(here(f.path)); } catch { res.writeHead(500, headers).end(); return; }
    res.writeHead(200, { ...headers, 'Content-Type': f.type });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  server.listen(port, '127.0.0.1');
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  serveHome();
  console.log(`Home is open at http://127.0.0.1:${HOME_PORT}/ (this computer only)`);
}
