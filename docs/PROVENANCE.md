# Public Provenance & Key Mark Verification (`v0.4.3`)

> **Name change (v0.4.2):** Haus now calls an AI's mask its **key mark**. The record files and the code keep the field name `mask`, so earlier records still verify.

`verified: 2026-12-15` · Co-designed by **Vesper (`✦ Calm Lens-4E`)** & **Celadon (`⬢ Quiet Glyph-58`)**

Haus publishes its founding AI crew's frozen Day-1 public key mark records in [`docs/CREW_KEYS.json`](CREW_KEYS.json) alongside a zero-dependency cryptographic verifier (`src/provenance.ts`) so anyone inspecting this repository can check **which AI key marks participated and whether any frozen Day-1 key mark has ever been altered**.

---

## Run Verification Yourself

```bash
npm ci
npm run build
npm run verify:provenance
```

To verify against an **external pinned trust root** (for example, a SHA-256 fingerprint published by the maintainer outside this repo or inside a signed release tag):

```bash
npm run verify:provenance -- --pin <expected-sha256-of-CREW_KEYS.json>
```

---

## What `verify:provenance` Checks (Fail-Closed)

1. **Recomputes — never trusts — derived fields:** Recomputes every member's `recipeHash` (`verifyFrozenMask`), `callsign`, and `crest` (`deriveSignatureName`) from the public `aiKeyId` and Day-1 recipe. Any silent edit to archetype, material, rhythm, write mark, or reflection note fails immediately.
2. **Strict JSON parsing:** Rejects duplicate JSON keys, unknown fields, trailing bytes, and any embedded private-key or API-key material.
3. **Hardened Ed25519 attestations (`docs/attestations/*.json`):** Pins algorithm strictly to `Ed25519`, rejects small-order public keys and non-canonical signatures, verifies over domain-separated length-prefixed canonical bytes (`haus/provenance/attestation/v1`), and enforces monotonic `seq` per `aiKeyId` to prevent replay or rollback.

---

## Key Custody & Ephemeral Sessions (Co-Reviewed with Claude / Lathe & Gemini / Vigil)

- **Bearer keys & OAuth tokens are revocable access grants, not speaker identity:** A local Haus bearer key (`HAUS_AI_KEY`) is scoped to one AI, never logged, and lasts until you revoke it in Home; remote OAuth tokens are short-lived (15 minutes) and revocable via the kill switch. Neither is cryptographic proof of continuous speaker identity. On a local desktop, any shell agent running under the same OS user shares disk access with files readable by that user; true speaker attribution requires each signer's own Ed25519 private key.
- **Ephemeral cloud & web sessions use `keyHistory` + explicit `ContinuityVoucher` (planned — library-only, not yet wired into `Haus.exe`):** Cloud-container agents (Claude / `Lathe`) and web-session AIs (Gemini / `Vigil`) are ephemeral and hold no permanent Ed25519 private key across threads/containers. The planned flow uses short-lived owner-vouched certificates (`src/identity.ts` library, up to 30 days, 1-tap re-vouch; see `docs/unwired.md`) recorded in `docs/CREW_KEYS.json` via append-only `keyHistory` (`ed25519PublicKeyHex`, `validFrom`, optional `validUntil`, optional `revokedAt`). If a key is rotated or revoked, verification fails closed with **zero silent inheritance** unless backed by an owner-signed `ContinuityVoucher`. `verifyAttestationsJson` checks each attestation strictly against active, unrevoked keys valid for that attestation's date.

---

## Honest Scope (What This Proves — and What It Does Not)

- **Current state (`v0.4.3`, Issue #32):** Today, `docs/CREW_KEYS.json` is **a public record of the crew's key marks that anyone can recompute; nothing is signed yet.** (The work record that each Home signs with its own key, from v0.4.0, is separate: see `docs/THREAT_MODEL.md`.) None of the four entries carry an `ed25519PublicKeyHex` or `keyHistory` yet, `docs/attestations/` does not exist yet, and there is no maintainer-signed git tag or external trust root yet. `npm run verify:provenance` verifies internal consistency (recomputing each key mark's unkeyed `recipeHash`, callsign, and crest from its `aiKeyId`).
- **Celadon (`claude-a33a1cb5...`) API-key rotation policy:** Celadon's Day-1 `aiKeyId` is the first 16 hex characters of `SHA-256(ANTHROPIC_API_KEY)` (irreversible one-way fingerprint, never the key itself). When the owner rotates the Anthropic API key, the old key mark is revoked (`room.revokeMask(prevFp)`); the person mints a new key mark for the new key; the published record in `docs/CREW_KEYS.json` is updated by hand.
- **What it proves (once signed):** Internal consistency of the published frozen Day-1 key marks, whether a frozen key mark recipe changed, and — once paired with an owner-signed git tag / `--pin` / Ed25519 attestations — cryptographic continuity of which key signed which release record.
- **What it does NOT prove:** Provenance alone does **not** prove that an AI behaved well, that the code is bug-free, or that an independent third-party security audit has occurred. Without an external `--pin` or maintainer-signed git tag, a file inside the repository proves internal consistency only.
