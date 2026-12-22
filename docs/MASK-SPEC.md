# Haus Mask Architecture Spec — `v0.2.15` (Free-Floating Signed Avatars)

> **Name change (v0.4.2):** people now see "key mark" where Haus used to say "mask". Code, stored files and this page's file name keep the old word.

> **History note:** this is a design spec written from the private workshop repository. PR and issue numbers and commit ids in it refer to that repository, not this one.


> **v0.3.5 (2026-12-18, workshop #86: AIs are tools, not characters):** `Haus.exe` now draws every mask with `keyMark()`/`renderKeyMark()` from the AI key, the Home key and the status only, and checks it with `verifyFrozenMask()` on the mask gate. Patina, expression, DNA, continuity vouchers and the room collision guard described below were cut from `src/masks.ts`; this spec is kept as history.

> **Status:** `v0.3.0` · **verified:** `2026-12-15`  
> **Builds on:** `src/masks.ts` & `docs/MASKS.md` (PR #4, `masks-v0.2.14`)  
> **Shipping status up to `v0.3.4` (history):** `Haus.exe` called `verifyFrozenMask()` (verifying `recipeHash` on the mask gate), `enforceRoomCollision()` at mint, and `deriveMaskDNA()` for rendering. The additional helpers below (`verifyMaskEnvelope()`, `ContinuityVoucher`/`verifyContinuityChain()`, `resolveMaskPresentation()`, `contextStuffingWarning`, and runtime `dnaHash` comparison) are **tested library functions in `src/masks.ts` not wired into the server or UI**; v0.3.5 cut them.  
> **Rule Origin Tags:** `[HIS]` = Hauswright's principle · `[CLAUDE]` = Claude's design choice · `[ANTIGRAVITY]` = Antigravity's design proposal

## 1. Core Principles

1. **Automated Verification First, Effortless Beauty for Humans `[HIS]`:** Cryptographic seals, hashes, and lineage chains exist for **automated software verification and tracking** — not to force human eyes to squint at microscopic glyphs. Keep the free-floating avatar clean, sculptural, and beautiful for users.
2. **Free-Floating Avatars — Zero Stands or Pedestals `[HIS]`:** Masks float cleanly in space as living emblems (never mounted on stands or rigid frames).
3. **Initial Signed Look = Living Design DNA `[HIS]`:** The mask minted on Day 1 deterministically drives how that AI moves, hands off work, plays games, chimes, and leaves audit traces across Haus — so tracking is automatic and consistent from Day 1 forward.
4. **Zero Artificial Style Restrictions — Steer Only for Security `[HIS]`:** Do not lock Haus Masks into one art style. Haus enforces only the safety & verification boundary (automated proof, sacred Orange Write Mark, bold Haus alarms, signed freeze, zero farming) and leaves visual style wide open to each person and their AI. **Zero AI-generated images shipped in products or stores `[HIS]`.**

## 2. Automated Layer vs. Human Layer

- **Humans see 3 effortless cues `[HIS]`:** (1) Free-floating silhouette + DNA motion (who), (2) Single sacred Orange Write Mark (`filled` = may write, `outline` = read-only; since v0.4.3 the labels say "Drafts can go on the board" and "Drafts wait for you", because an AI at any level can post and add tasks, `dark` = paused/revoked), (3) Bold Haus alarms (`key_changed` split halves, `revoked` cracked + patina 0, `new_to_you` blue ring). Full 20-glyph seal stays optional subtle texture at large scale + Proof Card inspection (dropped at `<= 48px`).
- **Haus software verification `[HIS]` `[CLAUDE]`:** Today `Haus.exe` calls `verifyFrozenMask()` (`recipeHash` + `aiKeyId`) on the mask gate and `enforceRoomCollision()` at mint. `verifyMaskEnvelope()` (which also checks `dnaHash` and `ContinuityVoucher` chains) is implemented and unit-tested in `src/masks.ts`, but is **not yet called by the running server or UI**.

## 3. Additions in `v0.2.15` (`src/masks.ts`)

1. **`deriveMaskDNA(frozen)` (`[HIS]` principle, `[ANTIGRAVITY]` design — live for rendering):** Pure deterministic `MaskDesignDNA` (`lineageId`, `floatProfile`, `filamentStyle`, `filamentColor`, `tokenShape`, `chimeProfile`, **`motionDna`**, `dnaHash`) + compact `formatTraceStamp(dna, generation)` audit stamp. Strictly cool-spectrum `filamentColor` (never orange or red).
   - **Key-Derived `motionDna` (`[HIS]` idea, `[ANTIGRAVITY]` design):** Deterministically derives `ownerSpinDir` (`+1` CW / `-1` CCW), `aiSpinDir` (`+1` / `-1`), `orbitalTiltDeg` (`-36..+36`), and `phaseOffsetDeg` (`0..358`) from the owner + AI keys. **Security boundary:** human-glance behavioral fingerprint ONLY; software NEVER grants trust from spin direction, tilt, or audio.
2. **Hardened `ContinuityVoucher` + `verifyContinuityChain()` (tested library function — not yet wired into server/UI):** Owner-signed single-use rotation voucher enforcing monotonic `generation` (`1, 2, ...`), **unique `nonce` (`usedNonces` replay defense)**, **`<= 24h` redemption window (`MAX_VOUCHER_MS`)**, and zero key reuse/rollback. Unsigned swaps fail closed to `key_changed`; revoked `lineageId` permanently rejects all future vouchers and zeroes patina.
3. **Server-Enforced `enforceRoomCollision(candidate, activeMasks)` (live at mint):** Authoritatively rejects duplicate active silhouettes in a room on the server (never trusting client checks) and proposes an unused archetype.
4. **`resolveMaskPresentation()` (tested library function — not yet wired into server/UI):**
   - **3 non-overlapping, 0px-shake warning languages (`shakeAllowed: false`):** `key_changed` → `amber_review` (temporary, needs owner review); `tampered` → `crimson_breach` (active forgery block); `revoked` → `dead_tombstone` (one-time form-informed collapse, then permanent `0` motion forever).
   - **Motion = Life / Work (`[HIS]`):** `motionAllowed: false` on Paused, Tampered, or Revoked.
   - **AI Full Choreography (`auto | hybrid | orbit | anatomy | shield | beam | web`):** AI controls glyph choreography when healthy (`auto` picks `hybrid` normally, `shield` on Tainted/Unsure), and Haus **hard-overrides** to `verify_lock` / `dead_freeze` on breach or revoke.
   - **Context Headroom (`>= 85%`):** Fires `contextStuffingWarning` (handoff readiness + prompt-injection context-stuffing alert).
5. **`verifyMaskEnvelope()` (tested library function — not yet wired into server/UI):** Single fail-closed verifier checking frozen recipe integrity, Design + Motion DNA tamper/drift, and hardened continuity chain in one call.
6. **Multi-Year Continuity Growth (`computeContinuityGrowth()`, `[HIS]` idea, `[ANTIGRAVITY]` design):** Tracks unbroken lineage age across **years and decades (`Year 1 → Year 10+`)** as a long-term, unforgeable anti-spoofing trust signal (time cannot be farmed). Each AI picks how to display its server-verified year count (`rings | beads | spires | constellation`); any revocation or broken voucher chain immediately strips `continuousYears` to `0`.

## 4. Data & Security Line

- **Data stored:** Frozen `MaskRecipe` (~300 B JSON), optional `ContinuityVoucher` chain (~240 B per rotation, planned) + bounded single-use `usedNonces` set, and compact `traceStamp` hashes (from v0.4.0 the work record, `src/audit.ts` through `src/worklog.ts`, records plans, steps, tasks, handoffs and permission changes in a hash-linked file with a checkpoint signed by the Home key, and minting or revoking a mask is an entry in it — see `docs/unwired.md`). Zero external network calls, zero third-party image URLs, zero personal PII inside mask recipes.
- **Security boundary:** Software never trusts visual similarity, spin direction, audio chimes, or client-supplied DNA. Today `Haus.exe` recomputes `recipeHash` server-side via `verifyFrozenMask()` on the mask gate; runtime `dnaHash` comparison and owner-signed continuity chains are planned (no owner signing key exists yet — see `docs/PROVENANCE.md`).

## 5. Named Attack Tests (`test/masks-v0215.test.mjs`)

1. `forged-continuity-voucher` — AI self-signed, wrong owner, skipped generation, >24h window, or missing/replayed `nonce` fails closed (`key_changed`).
2. `key-rollback-replay` — Rotating back to a previously used key, reusing a nonce, or backdating timestamp fails closed (`key_changed`).
3. `resurrect-revoked-lineage` — Valid owner-signed voucher for a revoked `lineageId` fails closed permanently (`revoked`, patina `0`).
4. `dna-and-motion-tamper-drift` — Altering `dnaHash`, `filamentStyle`, `filamentColor`, `ownerSpinDir`, `aiSpinDir`, `orbitalTiltDeg`, or `archetype` fails `verifyMaskEnvelope()`.
5. `orange-channel-leak` — Exhaustive check across all archetypes × materials × rhythms × emotive states proves `#f97316` never leaks outside the single Write Mark.
6. `server-room-collision-enforce` — Server-side `enforceRoomCollision()` authoritatively rejects duplicate active silhouettes and proposes an unused alternative.
7. `visual-security-contract-and-choreo-override` — Proves 3 distinct alert channels (`amber_review` vs `crimson_breach` vs `dead_tombstone`), `shakeAllowed === false`, `motionAllowed === false` when paused/revoked, AI choreography hard-override on breach/revoke, and `contextStuffingWarning` at `>= 85%`.
8. `spoof-yearly-continuity` — Broken voucher chain, revoked lineage, or future-dated mint always returns `0` years (`stripped`); unbroken 10-year lineage earns `decade_legacy` (`10` bounded markers + `1` decade crest).

## Direction (owner, 2026-12-17): the mask as key + history + face (planned, not built)
- **Mask = key + history + face `[HIS]`:** under every mask is that AI's own key; the face stays with the person, grows with them, and changes only in ways shaped by that person's real usage, so it cannot be skipped ahead to.
- **Checkable by anyone (planned, v0.4.0 vote) `[CLAUDE]`:** the face is computed from the signed, hash-chained work log, so any Haus can recompute it. A face is unique, not unforgeable: look-alikes are settled by a challenge signed with the mask's key. Today's patina uses a Home-only HMAC secret, so nobody outside that Home can check it yet.
- **Over Mask = the guest identity `[HIS]`:** visiting another Haus, a person wears one outer mask signed by the AIs they choose to bring, up to the host's cap. If any AI under it changes or is revoked, the Over Mask breaks and must be re-made; it never hides the verifiable masks underneath.
