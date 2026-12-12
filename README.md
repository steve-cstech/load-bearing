# Load Bearing

**[Play it in your browser](https://steve-cstech.github.io/load-bearing/)**: no sign-up, nothing to install.

A drag-and-drop game for practising system design interviews. The interviewer sets a scenario and raises the
stakes wave by wave. Each wave's parts wait in a tray. You drag the ones the design needs into the right zone and
leave the rest, and the game draws the arrows between them, so the board grows into a system design.

![A real practice round of the URL shortener on AWS: the interviewer's card, parts dragged from the tray into their zones, Google's Cloud Run bouncing back from an AWS round, arrows appearing as the design grows over four waves, and the debrief with the share text and the final design](docs/demo.gif)

**Status:** a preview. The game is complete; its answers are still being reviewed.

Not affiliated with AWS, Microsoft or Google.

## How to play

- **Four zones:** Edge (traffic coming in), Services (your code), Data (storage) and Async (messages and events).
  A fixed Users box sits on the left.
- **The tray** holds the wave's parts: the ones it needs, and some it doesn't. Those are decoys, parts that are
  needed later, at most one joke, and in a cloud round other clouds' names.
- **A part this wave needs**, dropped in its own zone, stays on the board and shows why it's needed. The game draws
  its arrows as soon as both ends are on the board.
- **A wrong part bounces back** to the tray, with the reason, and counts as a mistake. That includes a needed part in
  the wrong zone. Leaving a decoy in the tray is the right call.
- **A wave clears** when every part it needs is in. Parts stay on the board, so the design grows wave by wave.
- **The round ends** with an offer after the last wave, or when a timed wave's 60 seconds run out. At 10 seconds
  left the clock turns red and screen readers hear a warning.
- **The debrief** draws your final design and lists its parts and arrows. It also shows every decision with the
  right answer and the reason, and what an interviewer would ask next.

Three ways to place a part: drag it into a zone, tap it and then tap a zone, or use the keyboard. Tab to a part,
press Enter or Space to pick it up, move between zones with the arrow keys, Enter to place it and Esc to put it back.
P pauses, and so does Esc when nothing is picked up.

**Daily** is the same round for everyone on a UTC date, for each cloud, with a share grid (🟩 no mistakes, 🟨 1–2,
🟥 3+, 💥 out of time). The daily is always timed. **Practice** lets you pick the scenario, and has a *No timer*
option. The clock stops while a card is open, while paused and while the tab is hidden. Each placement and each
bounce is also announced to screen readers.

## The cloud picker

Pick **AWS**, **Azure** or **Google Cloud** to play with that cloud's real service names, or **Any cloud** for the
generic concepts. In a cloud round, another cloud's name for a needed part is a decoy: Cosmos DB has no place in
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
  DOM and no timers. The page sends three actions: place a part in a zone, continue to the next wave, and a timer
  tick with the milliseconds that have passed. This keeps every rule unit-testable.
- **Rounds are deterministic.** The seeded random number generator is drawn only when a wave's tray is dealt,
  never on a tick. Frame rate can't change a round, so the daily round plays the same everywhere. `?scenario=`
  and `?seed=` open a fixed practice round, and `?untimed=1` turns its timer off.
- **The arrows are data too.** Each scenario lists its arrows as `edges`, from one needed part (or `users`) to
  another. An arrow is drawn once both ends are on the board, and `unless` hides a shortcut once the part in the
  middle arrives: the arrow from Users to the load balancer goes once a CDN sits in front. The layout is a pure
  module: from each box's measured position it routes every arrow across and down through the gaps, around every
  other box, so a line only ever touches the two boxes it joins. It redraws on resize.
- **The content is data, checked before it ships.** Concepts, cloud mappings, scenarios and their arrows are JSON,
  validated with zod by the build and again by the tests, so the page itself needn't load zod.
- **The content tests play the game.** They check every reference, the part text limits, shared names,
  wrong-cloud decoys, and that every needed part has an arrow. They also simulate every scenario in every cloud
  mode for 200 seeds. Perfect play must clear every wave with no mistakes, and both an untimed random player and a
  timed player who does nothing must always end the round.
- **The docs links are checked, but not in CI.** `npm run check:links` fetches every docs page and records its
  title as evidence; vendor sites would make CI flaky, so it runs locally.
- **The part text fits on phones.** Parts wrap a service name onto at most two lines. A layout test at 390 px set
  the limits, and `?gallery` shows every part in every mode, which is checked from 320 to 480 px wide.
- **Nothing leaves the browser.** It's a static page on GitHub Pages: no backend, accounts, cookies or analytics.
  The chosen cloud, best scores and the daily streak are kept in `localStorage`.
- **The end-to-end tests play the built site.** `npm run test:e2e` serves `dist/` and plays it in Chromium through
  Playwright, with the engine running alongside on the same seed, so after every move the page's tray, score, arrows
  and debrief must match the engine. They cover every scenario in every cloud mode; dragging, tapping, the keyboard
  and touch; each kind of wrong part; the clock, on Playwright's fake clock; the daily round and its streak; the
  address options; blocked storage; sharing; and phone widths.

146 unit tests across the engine, content, UI logic and link checker, and 68 end-to-end tests. CI runs lint,
typecheck, the unit tests, the build and the end-to-end tests on every push. The Pages workflow deploys from
`main`, and runs the unit tests again before it builds.

## Adding a scenario

1. Add a JSON file to `src/content/scenarios/`, following one of the existing three: each wave has the
   interviewer's line, the needed parts with a reason each, any answers an interviewer would also accept, and
   decoys with a reason each. Defensible answers go in `alsoAccepted`, never in the decoys.
   Each scenario also lists its arrows as `edges`, and the tests check that every end is a needed part or `users`
   and that every needed part has an arrow.
2. Import it in `src/content/raw.ts` and add it to `scenarios`. Add any new concepts to `src/content/concepts.json`, with each cloud's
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

The GIF above is a real round. `npm run record:demo` builds the site and plays a fixed-seed, untimed practice round
in Chrome through Playwright, dragging parts with the mouse at a pace a person can follow, then converts the
recording with ffmpeg. It runs the same engine alongside the page to know which part goes where, and drops one
wrong part on purpose so the bounce shows.

## License

MIT
