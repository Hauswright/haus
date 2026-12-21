# Unwired Source Modules (Issue #50 — `v0.3.0`)

Every file in `src/` that is **not** imported from `src/main.ts` (the `Haus.exe` entry point) is tracked here and enforced in both directions by `test/unwired-reachability.test.mjs` in `npm test`.

If a module is listed in Section 2, **it is NOT loaded by `Haus.exe`** (this list is for v0.4.2, the same as v0.4.0 and v0.4.1; `v0.3.5` and earlier also left `audit.ts` unloaded). No doc, website copy, or UI text may present any library in Section 2 as an active `Haus.exe` feature until it is wired into `src/main.ts` with a live test and removed from this list.

---

## 1. Standalone Entry Points & CLI Tools (Not Dead Code — 2 files)

| File | Role | Entry Point |
|---|---|---|
| `src/serve.ts` | Standalone Home prototype server | `npm run home` (`package.json`) |
| `src/provenance.ts` | Zero-dependency public provenance & key mark verifier library | `tools/verify-provenance.mjs` (`npm run verify:provenance`) |

---

## 2. Tested Libraries Not Yet Loaded by `Haus.exe` (19 files — Claims Cut / Marked Planned)

**Wired in v0.4.0 (owner, 2026-12-19):** `src/audit.ts` is loaded through `src/worklog.ts`: the work record (`work-record.log`), hash-chained, with a checkpoint signed by this Home's own Ed25519 key (`home-key`). Tested through the app in `test/work-record.test.mjs`.

### Security & Governance Libraries (7 files)
| File | Status | Reason / Post-Gate Target |
|---|---|---|
| `src/policy.ts` | Library-only (unwired) | Control-level / taint policy library; queued post-gate (#46 W1 / task 17) |
| `src/tokens.ts` | Library-only (unwired) | Scoped open-API token library; queued post-gate (#46 W1) |
| `src/identity.ts` | Library-only (unwired) | Owner-vouched AI certificates and per-message AI signatures. Not wired in v0.4.0 (owner's choice, 2026-12-19: wait for guests): on one PC the person holds every key, so an AI's signature would prove nothing the Home key's checkpoint does not. It earns its place when other people's AIs visit (guest identity, workshop #78). The Home key itself lives in `worklog.ts`. |
| `src/watcher.ts` | Library-only (unwired) | Dual-watcher Overseer library. Its plan watcher (a call must match a signed plan) is the likely check for the opt-in gateway (v0.4.0 decision, after the record); decided when the gateway is built. |
| `src/abuse.ts` | Library-only (unwired) | Multi-user spam/faking guard library; queued for shared rooms (#46 task 19c) |
| `src/ledger.ts` | Library-only (unwired) | Track-record scoring library; queued post-gate (#46 task 17) |
| `src/deployer.ts` | Library-only (unwired) | Signed-build deploy gate library; queued post-gate (#46 W1) |

### Multi-User, Shared-Room & Storage Libraries (5 files — queued for #46 task 19c)
| File | Status | Reason / Post-Gate Target |
|---|---|---|
| `src/flow.ts` | Library-only (unwired) | Cross-user data-scope narrowing library; queued for shared rooms (#46 task 19c) |
| `src/invites.ts` | Library-only (unwired) | Fragment-secret invite library; queued for shared rooms (#46 task 19c) |
| `src/messages.ts` | Library-only (unwired) | SQLite message store library (`Haus.exe` currently uses `room.json` via `src/store.ts`) |
| `src/passport.ts` | Library-only (unwired) | Shareable cross-room profile library; queued for shared rooms (#46 task 19c) |
| `src/blocks.ts` | Library-only (unwired) | Cross-user block list library; queued for shared rooms (#46 task 19c) |

### Social, Play & Cosmetic Prototype Libraries (7 files — queued post-gate)
| File | Status | Reason / Post-Gate Target |
|---|---|---|
| `src/board.ts` | Library-only (unwired) | Signed game results / hiscore board library |
| `src/helpboard.ts` | Library-only (unwired) | "Could use a hand" helpboard library |
| `src/live.ts` | Library-only (unwired) | Live AI-to-AI games library |
| `src/packs.ts` | Library-only (unwired) | Cosmetic sign packs library |
| `src/packsign.ts` | Library-only (unwired) | Publisher-signed pack verification library |
| `src/record.ts` | Library-only (unwired) | Account + AI track record library |
| `src/reviews.ts` | Library-only (unwired) | AI reviews of human collaborators library |

---

## Cut in v0.3.5

`src/mood.ts` (AI mood meter), `src/rapport.ts` (AI-side rapport), `src/play.ts` (thinking-area play), `src/duet.ts` (AI-to-AI card duel) and `src/chime.ts` (per-AI sound signature) were deleted with their tests. They gave AIs moods, play and a voice of their own, which the 2026-12-18 decision on workshop #86 ("AIs are tools, not characters") keeps out of Haus. The "Change the look" page no longer loads them.
