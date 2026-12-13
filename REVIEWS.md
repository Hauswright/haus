# Independent reviews of Home v0 (2026-12-13)
Each round: a fresh reviewer with no part in writing the code read it cold, reproduced what it could by running code,
and every finding was fixed with a test that fails without the fix.

| Round | Scope | Findings | High | Medium | Low | Result |
|---|---|---|---|---|---|---|
| 1 | Whole core | 15 (13 reproduced) | 5 | 9 | 1 | All fixed (commit f481907), 25 -> 40 tests |
| 2 | Round-1 fixes | 10 (7 reproduced) | 2 | 4 | 4 | All fixed (commit c9942a9), 47 tests |
| 3 | Round-2 fixes | 8 (6 reproduced) | 0 | 2 | 6 | All fixed, 49 tests |

The trend (5, then 2, then 0 High findings) says the core is converging. It doesn't say it's finished: each round still
found real bugs. Next checks: a cross-model review by Gemini once the duo is running, and a full review again whenever
the server, agent harness or client is added on top.
