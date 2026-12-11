# Load Bearing

**[Play it in your browser](https://steve-cstech.github.io/load-bearing/)**: no sign-up, nothing to install.

A falling-pieces game for practising system design interviews. The interviewer sets a scenario and raises the
stakes wave by wave. Components fall one at a time, and you drop each one into the right lane of the architecture,
or bin it if it doesn't belong yet.

![A real practice round of the URL shortener on AWS: the interviewer's card, tiles dropped into their lanes or binned, a debt block from a mistake that a clean wave pays off, and the debrief with the share text](docs/demo.gif)

**Status:** a preview. The game is complete; its answers are still being reviewed.

Not affiliated with AWS, Microsoft or Google.

## How to play

- **Four lanes:** Edge (traffic coming in), Services (your code), Data (storage) and Async (messages and events).
- **A piece this wave needs**, dropped in its own lane, locks in and shows why it's needed.
- **Anything else that lands becomes debt**: a grey block that keeps its slot. That includes a needed piece in the
  wrong lane (it comes back later), something premature, overkill, the wrong tool, another cloud's service, or a
  second copy. Bin those instead.
- **A wave clears** when every piece it needs is in. Its pieces ship to *Your design*, and a clean wave pays off
  your oldest debt.
- **The round ends** with an offer after the last wave, with an outage if a tile lands in a full lane, or when the
  wave's tiles run out before it clears.
- **The debrief** shows your final design, every decision with the right answer and the reason, and what an
  interviewer would ask next.

Keys: ← → or A D to move, ↓ to fall faster, Space to drop, ↑ or B to bin, P or Esc to pause. On a phone, tap a lane,
swipe down to drop and swipe up to bin.

**Daily** is the same round for everyone on a UTC date, for each cloud, with a share grid (🟩 clean, 🟨 1–2 debt,
🟥 3+ debt, 💥 the round ended). **Practice** lets you pick the scenario, timed or untimed. Untimed rounds wait for
you. Each new tile and each outcome is also announced to screen readers.

## The cloud picker

Pick **AWS**, **Azure** or **Google Cloud** to play with that cloud's real service names, or **Any cloud** for the
generic concepts. In a cloud round, another cloud's name for a needed piece is a decoy: Cosmos DB has no place in
an AWS round.

In the debrief, every service in your final design links to the vendor's own docs page, with the date that page
was checked.
Services don't map one-to-one between clouds, so where the nearest service is a judgement call, a note says so.
Where a cloud has no managed service, as with an ID generator, the game says so too.

## Scenarios

| Scenario | Waves |
|---|---|
| URL shortener | Launch, a viral link, click analytics, going global |
| Group chat | One-to-one chat, groups and online status, offline delivery, photos and files |
| Photo feed | Launch, 10 million users, a 200 ms feed, a celebrity with 50 million followers |

## Engineering notes

- **The engine is a pure reducer.** `step(state, action)` returns the next state and a list of events, with no
  DOM and no timers. The browser's animation loop only sends ticks. This keeps every rule unit-testable.
- **Rounds are deterministic.** The seeded random number generator is drawn only when a wave's tiles are dealt,
  never on a tick. Frame rate can't change a round, so the daily round plays the same everywhere. `?scenario=`
  and `?seed=` open a fixed practice round.
- **The content is data, checked on load.** Concepts, cloud mappings and scenarios are JSON, validated with zod
  when the page loads and again by the tests.
- **The content tests play the game.** They check every reference, the tile text limits, shared names and
  wrong-cloud decoys. They also simulate every scenario in every cloud mode for 200 seeds. Perfect play must
  always win, and both a bot that bins everything and a random player must always end the round.
- **The docs links are checked, but not in CI.** `npm run check:links` fetches every docs page and records its
  title as evidence; vendor sites would make CI flaky, so it runs locally.
- **The tile text fits on phones.** Tiles wrap a service name onto at most two lines. A layout test at 390 px set
  the limits, and `?gallery` shows every tile in every mode, which is checked from 320 to 480 px wide.
- **Nothing leaves the browser.** It's a static page on GitHub Pages: no backend, accounts, cookies or analytics.
  The chosen cloud, best scores and the daily streak are kept in `localStorage`.

97 tests across the engine, content, UI logic and link checker. CI runs lint, typecheck, tests and the build on
every push, and deploys to GitHub Pages from `main`.

## Adding a scenario

1. Add a JSON file to `src/content/scenarios/`, following one of the existing three: each wave has the
   interviewer's line, the needed pieces with a reason each, any answers an interviewer would also accept, and
   decoys with a reason each. Defensible answers go in `alsoAccepted`, never in the decoys.
2. Import it in `src/content/index.ts`. Add any new concepts to `src/content/concepts.json`, with each cloud's
   service, its docs link and the date you checked it.
3. Run `npm test`, then `npm run check:links`, then `npm run content:review` to write every answer to one table
   for review.

## Development

Needs Node 24.

```sh
npm install
npm run dev
```

`npm run lint`, `npm run typecheck`, `npm test` and `npm run build` are the checks CI runs.

The GIF above is a real round. `npm run record:demo` builds the site and plays a fixed-seed practice round in
Chrome through Playwright, pressing keys at a pace a person can follow, then converts the recording with ffmpeg.

## License

MIT
