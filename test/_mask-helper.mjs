// Test-only helper: makes the key-drawn mark for a test AI key (v0.3.5; zero production bypasses).

export function mintTestMask(srv, aiKeyId) {
  const res = srv.room.mintMask({ aiKeyId, aiName: srv.keys.byId(aiKeyId)?.name ?? 'AI' });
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
      // v0.5.0: a new AI reads and talks only until the person raises it. These fixtures test what a raised AI
      // does, so they raise it as the person would (test/talk-only.test.mjs tests the start itself).
      if (r.made && r.key.cap === -1) { srv.keys.setCap(r.key.id, null); delete r.key.cap; }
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
