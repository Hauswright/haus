// Is the program answering on Haus's address really this person's Haus? (review round 9, Low: another local user
// could take the port first and collect the AI secret from the tool.)
// The service proves it holds the AI secret without showing it: asked GET /ai/hello?nonce=<random hex>, it answers
// HMAC-SHA256(secret, "haus-hello:<port>:<nonce>"). The Haus tool checks that answer BEFORE it sends the secret.
// The port is inside the proof so an answer fetched from a Haus on another port can't be passed along.
// Limit: the proof and the request that follows are two connections; a program that could swap the listener between
// them is not stopped by this.
// Round 10: a connection with its own key (keys.ts) asks with `&key=<the key's id>` and is answered with the HMAC of
// THAT key, so the proof is of the very secret the tool is about to send. Without `key` the old shared secret is
// proved (connections made before per-connection keys, and Haus.exe checking a second start).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const NONCE = /^[a-f0-9]{32,128}$/;
export const NO_KEY = 'no such key';
export function helloProof(token: string, port: number, nonce: string): string {
  return createHmac('sha256', token).update(`haus-hello:${port}:${nonce}`).digest('hex');
}

export const NOT_HAUS = 'Something else is answering on Haus\'s address on this computer, and it could not prove it is your Haus. Nothing was sent to it. Tell the person: quit Haus if it is open, restart the computer if that doesn\'t help, then start Haus again.';
export const OLD_HAUS = 'An older Haus (before v0.2) is running. Tell the person: close it (the black Haus window), then start the new Haus.';
/** Home password (#68): what every AI tool is told while Home is locked. */
export const HOME_LOCKED = 'Haus is locked. Ask the person to unlock Home; then try again. Nothing was read or changed.';
export const HOME_LOCKED_CODE = 'home-locked';
export const REVOKED = 'Haus doesn\'t know this connection\'s key: the person revoked it, or it was made for another Haus. Nothing was sent. Ask the person to reconnect you: in Haus, the "Connect your AI" tab.';

/** 'haus': the proof holds. 'old': something that knows no hello (Haus v0.1 answers 401 here). 'revoked': it says it
 *  has no key by that id (only asked with `keyId`). 'locked': Home has a password and is locked (#68). 'other': a wrong or missing proof. Throws what fetch throws when
 *  nothing is listening. No secret is sent. `secret` is the whole key when `keyId` is given, else the shared one. */
export async function whoAnswers(base: string, port: number, secret: string, keyId = '', timeoutMs = 4000, opts: { lockedIsLocked?: boolean } = {}): Promise<'haus' | 'old' | 'revoked' | 'locked' | 'other'> {
  const nonce = randomBytes(16).toString('hex');
  const r = await fetch(`${base}/ai/hello?nonce=${nonce}${keyId ? `&key=${keyId}` : ''}`, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  const j = await r.json().catch(() => null) as { proof?: unknown; error?: unknown; locked?: unknown } | null;
  if (r.status === 401 && j?.error === 'not connected') return 'old';
  if (keyId && r.status === 404 && j?.error === NO_KEY) return 'revoked';
  // A locked Home (#68) can't prove a connection key (its keys are sealed): nothing is sent, the AI is told it is locked.
  if (r.status === 423 && (j as { code?: unknown } | null)?.code === HOME_LOCKED_CODE) return 'locked';
  const token = secret;
  const want = Buffer.from(helloProof(token, port, nonce)), got = Buffer.from(typeof j?.proof === 'string' ? j.proof : '');
  const proved = r.status === 200 && got.length === want.length && timingSafeEqual(got, want);
  // The old shared key (#68): a locked Home still proves itself with it (second start, app window); the tool asks
  // with `locked` so it sends nothing and tells the AI Haus is locked.
  if (proved && j?.locked === true && opts.lockedIsLocked) return 'locked';
  return proved ? 'haus' : 'other';
}

/** Ask the Haus running on this computer for a new single-use launch file (outside review finding 1): POST
 *  /launch/renew on the loopback address with the ai-token, as Haus.exe's second start does. Ends the open session. */
export async function renewLaunch(port: number, token: string, timeoutMs = 3000): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/launch/renew`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs) });
    return r.status === 200;
  } catch { return false; }
}
