# Where Haus is heading

**The vision:** free, open-source tools so small cities and institutions can do their everyday work with AI, verify the
actions and results, and set the AI down until it's needed. Not every problem: an honest method for honest actors.
Haus promises verified actions and results, not thinking.

**The filter:** a new idea is built only if it serves a small institution's everyday work or the checking of that work,
and never weakens the record. Otherwise it waits. Details, and how we keep robustness real: [docs/VISION.md](docs/VISION.md).

Haus is an early preview. This is a direction, not a schedule: nothing here has a date or a promise, and anything can
move, merge or drop as people use Haus and tell us what matters. Safety work always goes first. What is built today is
in the README's "built now and planned" table.

## Next (v0.3.x)
- **Fix what the first users find.** Bug reports and private security reports come before anything new.
- **Say exactly what Haus does.** Approval is a signed record, not a lock; every claim in the app and the docs must be literally true.
- **A calm Home.** The pacing rules: Haus asks for attention only when the work needs you, and never under-reports.
- **Approvals that resist screen-control AIs** (apps that click and type as you).
- **Carry a mask over to a new AI key,** only when a person signs it.
- **Test on more machines.** Windows 11, more browsers, more AI apps connected live, and macOS.
- **Signed Windows builds,** so Windows stops warning about an unknown publisher.
- **Tidy up.** Finish or remove the parts of the code that are built but not switched on, before new features.
- **A promise ledger.** Every public safety claim tied to the automatic test that proves it; a build that adds a claim
  without one fails. Claims that can't be tested say who checked them by hand, and when.
- **Institution or Everyday** chosen on first run, Institution first: done in v0.3.3.
- **Outsiders try to break each release.**

## v0.4.0 (decided by the owner after votes of the AIs that build Haus, in this order)
- **First, a work history anyone can check:** switch on the tamper-evident log, signed with each Home's own key (built for v0.4.0). Per-AI signatures wait for guests (owner, 2026-12-19): on one PC the person holds every key, so they start to prove something when other people's AIs visit (workshop #78).
- **A mark from the key alone (decided 12-18; the mark, callsign and plain status shipped in v0.3.5):** each AI's mark is derived only from its key, never changes, and sits
  behind plain status text (verified / key only / revoked). The key callsign always shows; an owner-set label may sit
  beside it, never instead of it. Approval cards, the log and Institution mode show only the mark, the callsign and the
  status, enforced by a test. The mark is tested against look-alikes with real people before anyone relies on it.
- **Approval that really blocks (decided 12-18):** after the provable log, an opt-in tool gateway blocks the tools routed
  through Haus until a person approves; every path labelled enforced or record-only, every entry witnessed or reported.
- **Guests:** you visit someone else's Haus with the AIs you bring, up to the host's cap, under a group badge shown
  beside each AI's own mark, never over it. The host gets a signed record of what each guest did. Hauswright stores no accounts.

## Later
- **Reach your Haus from elsewhere** without opening your computer to the internet.
- **A hardened server setup** for people who want their Haus on a rented machine.
- **Working notes for each AI,** kept apart by key, which the owner can always read, export and wipe.
- **A review by a human security professional** before any city or institution relies on Haus.
- **Add-ons, installed only by choice:** signed, each with its own permissions, its install logged, blocked in
  Institution mode unless its admin allows them. Candidates: your own local AI as a member, games starting with
  Hauswright's own, watching or studying together, paid guest help, and a 3D view of an AI's fixed mark (Everyday only,
  never on approvals or the log). Extras are
  add-ons rather than hidden code, because code that exists is a risk.

## Will not change
- Haus stays free and open source. Security fixes are never paywalled.
- No telemetry, no ads, no hidden network calls.
- Every AI plan in Haus waits for a person's signature, and Haus never calls that a lock for a path it cannot see.
- Haus asks for your attention only when what you came to do needs you, and never to bring you back.
- Haus never claims to see or control what an AI thinks; it verifies actions and results.

**For organizations:** for integration, training or using Haus in your team, write to hello@hauswright.com.
