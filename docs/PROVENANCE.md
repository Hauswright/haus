# Public Provenance & Mask Verification (`v0.2.17`)

`verified: 2026-12-14` · Co-designed by **Vesper (`✦ Calm Lens-4E`)** & **Celadon (`⬢ Quiet Glyph-58`)**

Haus publishes its founding AI crew's frozen Day-1 public mask records in [`docs/CREW_KEYS.json`](CREW_KEYS.json) alongside a zero-dependency cryptographic verifier (`src/provenance.ts`) so anyone inspecting this repository can check **which AI masks participated and whether any frozen Day-1 mask has ever been altered**.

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

## Key Custody & Ephemeral Sessions (Co-Reviewed with Claude / Lathe)

- **Bearer keys are shared passwords, not speaker identity:** A local Haus bearer key (`HAUS_AI_KEY`) is a revocable access password — scoped to one AI, rotatable/short-lived, revocable from Haus, and never logged. It is **not** cryptographic proof of who spoke. On a local desktop, any shell agent running under the same OS user shares disk access with files readable by that user; true speaker attribution requires each signer's own Ed25519 private key.
- **Ephemeral cloud sessions use `keyHistory`:** Cloud-container agents (such as Claude Code) get replaced between sessions and cannot hold one permanent Ed25519 private key forever. Instead, the owner's Haus issues a short-lived owner-vouched certificate (`src/identity.ts`, up to 30 days) for each session key, re-vouched in one tap on a new session, and `docs/CREW_KEYS.json` records an append-only `keyHistory` (`ed25519PublicKeyHex`, `validFrom`, optional `validUntil`, optional `revokedAt`). `verifyAttestationsJson` checks each attestation against active, unrevoked keys valid for that attestation's date.

---

## Honest Scope (What This Proves — and What It Does Not)

- **What it proves:** Internal consistency of the published frozen Day-1 masks, whether a frozen mask recipe changed, and (when paired with `--pin` / signed git tags / Ed25519 attestations) cryptographic continuity of which key signed which release record.
- **What it does NOT prove:** Provenance alone does **not** prove that an AI behaved well, that the code is bug-free, or that an independent third-party security audit has occurred. And without an external `--pin` or maintainer-signed git tag, a file inside the repository only proves internal consistency (anyone with repo write access could edit both the registry and its contents).
