/**
 * Records docs/demo.gif from a real round: `npm run record:demo`. Needs ffmpeg on the PATH.
 *
 * It builds the site, serves it, and plays a fixed-seed practice round in Chrome with key presses, at a pace a person
 * can follow. The same engine runs here alongside the page with the same seed, so the script always knows what the
 * falling tile is; the page itself is never read or changed. It makes one deliberate mistake in wave 1, so the GIF
 * shows debt being created and then paid off by a clean wave.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { build, preview } from 'vite';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { toCatalogue, toEngineScenario } from '../src/content/model';
import { classify, newRound, step, type Action, type GameState } from '../src/engine/engine';
import { LANES } from '../src/engine/types';

/** Validated here too, so a script run straight after an edit reports a broken file clearly. */
const content = parseContent(rawContent);

const SCENARIO = 'url-shortener';
const MODE = 'aws';
const SEED = 42;
const SIZE = { width: 840, height: 540 };
const OUT = 'docs/demo.gif';
const MAX_BYTES = 3 * 1024 * 1024;
const FPS = 5;
/** The 🟨 grade's yellow as Chrome draws it on macOS, sampled from a recording. */
const GRADE_YELLOW = '0xf4c519';

const KEY: Record<Exclude<Action['type'], 'moveTo'>, string> = {
  tick: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  drop: ' ',
  bin: 'ArrowUp',
  continue: 'Enter',
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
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
  const page = await context.newPage();
  await page.goto(`${base}?scenario=${SCENARIO}&seed=${SEED}&cloud=${MODE}&untimed=1`);

  const scenario = content.scenarios.find((s) => s.id === SCENARIO)!;
  const catalogue = toCatalogue(content);
  let state: GameState = newRound({ scenario: toEngineScenario(scenario), catalogue, mode: MODE, seed: SEED });
  let mistakeMade = false;

  async function press(page: Page, type: Exclude<Action['type'], 'moveTo'>, wait = 260): Promise<void> {
    await page.keyboard.press(KEY[type]);
    state = step(state, { type } as Action).state;
    await pause(wait);
  }

  await pause(1800);
  for (let i = 0; i < 300 && state.phase !== 'over'; i++) {
    if (state.phase === 'between') {
      await press(page, 'continue', 500);
      continue;
    }
    const f = state.falling!;
    await press(page, 'tick', 200);
    await press(page, 'tick', 200);
    const outcome = classify(state, f.tile);
    const own = LANES.indexOf(catalogue.concepts[f.tile.concept].lane);
    const keep = outcome === 'needed' || (!mistakeMade && state.wave === 0 && outcome === 'decoy');
    if (!keep) {
      await press(page, 'bin', 1000);
      continue;
    }
    if (outcome !== 'needed') mistakeMade = true;
    while (state.falling && state.falling.lane < own) await press(page, 'right', 180);
    while (state.falling && state.falling.lane > own) await press(page, 'left', 180);
    await press(page, 'drop', 1200);
    if ((state.phase as GameState['phase']) === 'between') await pause(1500);
  }

  // Hold on the top of the debrief: the result, the wave grades and the share text.
  await pause(4500);
  const video = page.video()!;
  await context.close();
  await browser.close();
  await server.close();

  const webm = await video.path();
  // A flat UI compresses best with few colours, no dithering, and only the changed part of each frame encoded.
  // A shared palette that small drops the yellow of the 🟨 wave grade (it covers too few pixels), so that yellow,
  // measured from a recording, is written into the palette's last, unused slot.
  const scale = `fps=${FPS},scale=720:-1:flags=lanczos`;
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
