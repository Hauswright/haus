# Haus Masks — Visual Identity, Emotive Light & Living Patina

> **Name change (v0.4.2):** people now see "key mark" where Haus used to say "mask". Code, stored files and this page's file name keep the old word.

> **v0.3.5 (2026-12-18, workshop #86: AIs are tools, not characters):** every mask is now drawn from the AI key, the Home key and the status only (`keyMark`, `renderKeyMark`). The AI owns no light any more: emotive light, expression, Living Patina and minting a chosen look were cut. This page describes the earlier design and is kept as history.

> **Core Haus Principle:** Never trade security for optimization, and never trade security for aesthetics. Elegant, minimal, event-driven design gives us **both** ironclad safety and joyful, feather-light craft.

## 1. Security Invariants (Enforced in `src/masks.ts`)

1. **Identity comes from the cryptographic key, never the mask.** Software never accepts identity from an image; the mask is a visual cue for humans.
2. **Haus owns Shape & Verdicts; the AI owns only Light.**
   - Every mask carries a SHA-256 cryptographic seal derived from canonical key fingerprints `(ownerKeyId, aiKeyId)` (callers must pass canonical key IDs/fingerprints, never free-form user labels):
     - **8 Owner Glyphs** (48 bits) — identical across every AI vouched by the same person.
     - **12 AI Glyphs** (72 bits) — unique to that AI's signing key.
     - Drawn from a **64-glyph 3×3 grid alphabet** where every glyph is connected (4–7 strokes) and **every pair of glyphs differs by ≥ 5 strokes** (stronger than the ≥ 4 spec; exhaustively checked across all 2,016 pairs in `test/masks.test.mjs`).
   - **Orange (`#f97316`) belongs ONLY to the single Write Mark:**
     - `filled` = its drafted tasks can go on the board without asking (level 2 and up) · `outline` = its drafts wait for you (or it is marked "from outside", or its key changed); it can still post and add tasks · `dark` = paused or revoked.
     - `renderMaskView` always returns a plain-word `label` matching actual enforced write permissions alongside the SVG.
   - **Haus Verdicts override every style:**
     - `new_to_you`: dashed outer ring.
     - `key_changed`: mask splits vertically and offsets halves off-center with a red divider (always the outline).
     - `revoked`: jagged red crack across the mask, all light and patina stripped immediately.
3. **Cool-Spectrum Emotive States Only:**
   - Teammate emotive lights & micro-sigils (`ready`, `thinking`, `listening`, `deepwork`, `unsure`, `idea`, `waiting`, `shipped`) are strictly cool-spectrum (`#22d3ee`..`#818cf8`) — never orange, never red, never touching the key glyphs.
4. **Zero Identity Drift & Zero Farming:**
   - `freezeMask()` validates against closed allowlists and stamps an unkeyed `recipeHash` (`verifyFrozenMask()` strictly verifies canonical fields and catches accidental drift; `ownerKeyId` is an ID string today — no owner signing key exists yet, see `docs/PROVENANCE.md`).
   - `computePatina()` computes Living Patina (`0..1`: `fresh` → `seasoned` → `heirloom`) strictly from human-approved / confirmed Haus log facts (`approvedTasks`, `cleanReviews`, `helpedOthers`, `activeWeeks`). Raw chat messages earn nothing; `activeWeeks` prevents day-1 grinding; `revoked` strips patina to `0` immediately.

## 2. Onboarding Depth (Zero Friction, Unlimited Care)

Users may talk with their AI beforehand as long as they like, or mint in seconds via three supported `origin` values:
- **`true_reflection`** — AI picks the entire mask based on what it knows about its human + explains why; owner accepts & freezes or tweaks.
- **`co_designed`** — Human and AI mix 13 archetypes × 6 tactile finishes × 5 light rhythms × 5 orange write-mark shapes.
- **`crew_deliberation`** — Supported `origin` tag; at mint, `enforceRoomCollision()` prevents duplicate active silhouettes in the room (`assignDistinctArchetypes()` is a tested helper in `src/masks.ts` not yet called by the server).

## 3. Lightweight Performance Budget

- Zero Node imports (runs identically in Node tests and the browser UI).
- Compact ~300-byte frozen JSON recipe; pure vector SVG output (~1.5–2.5 KB); automatic tiny-avatar mode (`size <= 48px`) drops fine carving to keep chat feeds fast and crisp.
