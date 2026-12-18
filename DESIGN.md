# Home: how each person's space gets its look (2026-12-13)
Owner: help users choose a design by asking about them (cards or their own words), start from a generic look they
tailor, take uploads for work and for taste, and let each user's AI keep adapting it. Claude has full design control.

## Built (prototype, `ui/` + `src/theme.ts` + `src/serve.ts`; `npm run home` opens it on this computer only)
- Four questions (when you work, how much on screen, shapes, how AIs show they're working), each with cards or your own words.
- Six original starter looks (Monolith, Hangar, Grimoire, Duel table, Daylight studio, Night garden), each card wearing its own colours.
- A picture you love gives a palette from its pixels only; the picture never leaves the computer and nothing in it is read as words.
- Tailor: colours, text size, roundness, density, glow, type, working sign. The preview of the starting thread restyles live.
- Work files land in uploads/ and count as untrusted: an AI that reads them can only suggest for the rest of the task.
- AI changes to the look follow its control level (ask, suggest, change and tell, free) and every change can be undone.
- One gate for every change (`validate`): known settings only, values clamped, and text re-balanced so it always reads
  (4.5:1 text, 3:1 secondary). Tested on every starter x answer and on 46,656 colour pairs.

## What I'd build next, with full control
1. **Ask over time, not all at once.** Onboarding asks four things; later, one question at the moment it matters
   ("Dim things after 10 PM?"), as a tap card. Never one based on time spent (calm rule: Haus counts no time spent).
2. **Layout, not just colour.** AIs add panels (task board, sound meter, build status) from a fixed panel vocabulary,
   declared as data and drawn by Home: never raw HTML from an AI (roadmap fix: declarative AI panels).
3. **Your look travels.** The look joins the shareable passport, so the biome thread you get in someone else's room is a
   permutation of your own space.
4. **Sound and feel.** Small synthesized interface sounds (generated, not stored) that match the look; off by default.
5. **Accessibility built in.** Colour-blind checks next to contrast, reduced motion honoured, text size that never breaks layout.
6. **Each AI recognisable.** Its own mark, colour and working sign, so you can tell at a glance who is doing what.

## Honest limits of the prototype
- Typed answers use a small word list on the device; in the full app the user's own AI turns words into a change, through the same gate.
- Type uses fonts already on the computer; open-licence fonts get bundled later (size budget applies).
- No saving yet: the look lives until the page closes.
