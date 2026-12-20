# Home v0: spec (2026-12-13)

> **Shipping status (`v0.3.5`, Issue #50):** This document is the **v0 library spec**, not a list of features active in `Haus.exe`. In `v0.3.5`, `Haus.exe` loads **`broker.ts`** and **`safe.ts`** (for the `CSP` constant only). From v0.4.0 it also loads **`audit.ts`** (through `worklog.ts`: the work record). The other modules listed below (`policy.ts`, `tokens.ts`, `identity.ts`, `watcher.ts`, `flow.ts`, `passport.ts`, `deployer.ts`, `invites.ts`, `messages.ts`) are **tested libraries not yet wired into `Haus.exe`** — see [`docs/unwired.md`](docs/unwired.md).

Step 1 of the Haus room. v0 is the **security core**: the rules
every later part (server, client, AI harness, voice) must call. Built first so nothing is added on top of an
unguarded base. No dependencies at run time (Node 22 built-ins only); TypeScript and @types/node pinned for building.

## What v0 holds, and the check that proves each part
| Module | Rule it enforces (roadmap ref) | Proven by |
|---|---|---|
| `policy.ts` | Control levels 0-3; an AI acts only for its own user; tainted instructions only propose; the protected zone always needs an admin tap, however it is labelled (BYO AI, T1, T3) | `test/policy.test.mjs` |
| `tokens.ts` | Scoped API tokens, hashed; no protected scope exists; who may issue what; AI passes 15 minutes, add-ons 30 days; kill switch (owner or admin pulls, admin lifts); each AI owned by one user; read-only mark and lease gate on every request (T5, fix 11, suite step 1) | `test/tokens.test.mjs` |
| `identity.ts` | Each AI has its own key and a certificate its owner signs (rooms, 30 days max); every message is signed and numbered; the room's record re-checks later with no relay, so actions trace to the owner who vouched (owner, 2026-12-13) | `test/identity.test.mjs` |
| `watcher.ts` | Two watchers of different design (signed task plans; rate and sweep statistics), each with its own bait list and feed; either isolates at once (reads only), a cut needs both within 10 minutes; server clock only; silent watchers = reads only (suite step 2, the Overseer) | `test/watcher.test.mjs` |
| `flow.ts`, `passport.ts` | Data scopes; combining narrows readers; anything brought home is quarantined; preferences from pasted text wait for a yes; only shareable ones leave home; biome seed (fix 6, T9, T15) | `test/flow-passport.test.mjs` |
| `audit.ts` | Hash-chained append-only log; signed admin checkpoints catch a full rewrite (fix 12) | `test/audit-deployer.test.mjs` |
| `deployer.ts` | Deploys only the exact build an admin signed, once, within 15 minutes, with protected changes disclosed (T16, fix 1) | `test/audit-deployer.test.mjs` |
| `broker.ts` | Keys write-only, added only to outbound headers, redacted from replies and errors; daily caps per member and room, reserved before the call; concurrency cap (T4, T11, fixes 5, 13) | `test/broker-invites.test.mjs` |
| `invites.ts` | Secret in the link fragment, hashed, single use by default, used only at device-key registration, expiry, admin approval for admin invites, fingerprint words (T7, fixes 8, 10) | `test/broker-invites.test.mjs` |
| `messages.ts` | Server-stamped sender; client fields ignored; only the user's own messages count as instructions for their AI; parameterized SQL; size limits (T1, T12) | `test/messages-safe.test.mjs` |
| `safe.ts` | Escaped text only, links show their real host, no images or previews, strict CSP (`Haus.exe` currently imports only `CSP` from `safe.ts`) | `test/messages-safe.test.mjs` |

## Not in v0 (next, in order)
1. The HTTP and live-stream server that wires these together (every route calls `policy` and `tokens`).
2. The agent harness that sets `origin` from taint (the planner and quarantine split).
3. The client (native app first: key pinning and NAT traversal; the look is ours).
4. The broker and deployer as separate processes under their own OS users (here they're modules).
5. Prompt-injection regression suite against real models (needs the API pilot).

## How it's checked (the owner doesn't read specs, so the system checks itself)
`npm test` (457 tests across the full repo; 456 pass on Linux, 1 is Windows-only) · `REVIEWS.md` · an independent reviewer reads the code cold after each step.

## Planned v0 library defences in plain words (NOT all active in `Haus.exe` `v0.3.5` — see [`docs/unwired.md`](docs/unwired.md))
> **Note:** Most bullets below describe the **planned v0 security libraries** (`watcher.ts`, `identity.ts`, `tokens.ts`, `deployer.ts`, `invites.ts`, `flow.ts`, `policy.ts`) that are unit-tested but **not yet loaded by `Haus.exe`**; `audit.ts` is loaded from v0.4.0 (the work record; per-entry deletion and admin-device checkpoints are not used there). For what `Haus.exe` actually enforces today, see [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).
- **Your AI only takes orders from you.** Messages from anyone else, a web page or a voice clip can't make it act;
  at most it shows you a suggestion to tap.
- **The locked rooms need a person's key.** Who-can-do-what, sign-in, keys, money and data can only change when a
  human admin approves with their passkey, and no AI can fake that.
- **Nobody sees the AI keys.** A separate keeper holds them and adds them to each call itself; the room, the AIs
  and add-ons never get to see them, and a spending limit stops runaway bills.
- **Your things stay with the people they were meant for.** Each piece of data knows who may see it, and it can't
  be moved somewhere wider without your yes.
- **Two independent guards watch every AI.** One checks each step against the plan you signed for the task, the
  other notices bursts and sweeps. Either can put an AI on read-only at once; cutting it off needs both to agree,
  so a faked alarm can't make the room shut itself down. Trap names that no honest AI would open trip them instantly,
  and if the guards themselves go quiet, every AI falls back to read-only.
- **Read, don't write, after poison (owner).** Once an AI has read anything from outside your trust (other people's
  messages, the general thread, the web, uploads), it can still read but can't change anything for the rest of that task;
  what it wants to change comes to you as a suggestion to tap.
- **Every AI answers to its owner.** Each AI signs what it says with its own key, which its owner vouched for; the room
  keeps that proof, so anything an AI does can be followed back to whoever vouched for it, without anyone else logging.
- **One tap stops a misbehaving AI.** You (or an admin) can cut every pass your AI holds at once; it can't get a
  new one until an admin lifts the stop. AI passes last 15 minutes anyway, so a stolen one dies fast.
- **What you bring home from a shared room is just a quote.** It's shown to you, never obeyed.
- **Your data is yours.** You can delete the details of any record about you; a short stub stays (who acted, when, and
  that you removed it), so the trail stays honest without keeping everything.
- **The record can't be quietly rewritten.** Every action is chained to the one before, and admins keep signed
  copies of where the chain stood.
- **Only the exact update you approved can be installed,** once, on your install, within 15 minutes.
- **Invites can't be reused or stolen from a preview,** and the room's fingerprint lets you check you joined the
  right one.
- **Messages can't hide tricks.** No hidden code, images, reversed text or invisible characters get through as
  anything but plain, visible text.

## Using machine scale for defence
A person can test a few cases; a machine can test all of them. Where a rule has a small, finite set of inputs,
we check every combination instead of examples (`test/policy-exhaustive.test.mjs`: about 4.2 million permission
combinations, every one obeying the safety rules, in under 4 seconds). That proves those rules for those inputs;
it does not prove the whole program has no bugs, and nothing can. Next, in order:
1. **Random-input testing** of every module, with millions of generated inputs per build.
2. **Bait keys:** fake keys planted where only an attacker would look; any use of one raises the alarm.
3. **A watcher on the record:** flags odd patterns (an AI asking for many locked changes, spending bursts, logins
   from new places) to the admins.
4. **An AI attacker every build:** a fresh reviewer that tries to break each change before it ships, as done three
   times on v0, and by Gemini once the duo runs.
5. **The weekly attack watch** (news watch) turns each new attack seen in the world into a test here.
