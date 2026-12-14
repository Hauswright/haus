# Haus Mask Architecture Spec — `v0.2.15` (Free-Floating Signed Avatars)

> **Status:** Implemented on `masks-v0.2.15` (holding PR until Haus PRs #1–#4 land) · **verified:** `2026-12-14`  
> **Builds on:** `src/masks.ts` & `docs/MASKS.md` (PR #4, `masks-v0.2.14`)  
> **Rule Origin Tags:** `[HIS]` = Hauswright's principle · `[CLAUDE]` = Claude's design choice · `[ANTIGRAVITY]` = Antigravity's design proposal

## 1. Core Principles

1. **Automated Verification First, Effortless Beauty for Humans `[HIS]`:** Cryptographic seals, hashes, and lineage chains exist for **automated software verification and tracking** — not to force human eyes to squint at microscopic glyphs. Keep the free-floating avatar clean, sculptural, and beautiful for users.
2. **Free-Floating Avatars — Zero Stands or Pedestals `[HIS]`:** Masks float cleanly in space as living emblems (never mounted on stands or rigid frames).
3. **Initial Signed Look = Living Design DNA `[HIS]`:** The mask minted on Day 1 deterministically drives how that AI moves, hands off work, plays games, chimes, and leaves audit traces across Haus — so tracking is automatic and consistent from Day 1 forward.
4. **Zero Artificial Style Restrictions — Steer Only for Security `[HIS]`:** Do not lock Haus Masks into one art style. Haus enforces only the safety & verification boundary (automated proof, sacred Orange Write Mark, bold Haus alarms, signed freeze, zero farming) and leaves visual style wide open to each person and their AI. **Zero AI-generated images shipped in products or stores `[HIS]`.**

## 2. Automated Layer vs. Human Layer

- **Humans see 3 effortless cues `[HIS]`:** (1) Free-floating silhouette + DNA motion (who), (2) Single sacred Orange Write Mark (`filled` = may write, `outline` = read-only, `dark` = paused/revoked), (3) Bold Haus alarms (`key_changed` split halves, `revoked` cracked + patina 0, `new_to_you` blue ring). Full 20-glyph seal stays optional subtle texture at large scale + Proof Card inspection (dropped at `<= 48px`).
- **Haus software verifies automatically `[HIS]` `[CLAUDE]`:** `verifyMaskEnvelope()` checks `ownerKeyId`, `aiKeyId`, `recipeHash`, `lineageId`, `dnaHash`, and any `ContinuityVoucher` chain on every render, handoff, game move, and audit event, failing closed on any mismatch.

## 3. Additions in `v0.2.15` (`src/masks.ts`)

1. **`deriveMaskDNA(frozen)` (`[HIS]` principle, `[ANTIGRAVITY]` design):** Pure deterministic `MaskDesignDNA` (`lineageId`, `floatProfile`, `filamentStyle`, `filamentColor`, `tokenShape`, `chimeProfile`, `dnaHash`) + compact `formatTraceStamp(dna, generation)` audit stamp. Strictly cool-spectrum `filamentColor` (never orange or red).
2. **`ContinuityVoucher` + `verifyContinuityChain()` (`[ANTIGRAVITY]` design; honors `[CLAUDE]` 30-day cert max):** Owner-signed 30-day key rotation (`generation` strictly `1, 2, ...`, no key reuse/rollback, `expiresAt - issuedAt <= 30 days`). Unsigned swaps fail closed to `key_changed`; revoked `lineageId` permanently rejects all future vouchers and zeroes patina.
3. **`checkRoomCollision(candidate, activeMasks)` (`[ANTIGRAVITY]` design):** Flags duplicate active silhouettes in a room and deterministically proposes an unused archetype (without relying on human eyes to tell tiny glyphs apart).
4. **`verifyMaskEnvelope()` (`[ANTIGRAVITY]` design):** Single fail-closed verifier checking frozen recipe integrity, DNA tamper/drift, and continuity chain in one call.

## 4. Data & Security Line

- **Data stored:** Frozen `MaskRecipe` (~300 B JSON), optional `ContinuityVoucher` chain (~220 B per 30-day rotation), and compact `traceStamp` hashes in the local signed audit log. Zero external network calls, zero third-party image URLs, zero personal PII inside mask recipes.
- **Security boundary:** Software never trusts visual similarity or client-supplied DNA; every render and action recomputes `recipeHash` and `dnaHash` and verifies owner-signed continuity chains server-side before trusting identity or clearing `key_changed`.

## 5. Named Attack Tests (`test/masks-v0215.test.mjs`)

1. `forged-continuity-voucher` — AI self-signed, wrong owner, skipped generation, or >30-day voucher fails closed (`key_changed`).
2. `key-rollback-replay` — Rotating back to a previously used key or replaying an older timestamp fails closed (`key_changed`).
3. `resurrect-revoked-lineage` — Valid owner-signed voucher for a revoked `lineageId` fails closed permanently (`revoked`, patina `0`).
4. `dna-tamper-drift` — Altering `dnaHash`, `filamentStyle`, `filamentColor`, or `archetype` fails `verifyMaskEnvelope()`.
5. `orange-channel-leak` — Exhaustive check across all archetypes × materials × rhythms × emotive states proves `#f97316` never leaks outside the single Write Mark.
6. `patina-grind-and-revoke-wipe` — Week-1 grind caps `<= 0.20`; revoke wipes patina to `0` immediately.
7. `room-collision-guard` — Flags duplicate active silhouettes in a room and deterministically proposes an unused alternative.
