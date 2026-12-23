// Home's own address. Each start of Haus makes a new one: http://<128 random bits>.localhost:4317.
// A browser keeps things per address (scripts that go on running, saved pages, storage). 127.0.0.1:4317 is the same address on
// every day and for every program that ever held the port, so whatever another program once left there would run inside
// Home. A new address at each start has nothing left in it. 127.0.0.1:4317 keeps only the door the AI tools use.
//
// Browsers built on Chromium, Firefox from version 84 and WebKitGTK never ask the network where *.localhost is. A
// browser that asks the system can be sent elsewhere by a hostile network, so two more things hold:
// - on a Mac Haus does not start (main.ts), until a run on a real one has shown that macOS never asks the network. For that run,
//   HAUS_MAC_TRIAL=1 lets it start from macOS 26 on (macKeepsNames), if the system answers with this computer (namesStayHere);
// - Haus listens on 127.0.0.1 and on ::1, because a browser may try either for such a name (listenHere).
import { randomBytes, createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createServer, type Server } from 'node:http';

export const newLabel = () => randomBytes(16).toString('hex');
export const LABEL = /^[a-f0-9]{32}$/;

export interface HomeAddress {
  /** the Host values Home answers to, and the Origin values it accepts */ hosts: string[]; origins: string[];
  /** where open-home.html leads, ending in a slash */ url: string;
  /** false: the pages are on the fixed address too (Remote Mode behind its passphrase, and tests) */ own: boolean;
}
export const fixedHosts = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`];
/** `label`: Home's own address. Without one, the pages are at the fixed address. */
export function homeAddress(port: number, label: string | null): HomeAddress {
  const hosts = label ? [`${label}.localhost:${port}`] : fixedHosts(port);
  return { hosts, origins: hosts.map(h => `http://${h}`), url: `http://${hosts[0]}/`, own: !!label };
}
/** The address of a Haus that has ended, or a made-up one: right shape and port, not this run's. */
export const oldAddress = (host: string, port: number) => LABEL.test(host.split('.')[0]) && host === `${host.split('.')[0]}.localhost:${port}`;

/** What a page asked for at the fixed address gets: words only, with nothing to press or follow, and an order to the
 *  browser to drop all it keeps for that address (scripts another program left running there too). */
export const NOT_HERE = '<!doctype html><meta charset="utf-8"><title>Haus</title><body><p>Home is not at this address. Start Haus to open your Home. Never type your Home password on a page that Haus did not open.</p></body>';
export const DROP_ALL = { 'Clear-Site-Data': '"cache", "storage"' };

/** Did the person's browser really go to this page? A script can't spend the launch secret with a request of its own,
 *  and a browser too old to say how it asks is refused. */
export const isVisit = (h: Record<string, string | string[] | undefined>) => h['sec-fetch-mode'] === 'navigate' && h['sec-fetch-dest'] === 'document';

/** How a page checks that it still talks to the Haus that opened it, before it sends anything: the answer needs that
 *  Haus's session token, which is not shown. After Haus has ended, another program on the port can't give it. */
export const pageProof = (sessionToken: string, nonce: string) => createHmac('sha256', sessionToken).update(`haus-page:${nonce}`).digest('hex');

const LOOPBACK = /^(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1)$/;
/** macOS answers *.localhost by itself from version 26 (Darwin 25). Before that the answer comes from the network, which can say
 *  "this computer" once and something else later, so asking is not enough. */
export const macKeepsNames = (release: string) => Number(release.split('.')[0]) >= 25;
/** Does this computer keep *.localhost names to itself? Asked with a made-up name, so the real one never leaves. */
export async function namesStayHere(ask: (name: string) => Promise<{ address: string }[]> = (n) => lookup(n, { all: true })): Promise<boolean> {
  try { const got = await ask(`${newLabel()}.localhost`); return got.length > 0 && got.every(a => LOOPBACK.test(a.address)); } catch { return false; }
}

/** The other loopback address is held by another program: Home does not open. */
export class AddressTaken extends Error {}

/** Listen on 127.0.0.1 and on ::1, both for as long as `server` runs. Without IPv6 on this computer there is no ::1 to
 *  hold and nobody else can hold it either; any other refusal there stops the start. */
export async function listenHere(server: Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const six = createServer((req, res) => { server.emit('request', req, res); });
  const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
    six.once('error', resolve);
    six.listen({ port, host: '::1', ipv6Only: true }, () => { six.off('error', resolve); resolve(null); });
  });
  if (!err) {
    const all = server.closeAllConnections.bind(server), close = server.close.bind(server);
    server.closeAllConnections = () => { six.closeAllConnections(); all(); };
    server.close = (done) => { six.close(() => close(done)); return server; };
    return;
  }
  if (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT') return;
  await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
  throw new AddressTaken(`Another program is using part of Haus's address on this computer ([::1]:${port}), so Home was not opened (${err.code ?? 'error'}). Close that program, or restart the computer, then start Haus again.`);
}
