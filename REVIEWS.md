# Independent reviews of Home v0 (2026-12-13)
Each round: a fresh reviewer with no part in writing the code read it cold, reproduced what it could by running code,
and every finding was fixed with a test that fails without the fix.

| Round | Scope | Findings | High | Medium | Low | Result |
|---|---|---|---|---|---|---|
| 1 | Whole core | 15 (13 reproduced) | 5 | 9 | 1 | All fixed (commit f481907), 25 -> 40 tests |
| 2 | Round-1 fixes | 10 (7 reproduced) | 2 | 4 | 4 | All fixed (commit c9942a9), 47 tests |
| 3 | Round-2 fixes | 8 (6 reproduced) | 0 | 2 | 6 | All fixed, 49 tests |
| 4 | Watchers + kill switch (new) | 12 | 5 | 5 | 2 | All fixed, 65 tests |
| 5 | Round-4 fixes | 10 (7 reproduced) | 2 | 5 | 3 | All fixed, 67 tests |
| 6 | Round-5 fixes | 6 | 0 | 2 | 4 | All fixed, 69 tests |
| 7 | Signed AI identities (new) | 8 | 0 | 5 | 3 | All fixed, 75 tests |

The trend (5, then 2, then 0 High findings) says the core is converging. It doesn't say it's finished: each round still
found real bugs. Next checks: a cross-model review by Gemini once the duo is running, and a full review again whenever
the server, agent harness or client is added on top.

Rounds 4-5 (watchers, 2026-12-13). Round 4 Highs: re-filing a plan reset its counters; any user could sign a plan
for another's AI; '..' and doubled slashes dodged bait; B's baseline could be ramped 4.9x a window; the feed's own
timestamps drove the heartbeat. Round 5 Highs: isolation ended at the next pass renewal (now a read-only mark checked
on every request, cleared only by an admin); a misspelt bait name only isolated (now a forgiving spelling is checked
against bait). Design limit kept on purpose: in deployment each watcher must get its own feed; one shared feed would
let a single forgery reach both.
Round 6: no way past the read-only mark, no one-feed cut, no ownership bypass found. Fixed: a folder holding bait
counts as bait; a clock set ahead then back reads as silent watchers; feed fields read once; no gate wired = reads only;
repeat freezes add nothing; dead passes are swept.

## Round 8 (2026-12-13): fresh reviewer on standing, anti-abuse, packs, play
2 High, 5 Medium, 4 Low, all fixed, each with a regression test in `test/review8.test.mjs`.
- High: one second account repeating reuse/fixes lifted standing 1 -> 2.68 (1/k kept growing). Now newest-first 1/2^(k-1), so one person adds at most 2x their weight; a reuse counts once per work and not for work you took part in.
- High: a beneficiary's weight counted help to fakes. Now weighed with the viewer's own reach, and help to the subject excluded.
- Medium: future-dated facts refused with a server clock (5 min skew); held subject shows as new; rate gate forgets only refilled buckets (a spammer can't flush their own); burst watch keeps one entry per sender, clamps the future, caps subjects; `wireHolds` connects the invite chain and burst watch to the ledger (server wiring itself still to build).
- Low: play ignores task-less steps and non-string names; colour fallback for unknown AIs; NaN time/cost refuses; pack names refuse bidi/zero-width/line separators.
- Found clean: pack data can't become markup, script, URL or CSS; signatures cover the whole checked pack; first-party ids reserved.

## Round 9 (2026-12-13): fresh reviewer, Haus v0.1.00 (the EXE, server, MCP tool, room page, build)
- High: none.
- Medium (fixed): an AI could post as "you" and read to other AIs as the person. Names like you/Haus/system now get "(AI)"; the tool labels every line "(AI)" or "the person"; AI bubbles carry an AI tag.
- Medium (fixed): approve carried no id, so a setup suggestion swapped in after the person looked could be applied. Approve now names the suggestion seen; a mismatch is 409.
- Low (fixed): built on Node 22.24.0 (December security release); caps on open pages (20), waiting AI calls (20), AI writes (30/min); data path shown as ~ in diagnostics; `claude mcp add` quoting; room.json and haus.log 0600 off Windows.
- Low (fixed in v0.2.00): node.exe was checked against SHASUMS256 only (now its gpg signature is checked against pinned Node release keys); the tool didn't verify it reached the real Haus (now a proof before every request that carries the secret; `test/claims.test.mjs`). Accepted: unsigned exe; same-user local software can act as the person.
- Found clean: host check, cookie + Origin, timing-safe token, AI vs browser routes, XSS (textContent + CSP), prototype pollution, Claude Desktop config write, traversal, body cap, log forging, exact pins with sha512 lockfile, npm audit 0.

## v0.2.00 (2026-12-13): not yet reviewed
Built by one session; no fresh reviewer has read it. What stands in for a review until round 10: `test/claims.test.mjs`
checks each stated claim against a running service, and found one real fault (the 21st page got 200, not 429). New
surface for round 10: `/ai/hello`, the board and notes routes, `/api/quit`, the read marks, the PE edits in
`tools/build-exe.mjs`, and resedit 3.1.1 / pe-library 2.0.3 (MIT, build-time only, exact pins with sha512 in the lockfile).
