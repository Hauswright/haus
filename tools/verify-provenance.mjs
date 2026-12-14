#!/usr/bin/env node
// Standalone public provenance verifier: `npm run verify:provenance [-- --pin <sha256>]`
// Recomputes every crew member's frozen Day-1 mask recipeHash, callsign, and crest,
// and verifies any signed Ed25519 release attestations under docs/attestations/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCrewRegistryJson, verifyAttestationsJson } from '../dist/provenance.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = join(ROOT, 'docs', 'CREW_KEYS.json');
const ATTEST_DIR = join(ROOT, 'docs', 'attestations');

const args = process.argv.slice(2);
const pinIdx = args.indexOf('--pin');
const expectedPin = pinIdx >= 0 ? args[pinIdx + 1] : undefined;

if (!existsSync(REGISTRY_PATH)) {
  console.error('FAIL: docs/CREW_KEYS.json not found');
  process.exit(1);
}

const rawRegistry = readFileSync(REGISTRY_PATH, 'utf8');
const regResult = verifyCrewRegistryJson(rawRegistry, expectedPin);
if (!regResult.ok || !regResult.registry) {
  console.error('FAIL: Crew registry verification failed:');
  for (const e of regResult.errors) console.error('  -', e);
  process.exit(1);
}

console.log(`OK   docs/CREW_KEYS.json (${regResult.verifiedMembers} founding crew records verified)`);
console.log(`SHA  ${regResult.registrySha256}${expectedPin ? ' (matched --pin)' : ' (internal consistency; pass --pin <sha256> to check an external trust root)'}`);
for (const m of regResult.registry.members) {
  const nick = m.nickname ? ` (${m.nickname})` : '';
  if (m.mask) {
    console.log(`     ${m.crest} ${m.name}${nick} · ${m.callsign} · ${m.mask.archetype}/${m.mask.material} · recipeHash=${m.mask.recipeHash.slice(0, 12)}...`);
  } else if (m.aiKeyId) {
    console.log(`     ${m.crest} ${m.name}${nick} · ${m.callsign} · key connected, Day-1 mask unminted`);
  } else {
    console.log(`     · ${m.name}${nick} · founding contributor (key & Day-1 mask pending local connect)`);
  }
}

let attFiles = [];
if (existsSync(ATTEST_DIR)) {
  attFiles = readdirSync(ATTEST_DIR).filter(f => f.endsWith('.json')).sort();
}
if (attFiles.length > 0) {
  const raws = attFiles.map(f => readFileSync(join(ATTEST_DIR, f), 'utf8'));
  const attResult = verifyAttestationsJson(raws, regResult.registry);
  if (!attResult.ok) {
    console.error('FAIL: Attestation verification failed:');
    for (const e of attResult.errors) console.error('  -', e);
    process.exit(1);
  }
  console.log(`OK   ${attResult.verifiedAttestations} signed Ed25519 attestation(s) verified`);
} else {
  console.log('INFO No external Ed25519 attestations in docs/attestations/ yet (registry verified).');
}
