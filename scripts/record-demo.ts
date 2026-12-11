/**
 * Records docs/demo.gif from a real round: `npm run record:demo`. Needs ffmpeg on the PATH.
 *
 * It builds the site, serves it, and plays a fixed-seed practice round in Chrome, then turns the video into a GIF.
 * The falling game's key-steering loop went with the falling engine; playing the drag-and-drop round is still to come
 * (Task 8 of the drag-and-drop plan), so for now the script stops with an error once the page is open.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { chromium, type Browser } from 'playwright';
import { build, preview } from 'vite';

const SCENARIO = 'url-shortener';
const MODE = 'aws';
const SEED = 42;
const SIZE = { width: 840, height: 540 };
const OUT = 'docs/demo.gif';
const MAX_BYTES = 3 * 1024 * 1024;
const FPS = 5;
/** The 🟨 grade's yellow as Chrome draws it on macOS, sampled from a recording. */
const GRADE_YELLOW = '0xf4c519';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

/** Plays the round in the page. */
async function playRound(): Promise<void> {
  throw new Error('Rewritten in Task 8: the demo needs a drag-and-drop player.');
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

  await pause(1800);
  await playRound();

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
  console.log(`Wrote ${OUT}: ${(bytes / 1024 / 1024).toFixed(2)} MB.`);
  if (bytes >= MAX_BYTES) {
    console.error('The GIF is 3 MB or more: lower the frame rate or the size.');
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
