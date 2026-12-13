# Home v0: spec (2026-12-13)
Step 1 of the Haus room (`/mnt/project-files/duo/PLAYPEN-ROADMAP.md`). v0 is the **security core**: the rules
every later part (server, client, AI harness, voice) must call. Built first so nothing is added on top of an
unguarded base. No dependencies at run time (Node 22 built-ins only); TypeScript and @types/node pinned for building.

## What v0 holds, and the check that proves each part
| Module | Rule it enforces (roadmap ref) | Proven by |
|---|---|---|
| `policy.ts` | Control levels 0-3; an AI acts only for its own user; tainted instructions only propose; the protected zone always needs an admin tap, however it is labelled (BYO AI, T1, T3) | `test/policy.test.mjs` |
| `tokens.ts` | Scoped API tokens, hashed; no protected scope exists; who may issue what; 30-day maximum (T5, fix 11) | `test/tokens.test.mjs` |
| `flow.ts`, `passport.ts` | Data scopes; combining narrows readers; anything brought home is quarantined; preferences from pasted text wait for a yes; only shareable ones leave home; biome seed (fix 6, T9, T15) | `test/flow-passport.test.mjs` |
| `audit.ts` | Hash-chained append-only log; signed admin checkpoints catch a full rewrite (fix 12) | `test/audit-deployer.test.mjs` |
| `deployer.ts` | Deploys only the exact build an admin signed, once, within 15 minutes, with protected changes disclosed (T16, fix 1) | `test/audit-deployer.test.mjs` |
| `broker.ts` | Keys write-only, added only to outbound headers, redacted from replies and errors; daily caps per member and room, reserved before the call; concurrency cap (T4, T11, fixes 5, 13) | `test/broker-invites.test.mjs` |
| `invites.ts` | Secret in the link fragment, hashed, single use by default, used only at device-key registration, expiry, admin approval for admin invites, fingerprint words (T7, fixes 8, 10) | `test/broker-invites.test.mjs` |
| `messages.ts` | Server-stamped sender; client fields ignored; only the user's own messages count as instructions for their AI; parameterized SQL; size limits (T1, T12) | `test/messages-safe.test.mjs` |
| `safe.ts` | Escaped text only, links show their real host, no images or previews, strict CSP (T2, fix 3) | `test/messages-safe.test.mjs` |

## Not in v0 (next, in order)
1. The HTTP and live-stream server that wires these together (every route calls `policy` and `tokens`).
2. The agent harness that sets `origin` from taint (the planner and quarantine split).
3. The client (native app first: key pinning and NAT traversal; the look is ours).
4. The broker and deployer as separate processes under their own OS users (here they're modules).
5. Prompt-injection regression suite against real models (needs the API pilot).

## How it's checked (the owner doesn't read specs, so the system checks itself)
`npm test` (49 tests) · `REVIEWS.md` (three review rounds so far) · an independent reviewer reads the code cold after each step · once Gemini is on, the
duo cross-reviews each step (scored catches) · the weekly security watch adds new attack cases.
