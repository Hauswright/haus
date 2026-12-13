// Builds Haus as one file to run: `npm run build:exe`.
//   1. compile, then bundle dist/main.js into ONE CommonJS file (esbuild)
//   2. make a Node "single executable application" blob from it, with every served file embedded as an asset
//      (the list is server.ts ASSETS, so the exe needs no loose files)
//   3. inject that blob (postject) into
//        a) a copy of this machine's own node  -> build/exe/haus-<platform>, which is then RUN and checked here:
//           --version, the service on a spare port, every page, and the MCP handshake
//        b) the official Windows node.exe of the SAME Node version (downloaded from nodejs.org, sha256 checked against
//           its SHASUMS256.txt)                -> Haus.exe, checked as far as a file can be without running it
//   4. write build/release/<version>/ : Haus.exe, "Start here.txt" and the zip of both
// The exe is NOT code-signed (that is the owner's decision): Windows SmartScreen will warn on first run.
// Flags: --no-test (skip 3a's run), --no-windows (skip 3b and 4).
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync, rmSync, mkdtempSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateRawSync, crc32 } from 'node:zlib';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';   // the sentinel Node's SEA docs name
const RESOURCE = 'NODE_SEA_BLOB';
const NODE_DIST = 'https://nodejs.org/dist';
const TEST_PORT = 4471;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'build', 'exe');
const flags = new Set(process.argv.slice(2));
const require = createRequire(import.meta.url);
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
const say = (s) => console.log(s);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });

process.chdir(ROOT);
mkdirSync(OUT, { recursive: true });
const VERSION = readFileSync('VERSION', 'utf8').trim();
const nodeVersion = process.version;                                // the exe carries exactly this Node

// ---- 1. compile and bundle ----
run(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', '.']);
const { VERSION: built } = await import('../dist/version.js');
if (built !== VERSION) throw new Error(`VERSION says ${VERSION}, src/version.ts says ${built}`);
const esbuild = require('esbuild');
const bundle = join(OUT, 'haus.cjs');
await esbuild.build({ entryPoints: ['dist/main.js'], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: `node${process.versions.node.split('.')[0]}`,
  define: { 'import.meta.url': 'undefined' }, legalComments: 'none', logLevel: 'warning' });
say(`bundle   ${Math.round(statSync(bundle).size / 1024)} KB  build/exe/haus.cjs (esbuild ${esbuild.version})`);

// ---- 2. the blob, with every served file inside ----
const { ASSETS } = await import('../dist/server.js');
const assets = {};
for (const name of new Set(Object.values(ASSETS))) { if (!existsSync(name)) throw new Error(`asset missing: ${name}`); assets[name] = join(ROOT, name); }
const blobFile = join(OUT, 'haus.blob');
writeFileSync(join(OUT, 'sea-config.json'), JSON.stringify({ main: bundle, output: blobFile, disableExperimentalSEAWarning: true,
  useSnapshot: false, useCodeCache: false, assets }, null, 2));     // no snapshot, no code cache: the blob then runs on any platform
run(process.execPath, ['--experimental-sea-config', join(OUT, 'sea-config.json')]);
const blob = readFileSync(blobFile);
say(`blob     ${Math.round(blob.length / 1024)} KB  ${Object.keys(assets).length} assets, made by node ${nodeVersion}`);

function inject(target) {
  run(process.execPath, [require.resolve('postject/dist/cli.js'), target, RESOURCE, blobFile, '--sentinel-fuse', FUSE]);
  const out = readFileSync(target);
  if (!out.includes(`${FUSE}:1`)) throw new Error(`${target}: the fuse was not flipped`);
  if (!out.includes(blob)) throw new Error(`${target}: the blob is not inside`);
  return out;
}

// ---- 3a. this machine's own node: the same bundle and blob, run for real ----
const local = join(OUT, `haus-${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`);
copyFileSync(process.execPath, local); chmodSync(local, 0o755);
inject(local);
say(`local    ${mb(statSync(local).size)}  ${local}`);
if (!flags.has('--no-test')) await selfTest(local);

// ---- 3b. Windows ----
if (!flags.has('--no-windows')) {
  const cache = join(OUT, 'cache'); mkdirSync(cache, { recursive: true });
  const stock = join(cache, `node-${nodeVersion}-win-x64.exe`);
  const sums = run('curl', ['-fsSL', '--max-time', '60', `${NODE_DIST}/${nodeVersion}/SHASUMS256.txt`]);
  const want = new RegExp('^([a-f0-9]{64})  win-x64/node\\.exe$', 'm').exec(sums)?.[1];
  if (!want) throw new Error(`SHASUMS256.txt for ${nodeVersion} names no win-x64/node.exe`);
  if (!existsSync(stock) || sha256(readFileSync(stock)) !== want) {
    run('curl', ['-fsSL', '--max-time', '600', '-o', stock, `${NODE_DIST}/${nodeVersion}/win-x64/node.exe`]);
  }
  const got = sha256(readFileSync(stock));
  if (got !== want) { rmSync(stock); throw new Error(`node.exe sha256 ${got} is not the published ${want}`); }
  say(`node.exe ${mb(statSync(stock).size)}  ${nodeVersion} win-x64, sha256 matches nodejs.org SHASUMS256.txt (${want.slice(0, 16)}...)`);

  // Node's own signature can't cover a changed file, so it is taken off before the blob goes in (Node's docs:
  // `signtool remove /s`). What comes out is plainly unsigned rather than carrying a broken signature.
  const { buf, stripped } = stripSignature(readFileSync(stock));
  const release = join(ROOT, 'build', 'release', VERSION);
  rmSync(release, { recursive: true, force: true }); mkdirSync(release, { recursive: true });
  const exe = join(release, 'Haus.exe');
  writeFileSync(exe, buf);
  const done = inject(exe);
  const pe = peInfo(done);
  if (pe.machine !== 0x8664 || !pe.pe32plus) throw new Error('Haus.exe is not a 64-bit Windows program');
  if (pe.signatureSize) throw new Error('Haus.exe still carries a signature block');
  if (!done.includes(Buffer.from(RESOURCE, 'utf16le'))) throw new Error('Haus.exe has no NODE_SEA_BLOB resource name');
  say(`Haus.exe ${mb(done.length)}  x64 PE, fuse on, blob inside as resource ${RESOURCE}, ${stripped ? 'Node\'s signature removed' : 'had no signature'}; NOT code-signed`);

  // ---- 4. the folder the owner gets ----
  const start = readFileSync(join(ROOT, 'tools', 'start-here.txt'), 'utf8').replaceAll('{VERSION}', VERSION).replaceAll('{NODE}', nodeVersion)
    .replace(/\r?\n/g, '\r\n');
  writeFileSync(join(release, 'Start here.txt'), start);
  const zipName = `Haus-${VERSION}-win-x64.zip`;
  const zipped = zip([{ name: 'Haus.exe', data: done }, { name: 'Start here.txt', data: Buffer.from(start) }]);
  writeFileSync(join(release, zipName), zipped);
  writeFileSync(join(release, 'SHA256.txt'), `${sha256(done)}  Haus.exe\r\n${sha256(zipped)}  ${zipName}\r\n`);
  say(`zip      ${mb(zipped.length)}  ${join(release, zipName)}`);
  say(`sha256   Haus.exe ${sha256(done)}`);
}
say(`BUILT ${VERSION}`);

// ---------------------------------------------------------------------------------------------------------------
function peInfo(buf) {
  const at = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', 0, 2) !== 'MZ' || buf.toString('latin1', at, at + 4) !== 'PE\0\0') throw new Error('not a Windows program');
  const opt = at + 24, pe32plus = buf.readUInt16LE(opt) === 0x20b;
  const security = opt + (pe32plus ? 112 : 96) + 4 * 8;             // data directory 4: the certificate table (a file offset)
  return { machine: buf.readUInt16LE(at + 4), pe32plus, opt, security, signatureAt: buf.readUInt32LE(security), signatureSize: buf.readUInt32LE(security + 4) };
}
function stripSignature(buf) {
  const pe = peInfo(buf);
  if (!pe.signatureAt) return { buf, stripped: false };
  if (pe.signatureAt + pe.signatureSize < buf.length - 8 || pe.signatureAt > buf.length) throw new Error('the signature is not at the end of node.exe; not touching it');
  const out = Buffer.from(buf.subarray(0, pe.signatureAt));
  out.writeUInt32LE(0, pe.security); out.writeUInt32LE(0, pe.security + 4);
  out.writeUInt32LE(0, pe.opt + 64);                                // the header checksum: not checked for programs
  return { buf: out, stripped: true };
}

// A plain zip (deflate), enough for two files. No dependency.
function zip(files) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), packed = deflateRawSync(f.data, { level: 9 }), sum = crc32(f.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(sum, 14);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(f.data.length, 22); head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(time, 12); dir.writeUInt16LE(date, 14); dir.writeUInt32LE(sum, 16);
    dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(f.data.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(head, name, packed); central.push(dir, name);
    offset += 30 + name.length + packed.length;
  }
  const dirSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// Runs the injected program as a person and an AI app would, with its own data folder and a spare port.
async function selfTest(exe) {
  const home = mkdtempSync(join(tmpdir(), 'haus-exe-'));
  const env = { ...process.env, HAUS_HOME: home, HAUS_PORT: String(TEST_PORT) };
  delete env.HAUS_ASSETS;
  const cwd = home;                                                  // away from the repo: no loose files to lean on
  const ver = execFileSync(exe, ['--version'], { env, cwd, encoding: 'utf8' }).trim();
  if (ver !== `Haus ${VERSION}`) throw new Error(`--version printed "${ver}"`);
  const B = `http://127.0.0.1:${TEST_PORT}`;
  const server = spawn(exe, ['--no-open'], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; server.stdout.on('data', d => { out += d; }); server.stderr.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 50 && !out.includes('Your Home is open'); i++) await new Promise(r => setTimeout(r, 100));
    if (!out.includes(`Your Home is open at ${B}/`)) throw new Error(`the service did not start: ${out}`);
    for (const [path, name] of Object.entries(ASSETS)) {
      const r = await fetch(B + path);
      if (r.status !== 200 || (await r.text()) !== readFileSync(join(ROOT, name), 'utf8')) throw new Error(`${path} is not ${name} (${r.status})`);
    }
    const page = await fetch(B + '/');
    const cookie = String(page.headers.get('set-cookie')).split(';')[0];
    const room = await (await fetch(B + '/api/room', { headers: { cookie } })).json();
    const entry = room.connect.desktop.mcpServers.haus;
    if (room.version !== VERSION || entry.command !== exe || entry.args.join(' ') !== '--mcp') throw new Error(`/api/room: ${JSON.stringify(room.connect)}`);
    // the MCP handshake, started the way the Connect tab tells an AI app to start it
    const tool = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
    const answers = new Map();
    createInterface({ input: tool.stdout }).on('line', l => { const m = JSON.parse(l); answers.get(m.id)?.(m); });
    let id = 0;
    const ask = (method, params) => new Promise((resolve, reject) => {
      const n = ++id; const t = setTimeout(() => reject(new Error(`the tool gave no answer to ${method}`)), 15000);
      answers.set(n, m => { clearTimeout(t); resolve(m.result ?? m); });
      tool.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '0' } });
    const tools = (await ask('tools/list')).tools.map(t => t.name);
    const posted = await ask('tools/call', { name: 'haus_post', arguments: { text: 'Hello from the built Haus.' } });
    const read = await ask('tools/call', { name: 'haus_read_room', arguments: {} });
    const diag = await ask('tools/call', { name: 'haus_diagnostics', arguments: {} });
    tool.stdin.end();
    const seen = await (await fetch(B + '/api/room', { headers: { cookie } })).json();
    if (init.serverInfo?.version !== VERSION.slice(1) || tools.length !== 7 || posted.content[0].text !== 'posted #1'
      || !/#1 Claude \(AI\): Hello from the built Haus\./.test(read.content[0].text) || !/Haus\.exe/.test(diag.content[0].text)
      || seen.messages[0]?.text !== 'Hello from the built Haus.' || seen.ai?.who !== 'Claude') throw new Error(`MCP check failed: ${JSON.stringify({ init, tools, posted, read })}`);
    say(`run      ok: --version, service on :${TEST_PORT}, ${Object.keys(ASSETS).length} embedded pages byte-for-byte, MCP initialize + tools/list (${tools.length}) + haus_post + haus_read_room`);
  } finally {
    server.kill();
    rmSync(home, { recursive: true, force: true });
  }
}
