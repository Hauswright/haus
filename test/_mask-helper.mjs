// Test-only helper: mints a valid frozen Day-1 mask for a test AI key (zero production bypasses).
import { ARCHETYPES, MATERIALS, RHYTHMS, WRITE_MARKS, freezeMask } from '../dist/masks.js';

let seq = 0;

export function mintTestMask(srv, aiKeyId) {
  const activeKeyIds = srv.keys.list().map(k => k.id);
  const activeSet = new Set(activeKeyIds);
  const occupied = new Set(
    Object.values(srv.room.masks())
      .filter(r => !r.revokedAt && activeSet.has(r.mask.aiKeyId))
      .map(r => r.mask.archetype),
  );
  const archetype = ARCHETYPES.find(a => !occupied.has(a));
  if (!archetype) return null;
  const material = MATERIALS[seq % MATERIALS.length];
  const rhythm = RHYTHMS[seq % RHYTHMS.length];
  const writeMark = WRITE_MARKS[seq % WRITE_MARKS.length];
  seq++;
  const res = srv.room.mintMask({
    aiKeyId,
    aiName: srv.keys.byId(aiKeyId)?.name ?? 'AI',
    archetype,
    material,
    rhythm,
    writeMark,
    origin: 'true_reflection',
    reflectionNote: `Test fixture mask for ${aiKeyId}.`,
    activeKeyIds,
  });
  if (typeof res === 'string') throw new Error(`mintTestMask(${aiKeyId}) failed: ${res}`);
  return res;
}

export function mintAllTestMasks(srv) {
  const existing = srv.room.masks();
  for (const k of srv.keys.list()) {
    if (!existing[k.id] || existing[k.id].revokedAt) mintTestMask(srv, k.id);
  }
  const fp = srv.claudeApi?.keyFingerprint?.();
  if (fp && (!existing[fp] || existing[fp].revokedAt)) mintTestMask(srv, fp);
}

/** Wraps srv.keys.mint in legacy test fixtures so newly created keys immediately receive a valid frozen test mask. */
export function autoMintKeys(srv) {
  mintAllTestMasks(srv);
  srv.room.ackNoPassword();   // v0.3.2: the person has made their Home protection choice (no password, understood)
  // v0.3.3: these fixtures test the features themselves, extras included, so they run in Everyday mode. Institution
  // mode (the default) has its own tests: test/institution-mode.test.mjs.
  if (!srv.room.modeChosen()) srv.room.setMode('everyday');
  const origMint = srv.keys.mint.bind(srv.keys);
  srv.keys.mint = (...args) => {
    const r = origMint(...args);
    if (r && typeof r === 'object' && r.key?.id) {
      const existing = srv.room.masks();
      if (!existing[r.key.id] || existing[r.key.id].revokedAt) mintTestMask(srv, r.key.id);
    }
    return r;
  };
  return srv;
}

/** v0.3.3: a data folder whose room already runs in Everyday mode, for tests that start Haus with a Claude API key
 *  (Institution mode, the default, lets go of a key at start). */
export async function everydayDir(dir) {
  const { Room } = await import('../dist/store.js');
  const { openInstallKey } = await import('../dist/seal.js');
  const room = new Room(dir, openInstallKey(dir));
  room.setMode('everyday');
  room.flush();
  return dir;
}

/** v0.3.4: a new recovery key is written only once its last group is typed back. `call` is a person's fetch helper. */
export async function typeBackKey(call, created) {
  const j = await created.clone().json();
  return call('/api/recovery-key/confirm', { lastGroup: j.recoveryKey.split('-').at(-1) });
}
