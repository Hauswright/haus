// Talking to Home at its own address (src/address.ts) from Node, whose fetch can't choose the Host and asks the system
// where <label>.localhost is. `url` is an address as Haus writes it; the request goes to this computer.
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** What a browser says about itself when a person opens a page. */
export const VISIT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'cross-site' };
export function at(url, { method = 'GET', headers = {}, body, ip = '127.0.0.1' } = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const q = request({ host: ip, port: u.port, path: u.pathname + u.search, method, headers: { host: u.host, ...headers } }, (r) => {
      let text = ''; r.setEncoding('utf8'); r.on('data', c => { text += c; });
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, text, json: () => JSON.parse(text) }));
    });
    q.on('error', reject); q.end(body);
  });
}
/** Opens Home (or the lock page) with the launch address, as the browser does. `me(path, body)` then speaks as that page. */
export async function enter(launch) {
  const r = await at(launch, { headers: VISIT }), base = new URL(launch).origin;
  const cookie = String(r.headers['set-cookie'] ?? '').split(';')[0], token = /#s=([a-f0-9]{64})/.exec(r.text)?.[1] ?? '';
  const headers = { cookie, 'x-haus-session': token };
  const me = (path, body) => at(base + path, body === undefined ? { headers } : { method: 'POST', headers: { ...headers, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, base, cookie, token, headers, me };
}
/** The address in the launch file the running Haus wrote. */
export const launchIn = (dir) => /url=(http:\/\/[a-f0-9]{32}\.localhost:\d+\/\?t=[a-f0-9]{64})"/.exec(readFileSync(join(dir, 'open-home.html'), 'utf8'))?.[1];
