/**
 * Records docs/demo.gif from a real round: `npm run record:demo`. Needs ffmpeg on the PATH.
 *
 * It builds the site, serves it, and plays a fixed-seed, untimed practice round in Chrome by dragging parts with the
 * mouse, at a pace a person can follow. The same engine runs here alongside the page with the same seed, so the script
 * always knows which part in the tray is needed and which zone it goes in. It makes one deliberate wrong drop in
 * wave 1, so the GIF shows a part bouncing back. The round ends on the debrief, which scrolls down to the final design.
 *
 * The page's own code is never changed. The one addition is a drawn mouse pointer, because a recorded browser shows
 * none, and without it the moves between drags are invisible.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { build, preview } from 'vite';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { toCatalogue, toEngineScenario } from '../src/content/model';
import { classify, newGame, step, type GameState } from '../src/engine/game';
import type { Lane, Tile } from '../src/engine/types';

/** Validated here too, so a script run straight after an edit reports a broken file clearly. */
const content = parseContent(rawContent);

const SCENARIO = 'url-shortener';
const MODE = 'aws';
const SEED = 42;
const SIZE = { width: 840, height: 620 };
const OUT = 'docs/demo.gif';
const MAX_BYTES = 3 * 1024 * 1024;
const FPS = 6;
/** The 🟨 grade's yellow as Chrome draws it on macOS, sampled from a recording. */
const GRADE_YELLOW = '0xf4c519';

/** A pointer drawn on the page, since a recorded browser shows none. It ignores the mouse, so it can't catch a drop. */
const POINTER_SCRIPT = `
  addEventListener('DOMContentLoaded', () => {
    const p = document.createElement('div');
    p.setAttribute('aria-hidden', 'true');
    p.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;z-index:2147483647;pointer-events:none;' +
      'transform:translate(-100px,-100px);background:#111;border:2px solid #fff;border-radius:0 50% 50% 50%;' +
      'box-shadow:0 1px 3px rgba(0,0,0,.4)';
    document.body.append(p);
    addEventListener('pointermove', (e) => { p.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
  });
`;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

/** The centre of the element `selector` matches. */
async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`Nothing on the page matches ${selector}.`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Moves the mouse in small steps, so the drag reads as a hand moving rather than a jump. */
async function glide(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, ms: number): Promise<void> {
  const steps = Math.max(2, Math.round(ms / 40));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await page.mouse.move(from.x + (to.x - from.x) * ease, from.y + (to.y - from.y) * ease);
    await pause(ms / steps);
  }
}

async function main(): Promise<void> {
  await build({ logLevel: 'warn' });
  const server = await preview({ preview: { port: 4174, strictPort: true }, logLevel: 'warn' });
  const base = server.resolvedUrls?.local[0] ?? 'http://localhost:4174/load-bearing/';
  const videoDir = '.cache/demo-video';
  rmSync(videoDir, { recursive: true, force: true });

  const browser = await launch();
  const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: videoDir, size: SIZE }, colorScheme: 'light' });
  await context.addInitScript(POINTER_SCRIPT);
  const page = await context.newPage();
  await page.goto(`${base}?scenario=${SCENARIO}&seed=${SEED}&cloud=${MODE}&untimed=1`);

  const scenario = content.scenarios.find((s) => s.id === SCENARIO)!;
  const catalogue = toCatalogue(content);
  let state: GameState = newGame({ scenario: toEngineScenario(scenario), catalogue, mode: MODE, seed: SEED, timed: false });
  let wrongDropMade = false;
  let mouse = { x: SIZE.width / 2, y: SIZE.height - 40 };
  await page.mouse.move(mouse.x, mouse.y);

  /** Drags `tile` from the tray to `zone` and drops it, and plays the same move in the engine here. */
  async function drag(tile: Tile, zone: Lane): Promise<void> {
    const from = await centre(page, `[data-uid="${tile.uid}"]`);
    await glide(page, mouse, from, 400);
    await pause(250);
    await page.mouse.down();
    const to = await centre(page, `[data-zone="${zone}"]`);
    await glide(page, from, to, 700);
    await pause(250);
    await page.mouse.up();
    mouse = to;
    state = step(state, { type: 'place', uid: tile.uid, zone }).state;
  }

  await pause(1800);
  for (let i = 0; i < 100 && state.phase !== 'over'; i++) {
    if (state.phase === 'between') {
      // The interviewer's card: read it, then click Start or Continue.
      const button = await centre(page, '.overlay .card button.primary');
      await glide(page, mouse, button, 500);
      mouse = button;
      await pause(state.wave === 0 ? 1800 : 1400);
      await page.mouse.click(button.x, button.y);
      state = step(state, { type: 'continue' }).state;
      await pause(900);
      continue;
    }
    if (!wrongDropMade) {
      // A plausible mistake: a part that isn't needed, dropped in the zone it would belong to. A plain decoy if the wave
      // has one; this seed's wave 1 has only a joke and another cloud's name, so it's Google's Cloud Run.
      const notNeeded = state.tray.filter((t) => classify(state, t) !== 'needed');
      const wrong = notNeeded.find((t) => classify(state, t) === 'decoy' && !catalogue.jokes.includes(t.concept)) ?? notNeeded[0];
      if (wrong) {
        await drag(wrong, catalogue.concepts[wrong.concept].lane);
        wrongDropMade = true;
        // Long enough to read the reason it bounced.
        await pause(2200);
        continue;
      }
    }
    const needed = state.tray.find((t) => classify(state, t) === 'needed');
    if (!needed) throw new Error(`Wave ${state.wave + 1} has no needed part left in the tray.`);
    const before = state.wave;
    await drag(needed, catalogue.concepts[needed.concept].lane);
    // A pause to see the arrows drawn, and longer when the wave clears.
    await pause(state.wave !== before || (state.phase as GameState['phase']) === 'over' ? 1600 : 800);
  }
  if (state.result !== 'offer') throw new Error(`The round ended with ${state.result ?? 'no result'}, not an offer.`);

  // The debrief: hold on the result, the wave grades and the share text, then scroll to the final design and hold,
  // with the pointer moved out of the way.
  await page.locator('.debrief h1').waitFor();
  await pause(3500);
  await page.mouse.move(SIZE.width - 12, SIZE.height - 12);
  await page.evaluate(() => {
    const heading = [...document.querySelectorAll('.debrief h2')].find((el) => el.textContent === 'Your final design');
    heading?.scrollIntoView({ block: 'start' });
  });
  await pause(5000);

  const video = page.video()!;
  await context.close();
  await browser.close();
  await server.close();

  const webm = await video.path();
  // A flat UI compresses best with few colours, no dithering, and only the changed part of each frame encoded.
  // A shared palette that small drops the yellow of the 🟨 wave grade (it covers too few pixels), so that yellow,
  // measured from a recording, is written into the palette's last, unused slot.
  // The recorded video flickers a little even when nothing moves, which would make every frame differ. A temporal
  // denoise settles it, and frames left unchanged are then dropped (at most FPS in a row, so long holds keep their
  // length): the GIF stores only the frames where something happens.
  const scale = `hqdn3d=0:0:8:8,fps=${FPS},scale=720:-1:flags=lanczos,mpdecimate=max=${FPS}`;
  const pal = '.cache/demo-palette.png';
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
  ff(['-ss', '0.6', '-i', webm, '-vf', `${scale},palettegen=max_colors=47:stats_mode=diff`, pal]);
  const withYellow = '.cache/demo-palette-yellow.png';
  ff(['-i', pal, '-vf', `format=rgb24,drawbox=x=15:y=15:w=1:h=1:color=${GRADE_YELLOW}:t=fill`, withYellow]);
  mkdirSync('docs', { recursive: true });
  ff(['-ss', '0.6', '-i', webm, '-i', withYellow, '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`, OUT]);
  const bytes = statSync(OUT).size;
  console.log(`Wrote ${OUT}: ${(bytes / 1024 / 1024).toFixed(2)} MB, result: ${state.result}, score ${state.score}.`);
  if (bytes >= MAX_BYTES) {
    console.error('The GIF is 3 MB or more: lower the frame rate or the size.');
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
