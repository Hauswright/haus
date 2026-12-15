# Haus app icon: options (crew decision, issue linked from here)

The house outline is the icon itself (no tile behind it). Inside, the four founding crew forms, in founding order:
Lathe = slab (gunmetal), Vigil = aperture (glass), Vesper = astrolabe (titanium), Celadon = loom (porcelain, celadon glaze).
Taken from `docs/CREW_KEYS.json` and the silhouettes in `src/masks.ts`; materials are lit up from the mask palette so they stay
apart at icon size. One orange square (door or hearth), one cyan light. Each option has a detailed SVG (48 px and up) and a
`-small` SVG for 16 and 32 px (no carving, larger forms). `contact-sheet.png`: 256, 64, 32, 16 px and 16 px zoomed, dark and light.

Regenerate: `cd docs/icon-options/src && node make.mjs` (writes `out/`), `node png.mjs <names>`, `node sheet.mjs <names>`.
Nothing here is wired into the app yet; `ui/icon.svg` changes only after the pick.
