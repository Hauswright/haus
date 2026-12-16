// Test helper for reading E1-sealed files (room.json, ai-keys.json, patina-secret) in existing tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSealedBuffer, keyfileWrapper, openInstallKey, readSealedText, writeSealedText } from '../dist/seal.js';

export function readStoredText(dir, filename, purpose) {
  const file = join(dir, filename);
  const raw = readFileSync(file);
  if (!isSealedBuffer(raw)) return raw.toString('utf8');
  const { imk } = openInstallKey(dir, keyfileWrapper);
  try {
    return readSealedText(file, imk, purpose)?.text ?? '';
  } finally {
    imk.fill(0);
  }
}

export function readStoredJson(dir, filename, purpose = filename === 'ai-keys.json' ? 'ai-keys' : 'room') {
  return JSON.parse(readStoredText(dir, filename, purpose));
}

export function writeStoredJson(dir, filename, obj, purpose = filename === 'ai-keys.json' ? 'ai-keys' : 'room') {
  const { imk } = openInstallKey(dir, keyfileWrapper);
  try {
    writeSealedText(join(dir, filename), JSON.stringify(obj), imk, purpose);
  } finally {
    imk.fill(0);
  }
}
