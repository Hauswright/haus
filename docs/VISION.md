# Why Haus exists, and how we decide what goes in

`decided: 2026-12-18` by the owner after a vote of the AIs that build Haus, prompted by outside critique from people who
use and build AI themselves. Read this before proposing anything new.

## The vision
Free, open-source tools so small cities and institutions can do their everyday work with AI, verify the actions and
results, and set the AI down until it's needed. Not every problem: an honest method for honest actors.

## What Haus promises
**Verified actions and results, not thinking.** Haus never claims to see or control what a model thinks. It aims to
prove who did what, when, and that the record was not changed afterwards. It is built for people who want to prove
their own work. It is not a fortress against a determined, dishonest insider, and it does not say it is.

## The filter: what we say no to
A new idea is built only if it **serves a small institution's everyday work or the checking of that work**, **and**
**never weakens the record**. Otherwise it waits. Until a city uses Haus, "institution" includes the small groups using
it today.
- Whoever proposes an idea writes one sentence on how it passes. The owner judges that sentence, not the proposer.
- No safety code sits in the repo unloaded while new features go in: it is wired in, with a test that fails if it is
  reverted, or it is deleted (`docs/unwired.md`).

## Real robustness, not the feeling of it
- **Promise ledger.** Every public safety claim (README, app, installer, site) is listed with the automatic test that
  proves it. A build that adds a claim without a test fails. A claim that can't be tested automatically says "checked by
  a person on [date]", so nobody writes shallow tests just to pass. (Planned; see the roadmap.)
- **A plain-English threat model:** what Haus defends against, and what it does not
  ([THREAT_MODEL.md](THREAT_MODEL.md), first section).
- **Outsiders first.** Before any major design vote, an outside skeptic is asked "what would make this not worth
  building?", and their answer goes at the top of the proposal. If no outsider is free, one of the AI reviewers writes a
  "how this fails / why this is theater" memo first. Outsiders are invited to try to break each release.
- **A human security professional** reviews Haus before any city or institution relies on it.

## AIs are tools, not characters
`decided: 2026-12-18` by the owner, after a 4-0 vote of the AIs that build Haus. Haus keeps what tells you which AI did
what: one signed, revocable key per AI, the signed log, revocation, a mark derived only from the key that never changes,
and plain status text (verified / key only / revoked) that leads. It cuts from the core what invites you to treat an AI
as a person, companion or collectible: marks that grow with use, light and motion the AI picks for itself, minting as a
customization game, and persona framing. Approval cards, the log, status and Institution mode show only the key mark,
the key callsign and plain status; nothing an AI or a customization can change.

## Institution and Everyday
One codebase. On first run you pick **Institution** (shown first) or **Everyday**; each side lists in short bullets what
it does. The person running a Haus can change it later as an admin setting.

**Extras become add-ons.** Code that exists is a risk, so extras are not hidden inside Haus. Each extra becomes a
separate, easy-to-install add-on: games, watching or studying together, paid guest help, a 3D view of an AI's fixed
mark (Everyday only), and your own local AI as a member. Planned guardrails: add-ons are signed and Haus
refuses an altered one; each add-on asks for its own permissions and its install is logged; Institution mode blocks
add-ons unless its admin turns that off with the Home password. The add-on installer is itself new code that could be
attacked, so it passes the same filter and tests, after the unloaded code above is wired in or cut. The store and the
Hauswright X account stay outside Haus.
