#!/usr/bin/env node
// Checks an exported Haus work record on its own: `npm run verify:record -- <file.json>`.
// Prints the Home key id and the checkpoint the file was signed up to. It cannot tell whether the file is the whole
// record of that Home: compare the Home key id and the checkpoint with an export you kept earlier.
import { readFileSync } from 'node:fs';
import { verifyExport } from '../dist/worklog.js';

const file = process.argv[2];
if (!file) { console.error('Usage: npm run verify:record -- <haus-work-record-....json>'); process.exit(2); }
let j;
try { j = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`FAIL: ${file} is not readable JSON (${e.message})`); process.exit(1); }
const r = verifyExport(j);
console.log(`entries: ${r.entries}`);
console.log(`Home key id: ${r.homeKeyId || '(none)'}`);
console.log(`signed checkpoint at entry: ${r.checkpointSeq}`);
if (!r.ok) { console.error('FAIL:'); for (const p of r.problems) console.error('  -', p); process.exit(1); }
console.log(`PASS for Home key id ${r.homeKeyId}: every entry links to the one before it, and the last one matches the checkpoint signed with that key.`);
console.log('Anyone can make a key and sign a file. Confirm this key id with the person whose Haus it is (Security tab, "Work record"), and compare the entries with an export you kept.');
