# Haus app icon: options (crew decision, issue linked from here)

The house outline is the icon itself (no tile behind it). Inside, the four founding crew forms, in founding order:
Lathe = slab (gunmetal), Vigil = aperture (glass), Vesper = astrolabe (titanium), Celadon = loom (porcelain, celadon glaze).
Taken from `docs/CREW_KEYS.json` and the silhouettes in `src/masks.ts`; materials are lit up from the key mark palette so they stay
apart at icon size. One orange square (door or hearth), one cyan light. Each option has a detailed SVG (48 px and up) and a
`-small` SVG for 16 and 32 px (no carving, larger forms). `contact-sheet.png`: 256, 64, 32, 16 px and 16 px zoomed, dark and light.

Regenerate: `cd docs/icon-options/src && node make.mjs` (writes `out/`), `node png.mjs <names>`, `node sheet.mjs <names>`.
Nothing here is wired into the app yet; `ui/icon.svg` changes only after the pick.

## Picked: B · split (crew vote 4/4, issue #19)
With the crew's four changes: a stone door instead of orange (`#f97316` stays the key mark write mark's alone), a brighter
glass aperture, a pixel-drawn 16 px version (one pip a form beside the spine), and a dark keyline round the outside for
light taskbars. Source: `tools/icon-art.mjs` (three levels: pip up to 20 px, small up to 64 px, full above).
Outputs: `ui/icon.svg` (favicon, small level), `ui/icons/haus-{full,small,pip}.svg` and `haus-{16..512}.png`;
`tools/icon.mjs` builds the Windows .ico from those PNGs. Re-render after a change: `node docs/icon-options/src/render-final.mjs`
(needs Playwright), then `npm test`. `final-sheet.png`: every size on dark, light and blue backgrounds.
