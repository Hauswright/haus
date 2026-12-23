// Every page of Home asks through here. Home's address is made for one run of Haus: when that run has ended, whatever
// program holds the port next could answer a page that was left open. So before a page sends anything it makes sure it
// still talks to the Haus that opened it: Haus answers with a proof only it can make (src/address.ts, pageProof), and
// the question shows nothing. No proof: nothing is sent, and the page says it is closed. It never goes elsewhere by itself.
const KEY = 'haus_local_token';
const ANSWER_MS = 5000;      // a program that takes the question and never answers counts as no answer
function readToken() {
  try {
    const m = /^#s=([a-f0-9]{48,64})$/.exec(location.hash || '');
    if (m) {
      localStorage.setItem(KEY, m[1]);
      history.replaceState(null, '', location.pathname + location.search);
      return m[1];
    }
    return localStorage.getItem(KEY) || '';
  } catch { return ''; }
}
/** This page's session token; empty in Remote Mode (its public address and sign-in do this job) and in a page opened as a file. */
export const token = readToken();
export const withToken = (extra = {}) => ({ ...(token ? { 'x-haus-session': token } : {}), ...extra });

const hex = (bytes) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
let closed = false;
const told = [];
/** Called once, when this page can no longer be used. */
export const onClosed = (f) => { told.push(f); if (closed) f(); };
/** This page is done: what it kept in the browser goes (unless a newer page of the same run has put its own there). */
export function close() {
  if (closed) return;
  closed = true;
  try { if (localStorage.getItem(KEY) === token) localStorage.clear(); sessionStorage.clear(); } catch { /* none kept */ }
  for (const f of told) f();
}
export const isClosed = () => closed;

/** 'open' or 'locked': the Haus that opened this page answers. 'closed': something else does, or this page was replaced
 *  by a newer one. 'silent': nothing answers now. */
export async function still() {
  if (closed) return 'closed';
  if (!token) return 'open';
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  let j;
  try { j = await (await fetch(`/api/still?nonce=${nonce}`, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(ANSWER_MS) })).json().catch(() => null); }
  catch { return 'silent'; }
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (j?.proof === hex(await crypto.subtle.sign('HMAC', key, enc.encode(`haus-page:${nonce}`)))) return j.locked === true ? 'locked' : 'open';
  close();
  return 'closed';
}
/** The room's events (server-sent, `event:` and `data:` lines), read with fetch: a browser's own EventSource asks again by
 *  itself when the line drops, whoever has the port by then. `onEvent(name, data)`; `onEnd()` once, when the line ends. */
export function follow(path, onEvent, onEnd) {
  const stop = new AbortController();
  (async () => {
    const r = await ask(path, { headers: withToken(), cache: 'no-store', signal: stop.signal });
    if (!r.ok || !r.body) return;
    const lines = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let kept = '';
    for (;;) {
      const { value, done } = await lines.read();
      if (done || stop.signal.aborted) return;
      kept += value;
      const parts = kept.split('\n\n'); kept = parts.pop();
      for (const part of parts) {
        const name = /^event: (.*)$/m.exec(part)?.[1], data = /^data: (.*)$/m.exec(part)?.[1];
        if (name && data !== undefined) onEvent(name, data);
      }
    }
  })().catch(() => { /* the line dropped */ }).finally(() => { if (!stop.signal.aborted) onEnd(); });
  return { close: () => stop.abort() };
}
/** fetch, once Haus has shown it is still there. */
export async function ask(path, init) {
  const now = await still();
  if (now === 'closed' || now === 'silent') throw new Error('Haus isn\'t answering.');
  return fetch(path, init);
}
