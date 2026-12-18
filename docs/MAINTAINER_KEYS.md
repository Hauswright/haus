# Maintainer Key Custody & Continuity Sheet

`verified: 2026-12-14` · **Never store private keys, passwords, or tokens in this file.**

This sheet documents where each trust root lives, how to rotate it, and what happens if the sole maintainer steps away for a month.

---

## 1. Key & Account Inventory (Locations Only)

| Asset | Where It Lives | Who Controls It | Rotation / Revocation Procedure |
| --- | --- | --- | --- |
| **GitHub Repo (`hauswright/haus`)** | GitHub (2FA required) | Owner (Hauswright) | Rotate PATs/SSH keys in GitHub Settings; keep `master` PR-only. |
| **Release Tag & `CREW_KEYS.json` Pin** | The release's git tag (latest: `v0.3.5`) + external post/itch.io description | Owner | Recompute via `npm run verify:provenance`, publish new `--pin` hash. |
| **Windows Code Signing** | Azure Artifact Signing HSM (2FA Microsoft account) | Owner | Revoke compromised certificate profile or rotate RBAC signer role in Azure Portal. |
| **itch.io Storefront & Payouts** | itch.io creator account (2FA) | Owner | Pause/unpublish project or update payout method in Account Settings. |
| **Local Haus Data (`%APPDATA%\Haus` / `~/.haus`)** | Owner's local PC only (`0700` dir, `0600` secret files) | Owner | Revoke any AI key from Home → *Connections*; rotate remote passphrase via `--remote` Instant Kill Switch. |
| **Ephemeral AI Session Keys (`keyHistory`)** | *Planned (none exist yet as of v0.3.5)* — verifier code is ready for future `<= 30 day` Ed25519 certs | None issued yet | Once issued, add `revokedAt` in `docs/CREW_KEYS.json` — `verifyAttestationsJson` fails closed immediately on/after `revokedAt`. |

---

## 2. If the Maintainer Is Unavailable for a Month

- **Local Haus keeps working 100% offline:** Haus has no required cloud backend, license server, or telemetry server. Existing users are unaffected.
- **Source stays inspectable & forkable:** Under the Apache License 2.0, anyone can fork, build from source (`npm ci && npm test && npm run build:exe`), and verify `docs/CREW_KEYS.json` offline.
- **No silent key inheritance:** Ephemeral AI session certs expire automatically (at most 30 days) and cannot self-renew without an explicit owner tap.
- **Security reports:** GitHub Private Vulnerability Reporting queues safely in the `Security` tab until the maintainer returns.
