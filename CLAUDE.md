# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Load Bearing is a browser game for practising system design interviews, written in vanilla TypeScript with Vite and no UI framework. It is a static site on GitHub Pages (`base: '/load-bearing/'`) with no backend. The only state it keeps is in `localStorage`. The README covers the rules and the engineering notes in detail.

## Commands

Needs Node 24 (`.nvmrc`).

```sh
npm run dev               # Vite dev server
npm run lint              # eslint
npm run typecheck         # two tsc passes: tsconfig.json (src + test) and tsconfig.node.json (scripts + node-only tests)
npm test                  # vitest run (test/**/*.test.ts)
npm run build             # validates content first (scripts/validate-content.ts), then vite build
npm run test:e2e          # builds, then plays the built site in Chromium via Playwright (e2e/e2e.ts)
npm run test:e2e -- "^timer"            # only the end-to-end tests whose names match the regex
npx vitest run test/game.test.ts        # one file
npx vitest run -t "part of a test name" # one test
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test, build and test:e2e on every push. The end-to-end tests need Playwright's Chromium (`npx playwright install chromium`); they run the engine alongside the page as an oracle, use Playwright's fake clock for the timer, and leave a screenshot of each failure in `.cache/e2e/`. The Pages deploy runs `npm test` before building, because most content rules live in the tests and not in the build's validation.

Local-only scripts:
- `npm run check:links`: fetches every vendor docs link and writes `.cache/link-check.json`. It is kept out of CI because vendor sites make it flaky.
- `npm run content:review`: writes every answer to `docs/superpowers/content-review.md` (git-ignored).
- `npm run record:demo`: builds the site, then plays a fixed-seed round in Chrome via Playwright and converts it to `docs/demo.gif` with ffmpeg.

Debug URLs: `?scenario=<id>&seed=<n>&cloud=<aws|azure|gcp|any>&untimed=1` opens a fixed practice round. `?gallery` shows every part in every mode, for checking layout from 320 to 480 px wide.

## Architecture

There are three layers. The engine knows nothing about the DOM or about display text.

- **`src/engine/`: a pure reducer.** `step(state, action)` in `game.ts` returns `{ state, events }`. There are only three actions: place a part in a zone, continue to the next wave, and a tick with elapsed ms. The engine works with IDs, lanes and cloud names only (`types.ts`). `tray.ts` deals a wave's parts. `rng.ts` is a seeded RNG plus the daily seed from the UTC date. The RNG is drawn **only when a tray is dealt, never on a tick**, so frame rate cannot change a round and every player gets the same daily round. Keep it that way.
- **`src/content/`: the game's data, in JSON.** `concepts.json` holds each concept with its lane and, per cloud, the service name, a short tile label, the docs URL and the date it was checked, or `{ none }` where the cloud has no managed service. `scenarios/*.json` holds each scenario's waves (needs with reasons, `alsoAccepted` alternatives, decoys) and its `edges` (arrows, with `unless` to hide a shortcut). `raw.ts` imports the files. `model.ts` turns them into runtime content (`assembleContent`) and engine views (`toCatalogue`, `toEngineScenario`) **without zod**, so the browser never loads zod. `schema.ts` holds the zod schemas (`parseContent`). They are used only by the build script, the other scripts and the tests, and the type check fails if they drift from `model.ts`. `validate-content.ts` also fails if `assembleContent` output differs from the zod-parsed output (the schema trims strings).
- **`src/ui/` and `src/main.ts`: the DOM.** `main.ts` owns the round loop (requestAnimationFrame ticks capped at 250 ms, pause, visibility) and turns engine events into DOM updates and screen-reader announcements. `board.ts` (`DesignBoard`) renders the zones and parts. `arrows.ts` is a pure layout module: `visibleArrows` picks which edges to show, and the router draws each arrow through the gaps around every other box from measured rects. `input.ts` handles drag, tap-to-place and keyboard. `text.ts` builds the player-facing strings. `screens.ts` builds the start, HUD, interviewer card, pause, debrief and gallery screens. Pure helpers in `ui/` (input, round, text, storage, share, arrows) are unit-tested in the Node environment. There is no jsdom.

### Tests that matter for content edits

`test/content.test.ts` plays the game. It checks every reference, the tile text limits (a concept's `tile` label is one line of at most 15 characters, and a cloud's `short` name at most 2 lines of 12), shared names, wrong-cloud decoys, and that every needed part has an arrow. It also simulates every scenario in every cloud mode across 200 seeds: perfect play must clear every wave with no mistakes, and random or idle players must always end the round. Engine tests use the hand-made catalogue in `test/helpers/fixture.ts`, not the real content.

### Adding a scenario

Add a JSON file to `src/content/scenarios/`, import it in `src/content/raw.ts` and add it to `scenarios`, and add any new concepts (with each cloud's docs link and checked date) to `concepts.json`. Defensible answers go in `alsoAccepted`, never in the decoys. Then run `npm test`, `npm run check:links` and `npm run content:review`.

## Repo notes

- `docs/HANDOVER.md` and `docs/superpowers/` are private working notes. They are git-ignored, so never commit them.
- The site uses real AWS, Azure and Google Cloud service names, and states that it is not affiliated with those vendors.
