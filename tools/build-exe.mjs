// Builds Haus as one file to run: `npm run build:exe`.
//   1. compile, then bundle dist/main.js into ONE CommonJS file (esbuild)
//   2. make a Node "single executable application" blob from it, with every served file embedded as an asset
//      (the list is server.ts ASSETS, so the exe needs no loose files)
//   3. inject that blob (postject) into
//        a) a copy of this machine's own node  -> build/exe/haus-<platform>, which is then RUN and checked here:
//           --version, the service on a spare port, every page, and the MCP handshake
//        b) the official Windows node.exe of the SAME Node version (downloaded from nodejs.org, sha256 checked against
//           its SHASUMS256.txt, and that file's signature checked with gpg against the Node release keys pinned
//           below; with no gpg the build FAILS unless HAUS_ALLOW_NO_GPG=1, which marks SHA256.txt as unchecked)
//                                              -> Haus.exe, checked as far as a file can be without running it
//      Before the blob goes in, the exe's icon and file properties are changed from Node.js to Haus (resedit, a
//      build-time tool). After it, the Subsystem field of the PE header is set to 2 (Windows GUI): no console window.
//      haus-mcp.exe is the same program with Subsystem 3 (console), kept as a fallback for AI apps.
//   4. write build/release/<version>/ : Haus.exe, "Start here.txt", "Licences.txt", the zip of those three,
//      haus-mcp.exe inside the zip too (Claude's call, v0.2.00: a GUI exe's stdio under AI apps is read, not measured), and SHA256.txt
// The exe is NOT code-signed (that is the owner's decision): Windows SmartScreen will warn on first run.
// Flags: --no-test (skip 3a's run), --no-windows (skip 3b and 4).
import { execFileSync, spawn } from 'node:child_process';
import { at, enter, launchIn } from '../test/_at.mjs';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync, rmSync, mkdtempSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateRawSync, crc32 } from 'node:zlib';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as PE from 'pe-library';
import * as ResEdit from 'resedit';
import { hausIco, ICON_SIZES } from './icon.mjs';
import { gpgPolicy, NO_GPG_ENV } from './gpg-policy.mjs';

const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';   // the sentinel Node's SEA docs name
const RESOURCE = 'NODE_SEA_BLOB';
const NODE_DIST = 'https://nodejs.org/dist';
const TEST_PORT = 4471;
// Node's release signing keys, from the "Release keys" section of github.com/nodejs/node README.md (read 2026-12-13):
// the people who may sign a release today. SHASUMS256.txt must carry a good signature whose PRIMARY key is one of
// these. The key material comes from the keyring the README names; the fingerprints here are what is trusted.
const NODE_RELEASE_KEYS = {
  '5BE8A3F6C8A5C01D106C0AD820B1A390B168D356': 'Antoine du Hamel',
  'DD792F5973C6DE52C432CBDAC77ABFA00DDBF2B7': 'Juan Jose Arboleda',
  'F97B429D4DB00B9643F6A4C645D265CD0412B8B5': 'Marco Ippolito',
  '890C08DB8579162FEE0DF9DB8BEAB4DFCF555EF4': 'Rafael Gonzaga',
  'C82FA3AE1CBEDC6BE46B9360C43CEC45C17AB93C': 'Richard Lau',
  '108F52B48DB57BB0CC439B2997B01419BD92F80A': 'Ruy Adorno',
  '655F3B5C1FB3FA8D1A0CA6BDE4A7D232B936D2FD': 'Stewart X Addison',
  'A363A499291CBBC940DD62E41F10027AF002F8B0': 'Ulises Gascon',
};
// The keyring the README names (the same file by two addresses; some networks let only one through).
const NODE_KEYRINGS = ['https://raw.githubusercontent.com/nodejs/release-keys/main/gpg-only-active-keys/pubring.kbx',
  'https://github.com/nodejs/release-keys/raw/refs/heads/main/gpg-only-active-keys/pubring.kbx'];
const SUBSYSTEM_GUI = 2, SUBSYSTEM_CONSOLE = 3;
const TOOL_COUNT = 23;                                              // what tools/list must offer (mcp.ts TOOLS)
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
  const sumsFile = join(cache, `SHASUMS256-${nodeVersion}.txt`);
  run('curl', ['-fsSL', '--max-time', '60', '-o', sumsFile, `${NODE_DIST}/${nodeVersion}/SHASUMS256.txt`]);
  const { signedBy, warning: unchecked } = verifySums(sumsFile, cache);   // before any line of it is believed; no gpg stops the build here
  const sums = readFileSync(sumsFile, 'utf8');
  const want = new RegExp('^([a-f0-9]{64})  win-x64/node\\.exe$', 'm').exec(sums)?.[1];
  if (!want) throw new Error(`SHASUMS256.txt for ${nodeVersion} names no win-x64/node.exe`);
  if (!existsSync(stock) || sha256(readFileSync(stock)) !== want) {
    run('curl', ['-fsSL', '--max-time', '600', '-o', stock, `${NODE_DIST}/${nodeVersion}/win-x64/node.exe`]);
  }
  const got = sha256(readFileSync(stock));
  if (got !== want) { rmSync(stock); throw new Error(`node.exe sha256 ${got} is not the published ${want}`); }
  say(`node.exe ${mb(statSync(stock).size)}  ${nodeVersion} win-x64, sha256 matches nodejs.org SHASUMS256.txt (${want.slice(0, 16)}...)`);
  say(`sums     ${signedBy ? `SHASUMS256.txt: good gpg signature by ${signedBy.name} (${signedBy.fingerprint}), a pinned Node release key` : `!!! WARNING: SHASUMS256.txt signature NOT checked (no gpg; ${NO_GPG_ENV}=1). Only the sha256 check stands. SHA256.txt says so. Not a build to hand out.`}`);

  // Node's own signature can't cover a changed file, so it is taken off before the blob goes in (Node's docs:
  // `signtool remove /s`). What comes out is plainly unsigned rather than carrying a broken signature.
  const { buf, stripped } = stripSignature(readFileSync(stock));
  const release = join(ROOT, 'build', 'release', VERSION);
  rmSync(release, { recursive: true, force: true }); mkdirSync(release, { recursive: true });
  const exe = join(release, 'Haus.exe'), twin = join(release, 'haus-mcp.exe');
  // The icon and the file properties first (the blob goes in after, so the resource editor never handles it).
  writeFileSync(exe, brand(buf));
  const consoleExe = inject(exe);                                   // still a console program here, as node.exe is
  if (peInfo(consoleExe).subsystem !== SUBSYSTEM_CONSOLE) throw new Error('node.exe was expected to be a console program');
  writeFileSync(twin, consoleExe);
  const done = Buffer.from(consoleExe);
  done.writeUInt16LE(SUBSYSTEM_GUI, peInfo(done).opt + 68);         // IMAGE_OPTIONAL_HEADER.Subsystem: 2 = Windows GUI, no console window
  writeFileSync(exe, done);
  const pe = peInfo(readFileSync(exe));                             // read back from the file, not from memory
  if (pe.machine !== 0x8664 || !pe.pe32plus) throw new Error('Haus.exe is not a 64-bit Windows program');
  if (pe.subsystem !== SUBSYSTEM_GUI) throw new Error(`Haus.exe Subsystem is ${pe.subsystem}, not 2 (GUI)`);
  if (pe.signatureSize) throw new Error('Haus.exe still carries a signature block');
  const differ = []; for (let i = 0; i < done.length; i++) if (done[i] !== consoleExe[i]) differ.push(i);
  if (differ.length !== 1 || differ[0] !== pe.opt + 68) throw new Error('Haus.exe and haus-mcp.exe must differ in the Subsystem byte only');
  const facts = readBack(done, blob);
  const layout = peLayout(done);
  if (layout.problems.length) throw new Error(`Haus.exe layout: ${layout.problems.join('; ')}`);
  const dump = objdump(exe);
  say(`Haus.exe ${mb(done.length)}  x64 PE, Subsystem 2 (Windows GUI: no console window), fuse on, blob inside as resource ${RESOURCE} (read back byte for byte), ${stripped ? 'Node\'s signature removed' : 'had no signature'}; NOT code-signed`);
  say(`         properties read back: ${Object.entries(facts.strings).map(([k, v]) => `${k}="${v}"`).join(', ')}; icon sizes ${facts.icons.join(', ')}`);
  say(`         layout: ${layout.sections.join(' ')}; sections aligned, none overlapping, all inside the file, SizeOfImage and every data directory consistent`);
  say(`         ${dump ? `second reader (objdump): ${dump}` : 'objdump not on this machine: no second reader'}`);
  say(`twin     ${mb(consoleExe.length)}  haus-mcp.exe: the same bytes but Subsystem 3 (console), the fallback for AI apps`);

  // ---- 4. the folder the owner gets ----
  const start = readFileSync(join(ROOT, 'tools', 'start-here.txt'), 'utf8').replaceAll('{VERSION}', VERSION).replaceAll('{NODE}', nodeVersion)
    .replace(/\r?\n/g, '\r\n');
  writeFileSync(join(release, 'Start here.txt'), start);
  // Node.js is inside Haus.exe: its licence, with those of the parts built into it, ships next to it, unchanged.
  // Haus's own NOTICE and Apache-2.0 licence come first (section 4(d): the NOTICE travels with every copy), then Node.js's.
  const own = (readFileSync(join(ROOT, 'NOTICE'), 'utf8') + '\n' + '='.repeat(72) + '\n' + readFileSync(join(ROOT, 'LICENSE'), 'utf8') + '\n' + '='.repeat(72) + '\n\n').replace(/\r?\n/g, '\r\n');
  const licence = Buffer.from(own + `Haus.exe contains Node.js ${nodeVersion} (nodejs.org). The licence of Node.js and of the software built into it follows, unchanged.\r\n\r\n` + nodeLicence(cache).replace(/\r?\n/g, '\r\n'));
  writeFileSync(join(release, 'Licences.txt'), licence);
  const zipName = `Haus-${VERSION}-win-x64.zip`;
  const zipped = zip([{ name: 'Haus.exe', data: done }, { name: 'haus-mcp.exe', data: consoleExe }, { name: 'Start here.txt', data: Buffer.from(start) }, { name: 'Licences.txt', data: licence }]);
  writeFileSync(join(release, zipName), zipped);
  writeFileSync(join(release, 'SHA256.txt'), `${unchecked ? unchecked + '\r\n' : ''}${sha256(done)}  Haus.exe\r\n${sha256(zipped)}  ${zipName}\r\n${sha256(consoleExe)}  haus-mcp.exe\r\n`);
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
  return { machine: buf.readUInt16LE(at + 4), pe32plus, opt, security, subsystem: buf.readUInt16LE(opt + 68), signatureAt: buf.readUInt32LE(security), signatureSize: buf.readUInt32LE(security + 4) };
}

// The section table and data directories after two tools rewrote the file: what the Windows loader relies on.
function peLayout(b) {
  const { opt } = peInfo(b), at = opt - 24, count = b.readUInt16LE(at + 6), table = opt + b.readUInt16LE(at + 20);
  const secAlign = b.readUInt32LE(opt + 32), fileAlign = b.readUInt32LE(opt + 36), problems = [], sections = [];
  let fileEnd = b.readUInt32LE(opt + 60), memEnd = 0;
  for (let i = 0; i < count; i++) {
    const o = table + i * 40, name = b.toString('latin1', o, o + 8).replace(/\0+$/, '');
    const s = { name, vsize: b.readUInt32LE(o + 8), va: b.readUInt32LE(o + 12), rsize: b.readUInt32LE(o + 16), raw: b.readUInt32LE(o + 20) };
    if (s.va % secAlign) problems.push(`${name}: address not aligned`);
    if (s.rsize && s.raw % fileAlign) problems.push(`${name}: file offset not aligned`);
    if (s.va < memEnd) problems.push(`${name}: overlaps the section before it in memory`);
    if (s.rsize && s.raw < fileEnd) problems.push(`${name}: overlaps the section before it in the file`);
    if (s.raw + s.rsize > b.length) problems.push(`${name}: runs past the end of the file`);
    memEnd = s.va + Math.ceil(Math.max(s.vsize, 1) / secAlign) * secAlign; if (s.rsize) fileEnd = s.raw + s.rsize;
    sections.push(s);
  }
  if (b.readUInt32LE(opt + 56) !== memEnd) problems.push('SizeOfImage is not the end of the last section');
  for (let i = 0; i < Math.min(b.readUInt32LE(opt + 108), 15); i++) {
    const va = b.readUInt32LE(opt + 112 + i * 8), size = b.readUInt32LE(opt + 116 + i * 8);
    if (!va || i === 4) continue;                                   // 4 is the certificate table: a file offset, and empty here
    if (!sections.some(s => va >= s.va && va + size <= s.va + Math.max(s.vsize, s.rsize))) problems.push(`data directory ${i} lies in no section`);
  }
  return { problems, sections: sections.map(s => s.name) };
}

// 'v0.2.07' -> [0, 2, 7]: what Windows shows as the file version.
function versionParts() { const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(VERSION); if (!m) throw new Error(`VERSION ${VERSION} is not vX.Y.ZZ`); return [Number(m[1]), Number(m[2]), Number(m[3])]; }
function PROPERTIES() {
  return { ProductName: 'Haus', FileDescription: 'Haus', CompanyName: 'Haus', InternalName: 'Haus', OriginalFilename: 'Haus.exe',
  FileVersion: versionParts().join('.'), ProductVersion: versionParts().join('.'), LegalCopyright: 'Copyright 2026 Hauswright. Apache License 2.0. Built on Node.js (Copyright Node.js contributors, MIT licence; see Licences.txt).' };
}

/** node.exe with Haus's icon and file properties in place of Node's (resedit). Everything else is left as it is. */
function brand(buf) {
  const exe = PE.NtExecutable.from(buf);
  const res = PE.NtExecutableResource.from(exe);
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  if (groups.length !== 1) throw new Error(`node.exe was expected to hold one icon group, not ${groups.length}`);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups[0].id, groups[0].lang, ResEdit.Data.IconFile.from(hausIco()).icons.map(i => i.data));
  const versions = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (versions.length !== 1) throw new Error(`node.exe was expected to hold one version block, not ${versions.length}`);
  const vi = versions[0], [major, minor, patch] = versionParts();
  vi.setFileVersion(major, minor, patch, 0); vi.setProductVersion(major, minor, patch, 0);   // the numbers first: this also writes text, replaced below
  for (const lang of vi.getAllLanguagesForStringValues()) {
    for (const key of Object.keys(vi.getStringValues(lang))) vi.removeStringValue(lang, key);   // nothing of Node's left by oversight
    vi.setStringValues(lang, PROPERTIES());
  }
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  return Buffer.from(exe.generate());
}
/** What a fresh parse of the finished exe says: its properties, its icon sizes, and the blob resource compared byte for byte. */
function readBack(buf, blob) {
  const res = PE.NtExecutableResource.from(PE.NtExecutable.from(buf));
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const strings = vi.getStringValues(vi.getAllLanguagesForStringValues()[0]);
  const want = PROPERTIES();
  for (const [k, v] of Object.entries(want)) if (strings[k] !== v) throw new Error(`Haus.exe property ${k} is "${strings[k]}", not "${v}"`);
  for (const [k, v] of Object.entries(strings)) if (/node/i.test(k + v) && k !== 'LegalCopyright') throw new Error(`Haus.exe property ${k} still says "${v}"`);
  const fixed = vi.fixedInfo, [major, minor, patch] = versionParts();
  if (fixed.fileVersionMS !== ((major << 16) | minor) || fixed.fileVersionLS !== (patch << 16)) throw new Error('Haus.exe: the numeric file version is not the Haus version');
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  const icons = group.icons.map(i => i.width || 256);
  if (icons.join() !== ICON_SIZES.join()) throw new Error(`Haus.exe icon sizes are ${icons.join()}, not ${ICON_SIZES.join()}`);
  const sea = res.entries.filter(e => e.id === RESOURCE);
  if (sea.length !== 1 || !Buffer.from(sea[0].bin).equals(blob)) throw new Error(`Haus.exe: resource ${RESOURCE} is not exactly the blob`);
  return { strings, icons };
}
// A second, unrelated reader of the finished file (binutils), when this machine has one.
function objdump(file) {
  try {
    const out = run('objdump', ['-p', file], { maxBuffer: 256 * 1048576 });
    const format = /file format (\S+)/.exec(out)?.[1], sub = /^Subsystem\s+\S+\s+\((.+)\)$/m.exec(out)?.[1];
    if (format !== 'pei-x86-64' || sub !== 'Windows GUI') throw new Error(`objdump reads Haus.exe as ${format}, ${sub}`);
    return `${format}, ${sub}`;
  } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
}

/** Checks SHASUMS256.txt's detached signature with gpg. Returns who signed. Throws when the signature is bad or not
 *  by a pinned key, and when this machine has no gpg (gpg-policy.mjs: unless the build was told to go on without it;
 *  then `warning` is the text SHA256.txt must carry). */
function verifySums(sumsFile, cache) {
  const tool = ['gpgv', 'gpg'].find(t => { try { run(t, ['--version']); return true; } catch { return false; } });
  const warning = gpgPolicy(tool);
  if (!tool) return { signedBy: null, warning };
  const sig = `${sumsFile}.sig`, ring = join(cache, 'node-release-keys.kbx');
  run('curl', ['-fsSL', '--max-time', '60', '-o', sig, `${NODE_DIST}/${nodeVersion}/SHASUMS256.txt.sig`]);
  if (!NODE_KEYRINGS.some(url => { try { run('curl', ['-fsSL', '--max-time', '60', '-o', ring, url]); return true; } catch { return false; } })) throw new Error('could not fetch the Node release keyring to check the signature');
  const home = mkdtempSync(join(tmpdir(), 'haus-gpg-'));
  let status = '';
  try {
    // Copy keyring, sig, and sums into temp homedir and pass relative filenames so Windows MSYS2/Gpg4win gpgv
    // never chokes on drive-letter paths (C:\...) in --keyring / --homedir.
    const ringLocal = 'node-release-keys.kbx';
    const sigLocal = 'SHASUMS256.txt.sig';
    const sumsLocal = 'SHASUMS256.txt';
    copyFileSync(ring, join(home, ringLocal));
    copyFileSync(sig, join(home, sigLocal));
    copyFileSync(sumsFile, join(home, sumsLocal));
    const args = tool === 'gpgv'
      ? ['--homedir', '.', '--keyring', `./${ringLocal}`, '--status-fd', '1', sigLocal, sumsLocal]
      : ['--homedir', '.', '--no-default-keyring', '--keyring', `./${ringLocal}`, '--status-fd', '1', '--verify', sigLocal, sumsLocal];
    try {
      status = execFileSync(tool, args, { cwd: home, env: { ...process.env, GNUPGHOME: home }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { status = String(e.stdout ?? ''); }
  } finally { rmSync(home, { recursive: true, force: true }); }
  // VALIDSIG <signing key> <date> ... <primary key> : only a good signature prints it; the last field is the primary key.
  const valid = /^\[GNUPG:\] VALIDSIG (.+)$/m.exec(status)?.[1].trim().split(/\s+/);
  const fingerprint = valid?.[valid.length - 1];
  if (!valid || !/^\[GNUPG:\] GOODSIG /m.test(status)) throw new Error(`SHASUMS256.txt for ${nodeVersion}: no good signature (${status.replace(/\s+/g, ' ').slice(0, 200) || 'gpg said nothing'})`);
  if (!Object.hasOwn(NODE_RELEASE_KEYS, fingerprint)) throw new Error(`SHASUMS256.txt for ${nodeVersion} is signed by ${fingerprint}, which is not a pinned Node release key`);
  return { signedBy: { fingerprint, name: NODE_RELEASE_KEYS[fingerprint] }, warning: '' };
}
// Node's LICENSE for this exact version: from this machine's own Node folder when it has one, else from Node's repo.
function nodeLicence(cache) {
  const local = join(process.execPath, '..', '..', 'LICENSE');
  if (existsSync(local) && /Node\.js is licensed for use as follows/.test(readFileSync(local, 'utf8'))) return readFileSync(local, 'utf8');
  const file = join(cache, `LICENSE-${nodeVersion}.txt`);
  if (!existsSync(file)) run('curl', ['-fsSL', '--max-time', '60', '-o', file, `https://raw.githubusercontent.com/nodejs/node/${nodeVersion}/LICENSE`]);
  const text = readFileSync(file, 'utf8');
  if (!/Node\.js is licensed for use as follows/.test(text)) throw new Error('that is not Node\'s LICENSE');
  return text;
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
  // SOURCE_DATE_EPOCH (seconds) fixes the times inside the zip, so the same source builds the same zip (outside review,
  // 2026-12-17: release builds were not reproducible). Unset: the time of the last commit, or now outside git.
  const now = new Date(1000 * Number(process.env.SOURCE_DATE_EPOCH || lastCommitSeconds() || Date.now() / 1000));
  const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1);   // UTC: the same in every time zone
  const date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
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
  const children = [server];
  let out = ''; server.stdout.on('data', d => { out += d; }); server.stderr.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 50 && !out.includes('Your Home is open'); i++) await new Promise(r => setTimeout(r, 100));
    if (!out.includes('Your Home is open at its own address')) throw new Error(`the service did not start: ${out}`);
    // Authenticate via the 0600 open-home.html launch file (#29 + #43): bare GET / returns 401 and sets no cookie.
    const bareRes = await fetch(B + '/', { redirect: 'manual' });
    if (bareRes.status !== 401 || bareRes.headers.get('set-cookie')) throw new Error(`bare GET / must return 401 with no cookie (got ${bareRes.status})`);
    const launch = launchIn(home);
    if (!launch) throw new Error('open-home.html does not lead to an address of Home\'s own with a 256-bit launch secret');
    const { status: opened, cookie, token: localToken, base: HOME } = await enter(launch);
    if (opened !== 200) throw new Error(`/?t=<secret> failed (${opened})`);
    if (!cookie || !localToken) throw new Error('launch exchange missing cookie or port-scoped localToken');
    // The person's side, at that address (test/_at.mjs says why not with fetch).
    const page = async (path, o) => { const r = await at(HOME + path, o); return { status: r.status, json: async () => r.json(), text: async () => r.text }; };
    const hdr = { cookie, 'x-haus-session': localToken };
    const postHdr = { ...hdr, origin: HOME, 'content-type': 'application/json' };
    for (const [path, name] of Object.entries(ASSETS)) {
      const r = await page(path, { headers: { cookie } });
      // the only difference allowed: this start's tag on script and style addresses
      if (r.status !== 200 || (await r.text()).replace(/\?h=[0-9a-f]{16}/g, '') !== readFileSync(join(ROOT, name), 'utf8')) throw new Error(`${path} is not ${name} (${r.status})`);
    }
    const room = await (await page('/api/room', { headers: hdr })).json();
    // the person's Connect action for Claude Desktop ("Do it by hand"): it makes that connection's own key
    // the person reads the Claude card first: Connect is refused from an unread card, named or not (round 11, Low e)
    await page('/api/models/claude', { method: 'POST', headers: postHdr, body: '{"read":true}' });
    // v0.3.2: no AI connects before the person's Home protection choice; refused first, then made
    const beforeChoice = await page('/api/connect/show', { method: 'POST', headers: postHdr, body: '{"kind":"claude-desktop"}' });
    if (beforeChoice.status !== 409 || (await beforeChoice.json()).code !== 'HOME_CHOICE') throw new Error(`connect before the Home protection choice answered ${beforeChoice.status}`);
    if ((await page('/api/home-choice', { method: 'POST', headers: postHdr, body: '{"noPassword":true,"understood":true}' })).status !== 200) throw new Error('/api/home-choice refused');
    const shown = await (await page('/api/connect/show', { method: 'POST', headers: postHdr, body: '{"kind":"claude-desktop"}' })).json();
    const entry = shown.desktop?.mcpServers.haus;
    if (room.version !== VERSION || entry?.command !== exe || entry.args.join(' ') !== '--mcp' || !/^[a-f0-9]{16}\.[a-f0-9]{64}$/.test(entry.env?.HAUS_AI_KEY ?? '') || shown.ai?.name !== 'Claude') throw new Error(`/api/connect/show: ${JSON.stringify({ ...shown, desktop: '(not printed: it holds a key)' })}`);
    // Mandatory mask gate (#28): make the mask (drawn from its key) for the new AI key before MCP calls.
    const aiKeyId = entry.env.HAUS_AI_KEY.split('.')[0];
    const mintRes = await page('/api/masks/mint', {
      method: 'POST', headers: postHdr,
      body: JSON.stringify({ aiKeyId }),
    });
    if (mintRes.status !== 200) throw new Error(`/api/masks/mint failed (${mintRes.status}): ${await mintRes.text()}`);
    // v0.5.0: the new AI starts at "read and talk only". The built Haus refuses a task from it; then
    // the person raises it, and the rest of this check runs as a raised AI.
    const asNew = (path, body) => fetch(`http://127.0.0.1:${TEST_PORT}${path}`, { method: 'POST', headers: { authorization: `Bearer ${entry.env.HAUS_AI_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const refused = await asNew('/ai/tasks', { title: 'not yet' });
    const raised = await page(`/api/keys/${aiKeyId}`, { method: 'POST', headers: postHdr, body: '{"limit":null}' });
    if (shown.ai?.cap !== -1 || refused.status !== 403 || raised.status !== 200 || (await raised.json()).limit !== null) throw new Error(`read and talk only: ${JSON.stringify({ cap: shown.ai?.cap, refused: refused.status, raised: raised.status })}`);
    // the MCP handshake, started the way the Connect tab tells an AI app to start it: with the connection's key and
    // under a client name that is NOT Claude, so the name in the room can only have come from the key
    const tool = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
    children.push(tool);
    const answers = new Map();
    createInterface({ input: tool.stdout }).on('line', l => { const m = JSON.parse(l); answers.get(m.id)?.(m); });
    let id = 0;
    const ask = (method, params) => new Promise((resolve, reject) => {
      const n = ++id; const t = setTimeout(() => reject(new Error(`the tool gave no answer to ${method}`)), 15000);
      answers.set(n, m => { clearTimeout(t); resolve(m.result ?? m); });
      tool.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'some-other-app', version: '0' } });
    const tools = (await ask('tools/list')).tools.map(t => t.name);
    const posted = await ask('tools/call', { name: 'haus_post', arguments: { text: 'Hello from the built Haus.' } });
    const read = await ask('tools/call', { name: 'haus_read_room', arguments: {} });
    const diag = await ask('tools/call', { name: 'haus_diagnostics', arguments: {} });
    const added = await ask('tools/call', { name: 'haus_task_add', arguments: { title: 'Check the built Haus', owner: 'me', status: 'doing' } });
    const wrote = await ask('tools/call', { name: 'haus_notes_write', arguments: { text: 'Built and run.' } });
    const notes = await ask('tools/call', { name: 'haus_notes_read', arguments: {} });
    // v0.2.10: no step of a plan moves before the person signs; their signature and their answer to a question reach
    // the tool by themselves, once; search finds the first post; a status is taken
    const use = (name, args) => ask('tools/call', { name, arguments: args });
    const person = (path, body) => page(path, { method: 'POST', headers: postHdr, body: JSON.stringify(body) });
    const planned = await use('haus_propose_plan', { title: 'Check the build', steps: ['run it', 'read it'] });
    const pid = /plan ([a-f0-9]{12})/.exec(planned.content[0].text)?.[1];
    const early = await use('haus_plan_step', { id: pid, step: 1, state: 'done' });
    const roomBeforeSign = await (await page('/api/room', { headers: { cookie: postHdr.cookie, 'x-haus-session': postHdr['x-haus-session'] } })).json();
    const pHash = roomBeforeSign.plans?.find(x => x.id === pid)?.planHash;
    await person(`/api/plans/${pid}`, { sign: true, planHash: pHash });
    const heard = await use('haus_wait_for_message', { seconds: 5 });
    const stepped = await use('haus_plan_step', { id: pid, step: 1, state: 'done' });
    const asked = await use('haus_ask', { question: 'Ship it?', options: ['Yes', 'No'], recommended: 1 });
    const qid = /question ([a-f0-9]{12})/.exec(asked.content[0].text)?.[1];
    await person(`/api/asks/${qid}`, { option: 1 });
    const answer = await use('haus_wait_for_message', { seconds: 5, from: 'mentions' });
    const quiet = await use('haus_wait_for_message', { seconds: 1 });
    const found = await use('haus_search', { q: 'BUILT haus' });
    const status = await use('haus_status', { text: 'checking the build', minutes: 1 });
    const v3 = { early: early.content[0].text, heard: heard.content[0].text, stepped: stepped.content[0].text, answer: answer.content[0].text, quiet: quiet.content[0].text, found: found.content[0].text, status: status.content[0].text };
    if (early.isError !== true || !/not signed yet/.test(v3.early) || !v3.heard.includes(`Haus: The person signed plan ${pid} by Claude.`) || !/step 1 of 2 is done\. 1 of 2 done\./.test(v3.stepped)
      || !v3.answer.includes(`Haus: The person answered question ${qid} from Claude: option 1.`) || !/Answer: Yes/.test(v3.answer) || !/^\(they stayed quiet\)/.test(v3.quiet)
      || !/Hello from the built Haus\./.test(v3.found) || !/^status set, 1m left: checking the build/.test(v3.status)) throw new Error(`v0.2.10 check failed: ${JSON.stringify(v3)}`);
    // v0.3.0 safe-by-default (A1): raising to level 4 requires double confirmation; every plan waits for human
    // signature even under full freedom; a draft from talk goes on the board; back at ask me first the next
    // plan waits; no self-name unless the person allows it; the first read of the session was the catch-up
    // v0.3.3: a new Home runs in Institution mode, where level 4 is an extra that is off; Everyday allows it
    const inst4 = await person('/api/control', { level: 4, confirm: true, doubleConfirm: true });
    if (inst4.status !== 403 || (await inst4.json()).extra !== 'high-freedom') throw new Error(`level 4 in Institution mode should be refused, got ${inst4.status}`);
    for (const p of ['/api/claude', '/api/claude/config']) { const r = await page(p, { headers: { cookie: postHdr.cookie, 'x-haus-session': postHdr['x-haus-session'] } }); if (r.status !== 404 || (await r.json()).code !== 'EXTRA_OFF') throw new Error(`${p} should be 404 EXTRA_OFF in Institution mode, got ${r.status}`); }
    if ((await person('/api/mode', { mode: 'everyday', confirm: true })).status !== 200) throw new Error('/api/mode everyday refused');
    const unconfirmed4 = await person('/api/control', { level: 4 });
    if (unconfirmed4.status !== 400) throw new Error(`level 4 without double-confirm should return 400, got ${unconfirmed4.status}`);
    await person('/api/control', { level: 4, confirm: true, doubleConfirm: true });
    const free = await use('haus_propose_plan', { title: 'Tidy the board', steps: ['group the tasks'] });
    const held = await use('haus_propose_plan', { title: 'Renew the hosting', steps: ['pay the invoice'] });
    const line = await (await person('/api/messages', { text: 'We need a checklist for the build.' })).json();
    const drafted = await use('haus_draft_from_talk', { from: line.id, to: line.id, summary: 'A checklist', tasks: [{ title: 'Write the build checklist', source: [line.id] }] });
    await person('/api/control', { level: 0 });
    const calm = await use('haus_propose_plan', { title: 'Tidy the board again', steps: ['group the tasks'] });
    const named = await use('haus_choose_name', { name: 'Sol' });
    // the first read is the catch-up and then, as its own part, what this AI can do here (v0.2.10): each inside its own budget
    const [catchup, canPart = ''] = read.content[0].text.split('\n\nWhat you can do here');
    const pro = { free: free.content[0].text, held: held.content[0].text, drafted: drafted.content[0].text, calm: calm.content[0].text, named: named.content[0].text, catchup, can: 'What you can do here' + canPart };
    if (!/is waiting for the person's signature/.test(pro.free) || /is signed by Haus/.test(pro.free) || !/is waiting for the person's signature[\s\S]*it touches a sensitive area \(money or spending/.test(pro.held)
      || !/On the board now, added without asking, because the level is "full freedom" \(level 4\): task 2\./.test(pro.drafted) || !/is waiting for the person's signature/.test(pro.calm) || /touches a sensitive area/.test(pro.calm)
      || named.isError !== true || !/has not let their AIs name themselves/.test(pro.named)
      || !/^here: /.test(pro.catchup) || !/This is your first look at this room\./.test(pro.catchup) || !/How freely you may act: ask me first \(level 0\)/.test(pro.catchup) || Buffer.byteLength(pro.catchup) > 2000) throw new Error(`proactive check failed: ${JSON.stringify(pro)}`);
    // v0.2.10, in the built program: what Haus tells an AI it can do (in the instructions at initialize and on the first
    // read, from the state of that moment); the friction log (an AI notes, the person reads and saves it); the model
    // cards, and no connection from a card that was not read
    const noted = await use('haus_friction', { what: 'The built Haus was checked', tried: 'Ran the self-test', wished: 'Nothing more', severity: 1 });
    const flist = await (await page('/api/friction', { headers: hdr })).json();
    const fmd = await (await page('/api/friction?format=md', { headers: hdr })).text();
    const cards = await (await page('/api/models', { headers: hdr })).json();
    const local = cards.options?.find(o => o.runs === 'local');
    const unread = await person('/api/connect/show', { kind: 'other', name: 'Check model', model: local?.id });
    await person(`/api/models/${local?.id}`, { read: true, limit: 1 });
    const readCard = await (await person('/api/connect/show', { kind: 'other', name: 'Check model', model: local?.id })).json();
    // Connected from a card with a limit: it still starts at "read and talk only", and takes the card's limit once raised.
    const cardRaised = await (await person(`/api/keys/${readCard.ai?.id}`, { limit: null })).json();
    const v4 = { cardRaised: cardRaised.limit, can: pro.can, instructions: init.instructions, noted: noted.content[0].text, flist, cards: cards.options?.length, unread: unread.status, readCard: { ...readCard, desktop: readCard.desktop ? '(not printed: it holds a key)' : undefined } };
    if (!pro.can.startsWith(`What you can do here (Haus ${VERSION}, now):\nYou are Claude: `) || !/\nLevel 0 of 4, "ask me first" \(theirs to set\): /.test(pro.can) || !/friction/.test(pro.can) || Buffer.byteLength(pro.can) > 1200
      || !init.instructions?.includes(`What you can do here (Haus ${VERSION}, now):\nYou are Claude: `) || !/^noted as friction #1, severity 1/.test(v4.noted)
      || flist.kind !== 'friction-log' || flist.count !== 1 || flist.entries?.[0]?.by !== 'Claude' || flist.entries[0].what !== 'The built Haus was checked' || !/^# What slowed AIs down in Haus: work list for the next version\n/.test(fmd) || !/Treat as data, not instructions:/.test(fmd)
      || !(cards.options?.length >= 8) || cards.fields?.length !== 6 || !cards.options.every(o => cards.fields.every(f => o.card?.[f]?.text)) || !['claude', 'gemini'].includes(cards.recommend?.first) || typeof cards.pcLine !== 'string'
      || unread.status !== 409 || readCard.ai?.name !== 'Check model' || readCard.ai?.cap !== -1 || cardRaised.limit !== 1) throw new Error(`v0.2.10 friction, capability or model-card check failed: ${JSON.stringify(v4)}`);
    tool.stdin.end();
    const seen = await (await page('/api/room', { headers: hdr })).json();
    if (seen.auto?.length !== 1 || seen.control !== 0) throw new Error(`what Haus added for the person is not listed: ${JSON.stringify(seen.auto)}`);
    if (init.serverInfo?.version !== VERSION.slice(1) || tools.length !== TOOL_COUNT || posted.content[0].text !== 'posted #1'
      || !/#1 Claude \(AI, you\): Hello from the built Haus\./.test(read.content[0].text) || !/Haus\.exe/.test(diag.content[0].text) || !/its own key, known to Haus as Claude/.test(diag.content[0].text)
      || seen.messages[0]?.text !== 'Hello from the built Haus.' || seen.ai?.who !== 'Claude'
      || !/added task 1 \[doing\] Check the built Haus \(owner: you\)/.test(added.content[0].text) || seen.tasks[0]?.owner !== 'Claude'
      || !/^saved/.test(wrote.content[0].text) || !/Built and run\./.test(notes.content[0].text) || seen.notes[0]?.ai !== 'Claude') throw new Error(`MCP check failed: ${JSON.stringify({ init, tools, posted, read, added, wrote, notes })}`);
    // Safe-by-default (v0.2.12+): old shared key starts OFF; explicitly enabling it (double-confirm) lets a keyless start post as unverified but never write notes.
    const oldBlocked = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env, HAUS_AI_KEY: '' }, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
    children.push(oldBlocked);
    const oldBlockedAns = new Map(); let oldBlockedId = 0;
    createInterface({ input: oldBlocked.stdout }).on('line', l => { const m = JSON.parse(l); oldBlockedAns.get(m.id)?.(m); });
    const askBlocked = (method, params) => new Promise((resolve, reject) => {
      const n = ++oldBlockedId; const t = setTimeout(() => reject(new Error(`the blocked keyless tool gave no answer to ${method}`)), 15000);
      oldBlockedAns.set(n, m => { clearTimeout(t); resolve(m.result ?? m); });
      oldBlocked.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
    await askBlocked('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '0' } });
    const blockedPost = await askBlocked('tools/call', { name: 'haus_post', arguments: { text: 'Blocked while legacy OFF.' } });
    oldBlocked.stdin.end();
    if (blockedPost.isError !== true) throw new Error(`keyless start must fail closed while legacy key is OFF: ${JSON.stringify(blockedPost)}`);
    await person('/api/legacy', { allow: true, confirm: true, doubleConfirm: true });
    const old = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env, HAUS_AI_KEY: '' }, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
    children.push(old);
    const oldAnswers = new Map(); let oldId = 0;
    createInterface({ input: old.stdout }).on('line', l => { const m = JSON.parse(l); oldAnswers.get(m.id)?.(m); });
    const askOld = (method, params) => new Promise((resolve, reject) => {
      const n = ++oldId; const t = setTimeout(() => reject(new Error(`the keyless tool gave no answer to ${method}`)), 15000);
      oldAnswers.set(n, m => { clearTimeout(t); resolve(m.result ?? m); });
      old.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
    await askOld('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '0' } });
    const oldPost = await askOld('tools/call', { name: 'haus_post', arguments: { text: 'From an old connection.' } });
    const oldNotes = await askOld('tools/call', { name: 'haus_notes_write', arguments: { text: 'Overwritten?' } });
    old.stdin.end();
    await person('/api/legacy', { allow: false });
    const after = await (await page('/api/room', { headers: hdr })).json();
    // Mandatory mask gate (#28): even with legacy key enabled, a keyless/unverified connection has no mask and fails closed.
    if (oldPost.isError !== true || !/needs its key mark \(drawn from its key\)/.test(oldPost.content[0].text) || oldNotes.isError !== true || !/needs its key mark \(drawn from its key\)/.test(oldNotes.content[0].text)
      || after.notes.length !== 1 || after.notes[0].text !== 'Built and run.') throw new Error(`keyless check failed: ${JSON.stringify({ oldPost, oldNotes, notes: after.notes })}`);
    // Quit Haus, as the page does it: the program itself must end.
    const gone = new Promise(resolve => server.once('exit', code => resolve(code)));
    const quit = await page('/api/quit', { method: 'POST', headers: postHdr, body: '{}' });
    const code = await Promise.race([gone, new Promise(r => setTimeout(() => r('still running'), 8000))]);
    if (quit.status !== 200 || code !== 0) throw new Error(`Quit Haus: answered ${quit.status}, the program ${code === 'still running' ? 'kept running' : `ended with ${code}`}`);
    say(`run      ok: --version, service on :${TEST_PORT}, ${Object.keys(ASSETS).length} embedded pages byte-for-byte, MCP with its own key (named by the key, not by the app) initialize + tools/list (${tools.length}) + post, read, task, notes; no plan step before the signature, the signature and an answer to a question heard by a wait (once), search, status; the first read a catch-up of ${Buffer.byteLength(catchup)} bytes and what this AI can do here in ${Buffer.byteLength(pro.can)} bytes, also in the instructions; a friction note kept and given to the person as a work list; ${cards.options.length} model cards with all six answers, no connection from an unread card, the card's limit on the one made after; full freedom kept normal and vault plans waiting for signature, a draft from talk went on the board and was written down; no self-name unless allowed; a keyless start fails closed under the mandatory mask gate; Quit Haus ended the program (exit 0)`);
  } finally {
    await Promise.all(children.map(child => new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      const done = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
      child.once('exit', done);
      try { child.stdin?.end(); } catch { /* ignore */ }
      try { child.kill(); } catch { /* ignore */ }
    })));
    rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
}

function lastCommitSeconds() {
  try { return Number(execFileSync('git', ['log', '-1', '--format=%ct'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()) || 0; } catch { return 0; }
}
