/**
 * End-to-end tests: `npm run test:e2e`. They serve the built site (dist/) and play it in Chromium through Playwright.
 *
 * The engine runs here alongside the page, with the same seed and the same moves, as an oracle: after every move the
 * page's tray, score, HUD, arrows and design panel must match what the engine says, and the debrief must match its
 * final state. The suite covers every scenario in every cloud mode, each way to place a part (drag, tap, keyboard,
 * touch), every kind of wrong part, the clock (on Playwright's fake clock), the daily round and its streak, the
 * address options, blocked storage, sharing and phone widths.
 *
 * `npm run test:e2e -- <regex>` runs only the tests whose names match. A failing test leaves a screenshot in
 * .cache/e2e/.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { chromium, devices, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright';
import { preview } from 'vite';
import { toCatalogue, toEngineScenario, type ScenarioContent } from '../src/content/model';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { WAVE_MS, classify, newGame, placedConcepts, step, type GameState, type Outcome } from '../src/engine/game';
import { GRADE_MARK, formatPoints, shareText, waveGrades } from '../src/engine/scoring';
import { LANES, MODES, type Lane, type Mode, type Tile } from '../src/engine/types';
import { visibleArrows } from '../src/ui/arrows';
import { dailyRound } from '../src/ui/round';
import { arrowLines, tileFace } from '../src/ui/text';

const OUT = '.cache/e2e';
const PORT = 4191;

const content = parseContent(rawContent);
const catalogue = toCatalogue(content);
const scenarioIds = content.scenarios.map((s) => s.id);

function sc(id: string): ScenarioContent {
  const s = content.scenarios.find((x) => x.id === id);
  if (!s) throw new Error(`No scenario ${id}`);
  return s;
}

const laneOf = (t: Tile): Lane => catalogue.concepts[t.concept]?.lane ?? 'services';

// ───────────────────────── a small runner ─────────────────────────

class Fail extends Error {}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Fail(msg);
}

function eq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Fail(`${msg}\n      expected: ${e}\n      actual:   ${a}`);
}

/** Retries `fn` until it returns true, for checks on a page that updates on the next frame. */
async function until(fn: () => Promise<unknown>, msg: string, timeout = 5000): Promise<void> {
  const end = Date.now() + timeout;
  let last: unknown;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Fail(`Timed out: ${msg}${last instanceof Error ? ` (${last.message})` : ''}`);
}

interface TestContext {
  page: Page;
  ctx: BrowserContext;
}

interface TestOptions {
  context?: BrowserContextOptions;
  /** A script run before the page's own, as a string so the compiler adds no helpers to it. */
  init?: string;
}

const results: { name: string; ok: boolean }[] = [];
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
let browser: Browser;

async function test(name: string, fn: (t: TestContext) => Promise<void>, opts: TestOptions = {}): Promise<void> {
  if (filter && !filter.test(name)) return;
  const started = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts.context });
  if (opts.init) await ctx.addInitScript(opts.init);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  let err: string | null = null;
  try {
    await fn({ page, ctx });
    if (errors.length) throw new Fail(`Browser errors:\n      ${errors.join('\n      ')}`);
  } catch (e) {
    err = e instanceof Fail ? e.message : e instanceof Error ? (e.stack ?? e.message) : String(e);
    await page.screenshot({ path: `${OUT}/${name.replace(/[^a-z0-9]+/gi, '_')}.png`, fullPage: true }).catch(() => {});
  }
  await ctx.close();
  results.push({ name, ok: err === null });
  console.log(`${err === null ? '✔' : '✘'} ${name} (${Date.now() - started} ms)${err === null ? '' : `\n    ${err}`}`);
}

// ───────────────────────── page helpers ─────────────────────────

let BASE = '';
const url = (q: string) => `${BASE}${q}`;
const text = (page: Page, sel: string) => page.locator(sel).first().textContent();
const live = (page: Page) => page.locator('#live').textContent().then((t) => t ?? '');

const trayUids = (page: Page): Promise<number[]> =>
  page.$$eval('.game .tray button.part', (els) => els.map((e) => Number((e as HTMLElement).dataset.uid)));

const trayTexts = (page: Page): Promise<string[]> => page.$$eval('.tray .part', (els) => els.map((e) => e.textContent ?? ''));

const arrowCount = (page: Page, root = '.game'): Promise<number> => page.locator(`${root} .board svg.arrows path[data-arrow]`).count();

async function centre(page: Page, sel: string): Promise<{ x: number; y: number }> {
  const b = await page.locator(sel).first().boundingBox();
  assert(b, `Nothing on the page matches ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const activeZone = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-zone') ?? null);
const activeUid = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.uid ?? null);

/** One way to put a part in a zone. */
type Method = (page: Page, uid: number, zone: Lane) => Promise<void>;

const drag: Method = async (page, uid, zone) => {
  const part = `.tray [data-uid="${uid}"]`;
  await page.locator(part).scrollIntoViewIfNeeded();
  const a = await centre(page, part);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 12, a.y - 12, { steps: 3 });
  const b = await centre(page, `.board [data-zone="${zone}"]`);
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
};

const tap: Method = async (page, uid, zone) => {
  await page.click(`.tray [data-uid="${uid}"]`);
  await page.click(`.board [data-zone="${zone}"]`);
};

const touchTap: Method = async (page, uid, zone) => {
  await page.tap(`.tray [data-uid="${uid}"]`);
  await page.tap(`.board [data-zone="${zone}"]`);
};

async function tabTo(page: Page, sel: string, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) ?? false, sel)) return;
    await page.keyboard.press('Tab');
  }
  throw new Fail(`Tab never reached ${sel}`);
}

const keys: Method = async (page, uid, zone) => {
  await tabTo(page, `.tray [data-uid="${uid}"]`);
  await page.keyboard.press('Enter');
  await until(async () => (await activeZone(page)) === 'edge', 'focus on Edge after picking up');
  for (let i = 0; i < LANES.indexOf(zone); i++) await page.keyboard.press('ArrowRight');
  await until(async () => (await activeZone(page)) === zone, `focus on ${zone}`);
  await page.keyboard.press('Enter');
};

function oracle(scenario: string, mode: Mode, seed: number, timed: boolean): GameState {
  return newGame({ scenario: toEngineScenario(sc(scenario)), catalogue, mode, seed, timed });
}

const continued = (st: GameState) => step(st, { type: 'continue' }).state;
const placedIn = (st: GameState, t: Tile, zone: Lane = laneOf(t)) => step(st, { type: 'place', uid: t.uid, zone }).state;

function find(st: GameState, kind: Outcome): Tile | undefined {
  return st.tray.find((t) => classify(st, t) === kind);
}

function needed(st: GameState): Tile {
  const t = find(st, 'needed');
  assert(t, `wave ${st.wave + 1} has no needed part left`);
  return t;
}

async function clickContinue(page: Page, viaKey = false): Promise<void> {
  await page.locator('.overlay .card button.primary').waitFor({ state: 'visible' });
  if (viaKey) await page.keyboard.press('Enter');
  else await page.click('.overlay .card button.primary');
}

/** Checks the page against the oracle while a wave is being played. */
async function checkPlaying(page: Page, st: GameState, scenarioId: string): Promise<void> {
  const s = sc(scenarioId);
  await until(async () => (await text(page, '.hud-score')) === `${formatPoints(st.score)} pts`, `score ${st.score}`);
  const uids = st.tray.map((t) => t.uid);
  await until(async () => JSON.stringify(await trayUids(page)) === JSON.stringify(uids), 'tray matches the engine');
  eq(await text(page, '.hud-wave'), `Wave ${st.wave + 1}/${s.waves.length} · ${s.waves[st.wave].label}`, 'HUD wave');
  const arrows = visibleArrows(s, placedConcepts(st)).length;
  await until(async () => (await arrowCount(page)) === arrows, `board shows ${arrows} arrows`);
  const lines = await page.$$eval('.design .design-arrows li', (els) => els.map((e) => e.textContent));
  const want = arrowLines(content, s, st.placed);
  eq(lines, want.length ? want : ['None yet'], 'design panel arrows');
  for (const t of st.tray) eq(await text(page, `.tray [data-uid="${t.uid}"] .big`), tileFace(t, content).big, `face of part ${t.uid}`);
}

/** Plays the rest of the round perfectly with `method`, checking every step. Returns the final oracle state. */
async function playPerfect(
  page: Page,
  st: GameState,
  scenarioId: string,
  method: Method,
  o: { viaKey?: boolean; check?: boolean } = {},
): Promise<GameState> {
  const check = o.check ?? true;
  for (let guard = 0; guard < 200 && st.phase !== 'over'; guard++) {
    if (st.phase === 'between') {
      const wave = st.wave;
      await until(async () => ((await text(page, '.overlay .card .eyebrow')) ?? '').startsWith(`Wave ${wave + 1} of`), `card for wave ${wave + 1}`);
      await clickContinue(page, o.viaKey);
      st = continued(st);
      if (check && st.phase === 'placing') await checkPlaying(page, st, scenarioId);
      continue;
    }
    const t = needed(st);
    await method(page, t.uid, laneOf(t));
    st = placedIn(st, t);
    const score = `${formatPoints(st.score)} pts`;
    if (check && st.phase === 'placing') await checkPlaying(page, st, scenarioId);
    else await until(async () => (await text(page, '.hud-score')) === score, 'score after placing');
  }
  return st;
}

type Setup = { scenario: string; mode: Mode } & ({ kind: 'practice' } | { kind: 'daily'; day: number });

/** Checks the debrief against the oracle's final state, and returns the share text. */
async function checkDebrief(page: Page, st: GameState, setup: Setup): Promise<string> {
  const s = sc(setup.scenario);
  await page.locator('.debrief h1').waitFor({ timeout: 5000 });
  eq(await text(page, '.debrief h1'), st.result === 'offer' ? 'Offer made' : `Out of time in wave ${st.wave + 1}`, 'headline');
  eq(await text(page, '.big-score'), `${formatPoints(st.score)} pts`, 'debrief score');
  eq(await text(page, '.grades'), waveGrades(st.waves, s.waves.length).map((g) => GRADE_MARK[g]).join(''), 'grades');
  const share = shareText({
    round: setup.kind === 'daily' ? { kind: 'daily', day: setup.day } : { kind: 'practice' },
    mode: setup.mode,
    scenario: s.title,
    waves: st.waves,
    totalWaves: s.waves.length,
    score: st.score,
  });
  eq(await text(page, 'pre.share-text'), share, 'share text');
  const arrows = visibleArrows(s, placedConcepts(st)).length;
  await until(async () => (await arrowCount(page, '.debrief')) === arrows, `final design shows ${arrows} arrows`);
  eq(await page.locator('.debrief .wave-log li').count(), st.log.length, 'one debrief row per decision');
  eq(await page.locator('.debrief .wave-log li.wrong').count(), st.log.filter((d) => !d.correct).length, 'wrong rows');
  const links = await page.$$eval('.debrief .final-design a', (as) => as.map((a) => [(a as HTMLAnchorElement).href, (a as HTMLAnchorElement).target, (a as HTMLAnchorElement).rel]));
  for (const [href, target, rel] of links) {
    assert(href.startsWith('https://'), `docs link not https: ${href}`);
    eq([target, rel], ['_blank', 'noopener'], `link attributes for ${href}`);
  }
  eq(await page.evaluate(() => document.activeElement?.tagName), 'H1', 'focus on the debrief heading');
  return share;
}

async function startPractice(page: Page, q: string, scenarioId: string): Promise<void> {
  await page.goto(url(q));
  await page.locator('.overlay .card').waitFor();
  eq(await page.title(), `${sc(scenarioId).title} · Load Bearing`, 'document title');
}

async function noSidewaysScroll(page: Page, where: string): Promise<void> {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(sw <= cw, `${where}: the page scrolls sideways (${sw} > ${cw})`);
}

/** The fake clock, paused, so a test moves time itself. Clicks need force: Playwright's stability check waits on frames. */
async function fakeClock(page: Page, iso: string): Promise<void> {
  await page.clock.install({ time: new Date(iso) });
}

async function freeze(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
}

const today = new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const midday = `${today}T12:00:00Z`;

// The fixed rounds most tests use.
const URL_AWS = '?scenario=url-shortener&seed=9&cloud=aws';
const URL_AWS_UNTIMED = `${URL_AWS}&untimed=1`;

// ═════════════════════════ the tests ═════════════════════════

async function startScreenTests(): Promise<void> {
  await test('start: renders, AWS by default, daily matches today', async ({ page }) => {
    await page.goto(url(''));
    await page.locator('.start h1').waitFor();
    eq(await text(page, '.cloud[aria-pressed="true"] .cloud-name'), 'AWS', 'default cloud');
    const d = dailyRound(today, 'aws', scenarioIds);
    assert(d.kind === 'daily', 'daily round');
    eq(await text(page, '.modes .panel h2'), `Daily #${d.day}`, 'daily heading');
    eq(await text(page, '.modes .panel p'), `${sc(d.scenario).title}, AWS. The same round for everyone today.`, 'daily line');
    eq(await page.locator('#scenario option').count(), scenarioIds.length, 'scenario options');
    await page.click('summary');
    assert(await page.locator('details.how[open]').count(), 'How to play opens');
    await noSidewaysScroll(page, 'start');
  });

  await test('start: cloud choice persists, keeps the practice picks and focus', async ({ page }) => {
    await page.goto(url(''));
    await page.selectOption('#scenario', 'photo-feed');
    await page.check('#untimed');
    await page.click('.cloud:has-text("Azure")');
    eq(await text(page, '.cloud[aria-pressed="true"] .cloud-name'), 'Azure', 'Azure pressed');
    eq(await page.evaluate(() => document.activeElement?.textContent?.startsWith('Azure')), true, 'focus kept on Azure');
    eq(await page.inputValue('#scenario'), 'photo-feed', 'scenario kept');
    eq(await page.isChecked('#untimed'), true, 'No timer kept');
    eq(await page.evaluate(() => localStorage.getItem('lb.cloud')), 'azure', 'stored');
    await page.reload();
    eq(await text(page, '.cloud[aria-pressed="true"] .cloud-name'), 'Azure', 'Azure after reload');
    const d = dailyRound(today, 'azure', scenarioIds);
    eq(await text(page, '.modes .panel p'), `${sc(d.scenario).title}, Azure. The same round for everyone today.`, 'daily line for Azure');
  });

  await test('start: a junk stored cloud falls back to AWS', async ({ page }) => {
    await page.goto(url(''));
    await page.evaluate(() => localStorage.setItem('lb.cloud', '"; drop table'));
    await page.reload();
    eq(await text(page, '.cloud[aria-pressed="true"] .cloud-name'), 'AWS', 'fallback');
  });

  await test('start: Start practice plays the picked scenario with no timer', async ({ page }) => {
    await page.goto(url(''));
    await page.selectOption('#scenario', 'group-chat');
    await page.check('#untimed');
    await page.click('button:has-text("Start practice")');
    await page.locator('.overlay .card').waitFor();
    eq(await text(page, '.hud-title'), 'Group chat · AWS · Practice, no timer', 'HUD title');
    eq(await text(page, '.hud-time'), '', 'no clock');
  });
}

async function roundTests(): Promise<void> {
  for (const scenario of scenarioIds) {
    for (const mode of MODES) {
      await test(`round: perfect drag play, ${scenario} / ${mode}`, async ({ page }) => {
        const seed = 1000 + scenarioIds.indexOf(scenario) * 10 + MODES.indexOf(mode);
        await startPractice(page, `?scenario=${scenario}&seed=${seed}&cloud=${mode}&untimed=1`, scenario);
        const st = await playPerfect(page, oracle(scenario, mode, seed, false), scenario, drag);
        eq(st.result, 'offer', 'the engine says offer');
        await checkDebrief(page, st, { kind: 'practice', scenario, mode });
        eq(await text(page, '.debrief .muted'), 'A new best for this scenario and cloud.', 'first result is a best');
      });
    }
  }

  await test('round: perfect tap play (click a part, then a zone)', async ({ page }) => {
    await startPractice(page, '?scenario=photo-feed&seed=7&cloud=gcp&untimed=1', 'photo-feed');
    const st = await playPerfect(page, oracle('photo-feed', 'gcp', 7, false), 'photo-feed', tap);
    await checkDebrief(page, st, { kind: 'practice', scenario: 'photo-feed', mode: 'gcp' });
  });

  await test('round: perfect keyboard-only play (Tab, Enter, arrows, Enter)', async ({ page }) => {
    await startPractice(page, '?scenario=group-chat&seed=11&cloud=azure&untimed=1', 'group-chat');
    const st = await playPerfect(page, oracle('group-chat', 'azure', 11, false), 'group-chat', keys, { viaKey: true });
    await checkDebrief(page, st, { kind: 'practice', scenario: 'group-chat', mode: 'azure' });
  });

  await test(
    'round: perfect touch play on a 390 px phone',
    async ({ page }) => {
      await startPractice(page, '?scenario=url-shortener&seed=5&cloud=aws&untimed=1', 'url-shortener');
      await noSidewaysScroll(page, 'play, card open');
      const st = await playPerfect(page, oracle('url-shortener', 'aws', 5, false), 'url-shortener', touchTap);
      await checkDebrief(page, st, { kind: 'practice', scenario: 'url-shortener', mode: 'aws' });
      await noSidewaysScroll(page, 'debrief');
    },
    { context: { ...devices['iPhone 13'] } },
  );

  await test('round: the same seed deals the same trays', async ({ page }) => {
    const q = '?scenario=photo-feed&seed=424242&cloud=any&untimed=1';
    await startPractice(page, q, 'photo-feed');
    await clickContinue(page);
    const first = await trayTexts(page);
    await startPractice(page, q, 'photo-feed');
    await clickContinue(page);
    eq(await trayTexts(page), first, 'same tray');
  });

  await test('round: an accepted alternative answers the need and the arrows follow it', async ({ page }) => {
    // The URL shortener accepts a relational database for the key-value one, and a CDN for the cache.
    const alternatives = ['relational-db', 'cdn'];
    let st = oracle('url-shortener', 'any', 4, false);
    await startPractice(page, '?scenario=url-shortener&seed=4&cloud=any&untimed=1', 'url-shortener');
    const used: string[] = [];
    for (let guard = 0; guard < 100 && st.phase !== 'over'; guard++) {
      if (st.phase === 'between') {
        await clickContinue(page);
        st = continued(st);
        if (st.phase === 'placing') await checkPlaying(page, st, 'url-shortener');
        continue;
      }
      const options = st.tray.filter((t) => classify(st, t) === 'needed');
      const t = options.find((x) => alternatives.includes(x.concept)) ?? options[0];
      if (alternatives.includes(t.concept)) used.push(t.concept);
      await tap(page, t.uid, laneOf(t));
      st = placedIn(st, t);
      if (st.phase === 'placing') await checkPlaying(page, st, 'url-shortener');
    }
    eq(used, alternatives, 'both alternatives were offered and used');
    await checkDebrief(page, st, { kind: 'practice', scenario: 'url-shortener', mode: 'any' });
  });
}

/** The first untimed setup in which `kind` turns up in a tray, and the wave it turns up in. */
function findKind(kind: Outcome): { scenario: string; mode: Mode; seed: number } | null {
  for (const scenario of scenarioIds)
    for (const mode of MODES)
      for (let seed = 1; seed < 200; seed++) {
        let st = oracle(scenario, mode, seed, false);
        for (let guard = 0; guard < 100 && st.phase !== 'over'; guard++) {
          if (st.phase === 'between') st = continued(st);
          else if (find(st, kind)) return { scenario, mode, seed };
          else st = placedIn(st, needed(st));
        }
      }
  return null;
}

const KIND_MESSAGE: Partial<Record<Outcome, RegExp>> = {
  'wrong-cloud': /is (AWS|Azure|Google Cloud)’s\. This is an? (AWS|Azure|Google Cloud) round\.$/,
  premature: /^Premature: not at this scale yet\. .+ is needed in wave \d \(.+\)\.$/,
  already: /^You already have one\.$/,
  decoy: /.+/,
};

async function bounceTests(): Promise<void> {
  for (const kind of ['decoy', 'wrong-cloud', 'premature', 'already'] as const) {
    const article = kind === 'already' ? 'an' : 'a';
    await test(`bounce: ${article} ${kind} part bounces with its reason and costs 25`, async ({ page }) => {
      const f = findKind(kind);
      assert(f, `no ${kind} part turns up in any tray`);
      let st = oracle(f.scenario, f.mode, f.seed, false);
      await startPractice(page, `?scenario=${f.scenario}&seed=${f.seed}&cloud=${f.mode}&untimed=1`, f.scenario);
      // Play perfectly until the part turns up.
      for (let guard = 0; guard < 100 && !(st.phase === 'placing' && find(st, kind)); guard++) {
        if (st.phase === 'between') {
          await clickContinue(page);
          st = continued(st);
        } else {
          const n = needed(st);
          await tap(page, n.uid, laneOf(n));
          st = placedIn(st, n);
        }
      }
      const wave = st.wave;
      const t = find(st, kind);
      assert(t, `${kind} part in the tray`);
      const before = st.score;
      await drag(page, t.uid, laneOf(t));
      st = placedIn(st, t);
      eq(st.score, Math.max(st.waveStart, before - 25), 'the engine’s score rule');
      await checkPlaying(page, st, f.scenario);
      const m = (await text(page, '.feedback')) ?? '';
      assert(KIND_MESSAGE[kind]?.test(m), `${kind} message: "${m}"`);
      eq(await page.getAttribute('.feedback', 'class'), 'feedback bad', 'shown as a mistake');
      assert(await page.locator(`.tray [data-uid="${t.uid}"].bounce`).count(), 'the part shakes');
      st = await playPerfect(page, st, f.scenario, tap, { check: false });
      await checkDebrief(page, st, { kind: 'practice', scenario: f.scenario, mode: f.mode });
      eq([...((await text(page, '.grades')) ?? '')][wave], '🟨', `wave ${wave + 1} grade`);
    });
  }

  await test('bounce: the wrong zone at the start of a wave keeps the score at 0', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await clickContinue(page);
    let st = continued(oracle('url-shortener', 'aws', 9, false));
    const n = needed(st);
    const wrong = LANES.find((l) => l !== laneOf(n))!;
    await drag(page, n.uid, wrong);
    st = placedIn(st, n, wrong);
    await checkPlaying(page, st, 'url-shortener');
    eq(await text(page, '.hud-score'), '0 pts', 'floored at 0');
    assert(((await text(page, '.feedback')) ?? '').startsWith('Right piece, wrong zone'), 'wrong-zone message');
  });

  await test('bounce: the same part can bounce three times, and the debrief logs each', async ({ page }) => {
    await startPractice(page, '?scenario=group-chat&seed=3&cloud=any&untimed=1', 'group-chat');
    await clickContinue(page);
    let st = continued(oracle('group-chat', 'any', 3, false));
    const t = needed(st);
    for (const z of LANES.filter((l) => l !== laneOf(t))) {
      await tap(page, t.uid, z);
      st = placedIn(st, t, z);
    }
    await checkPlaying(page, st, 'group-chat');
    st = await playPerfect(page, st, 'group-chat', tap);
    await checkDebrief(page, st, { kind: 'practice', scenario: 'group-chat', mode: 'any' });
    eq([...((await text(page, '.grades')) ?? '')][0], '🟥', '3 mistakes is red');
  });
}

async function pointerTests(): Promise<void> {
  const start = async (page: Page): Promise<GameState> => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await clickContinue(page);
    return continued(oracle('url-shortener', 'aws', 9, false));
  };

  await test('pointer: a drop outside every zone puts the part back, with no mistake', async ({ page }) => {
    const st = await start(page);
    const a = await centre(page, `.tray [data-uid="${st.tray[0].uid}"]`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + 5, { steps: 4 });
    assert(await page.locator('.drag-copy').count(), 'a copy follows the pointer');
    assert(await page.locator('.design-board.holding').count(), 'the zones light up');
    await page.mouse.move(5, 5, { steps: 4 });
    await page.mouse.up();
    eq(await page.locator('.drag-copy').count(), 0, 'copy removed');
    eq(await page.locator('.dragging').count(), 0, 'no part left dragging');
    eq(await page.locator('.design-board.holding').count(), 0, 'zones back to normal');
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 0, 'the click after a drag picks nothing up');
    await checkPlaying(page, st, 'url-shortener');
  });

  await test('pointer: a press that moves under 8 px is a tap, and a second tap puts it back', async ({ page }) => {
    const st = await start(page);
    const uid = st.tray[0].uid;
    const a = await centre(page, `.tray [data-uid="${uid}"]`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 4, a.y + 4, { steps: 2 });
    eq(await page.locator('.drag-copy').count(), 0, 'no drag under 8 px');
    await page.mouse.up();
    eq(await page.getAttribute(`.tray [data-uid="${uid}"]`, 'aria-pressed'), 'true', 'picked up');
    eq(await page.locator('.board button.zone:disabled').count(), 0, 'zones enabled while holding');
    await page.click(`.tray [data-uid="${uid}"]`);
    eq(await page.getAttribute(`.tray [data-uid="${uid}"]`, 'aria-pressed'), 'false', 'put back');
    eq(await page.locator('.board button.zone:disabled').count(), 4, 'zones disabled again');
  });

  await test('pointer: picking a second part swaps the held part, and a drag drops it', async ({ page }) => {
    const st = await start(page);
    const [a, b] = st.tray;
    await page.click(`.tray [data-uid="${a.uid}"]`);
    await page.click(`.tray [data-uid="${b.uid}"]`);
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 1, 'only one held');
    eq(await page.getAttribute(`.tray [data-uid="${b.uid}"]`, 'aria-pressed'), 'true', 'the second is held');
    const c = await centre(page, `.tray [data-uid="${a.uid}"]`);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 30, c.y - 30, { steps: 3 });
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 0, 'a drag lets go of the held part');
    await page.mouse.move(3, 3);
    await page.mouse.up();
  });

  await test('pointer: a zone with nothing held ignores clicks', async ({ page }) => {
    const st = await start(page);
    await page.click('.board [data-zone="data"]', { force: true });
    await checkPlaying(page, st, 'url-shortener');
  });

  await test('pointer: double-clicking a zone places the part once', async ({ page }) => {
    let st = await start(page);
    const t = needed(st);
    await page.click(`.tray [data-uid="${t.uid}"]`);
    await page.dblclick(`.board [data-zone="${laneOf(t)}"]`);
    st = placedIn(st, t);
    await checkPlaying(page, st, 'url-shortener');
  });

  await test('pointer: the right button never drags', async ({ page }) => {
    const st = await start(page);
    const a = await centre(page, `.tray [data-uid="${st.tray[0].uid}"]`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(a.x + 50, a.y - 50, { steps: 4 });
    eq(await page.locator('.drag-copy').count(), 0, 'no drag');
    await page.mouse.up({ button: 'right' });
    await checkPlaying(page, st, 'url-shortener');
  });

  await test('pointer: arrows re-route on resize, from 320 to 1400 px', async ({ page }) => {
    await startPractice(page, '?scenario=photo-feed&seed=31&cloud=azure&untimed=1', 'photo-feed');
    let st = oracle('photo-feed', 'azure', 31, false);
    for (let w = 0; w < 2; w++) {
      await clickContinue(page);
      st = continued(st);
      while (st.phase === 'placing') {
        const t = needed(st);
        await tap(page, t.uid, laneOf(t));
        st = placedIn(st, t);
      }
    }
    await clickContinue(page);
    st = continued(st);
    await checkPlaying(page, st, 'photo-feed');
    const count = await arrowCount(page);
    for (const width of [900, 600, 390, 320, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(120);
      eq(await arrowCount(page), count, `arrow count at ${width} px`);
      const ds = await page.$$eval('.game .arrows path[data-arrow]', (ps) => ps.map((p) => p.getAttribute('d') ?? ''));
      assert(ds.every((d) => /^M[\d.]/.test(d) && !d.includes('NaN')), `valid paths at ${width} px: ${ds.join(' | ')}`);
      await noSidewaysScroll(page, `play at ${width} px`);
    }
  });

  await test(
    'touch: a finger drag places parts on a phone',
    async ({ page, ctx }) => {
      await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
      await page.tap('.overlay .card button.primary');
      let st = continued(oracle('url-shortener', 'aws', 9, false));
      const cdp = await ctx.newCDPSession(page);
      for (let i = 0; i < 2 && st.phase === 'placing'; i++) {
        const t = needed(st);
        await page.locator(`.tray [data-uid="${t.uid}"]`).scrollIntoViewIfNeeded();
        const a = await centre(page, `.tray [data-uid="${t.uid}"]`);
        const b = await centre(page, `.board [data-zone="${laneOf(t)}"]`);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] });
        for (let s = 1; s <= 10; s++) {
          const point = { x: a.x + ((b.x - a.x) * s) / 10, y: a.y + ((b.y - a.y) * s) / 10 };
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        st = placedIn(st, t);
        await checkPlaying(page, st, 'url-shortener');
      }
      eq(await page.locator('.drag-copy').count(), 0, 'no drag copy left behind');
    },
    { context: { ...devices['Pixel 7'] } },
  );
}

async function keyboardTests(): Promise<void> {
  await test('keyboard: arrows stop at the ends, Esc puts back, then pauses; P toggles', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await clickContinue(page, true);
    await until(() => page.evaluate(() => document.activeElement?.closest('.tray') !== null), 'a keyboard player lands in the tray');
    const st = continued(oracle('url-shortener', 'aws', 9, false));
    const uid = st.tray[1].uid;
    await tabTo(page, `.tray [data-uid="${uid}"]`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    eq(await activeZone(page), 'edge', 'stops at the first zone');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    eq(await activeZone(page), 'async', 'stops at the last zone');
    await page.keyboard.press('Escape');
    eq(await page.locator('.overlay .card').count(), 0, 'Esc with a part held does not pause');
    eq(await activeUid(page), String(uid), 'focus back on the part');
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 0, 'nothing held');
    await until(async () => (await live(page)) === 'Put back in the tray.', 'announced');
    await page.keyboard.press('Escape');
    await page.locator('.overlay .card[aria-label="Paused"]').waitFor();
    await until(async () => (await live(page)) === 'Paused.', 'pause announced');
    await page.keyboard.press('p');
    eq(await page.locator('.overlay .card').count(), 0, 'P resumes');
    eq(await activeUid(page), String(uid), 'focus restored after resuming');
    await page.keyboard.press('P');
    await page.locator('.overlay .card[aria-label="Paused"]').waitFor();
    await page.keyboard.press('Enter');
    eq(await page.locator('.overlay .card').count(), 0, 'Enter on Resume resumes');
    await checkPlaying(page, st, 'url-shortener');
  });

  await test('keyboard: Ctrl, Alt and Cmd with P are left to the browser', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await clickContinue(page);
    for (const k of ['Alt+p', 'Control+p', 'Meta+p']) {
      await page.keyboard.press(k).catch(() => {});
      eq(await page.locator('.overlay .card').count(), 0, `${k} does not pause`);
    }
  });

  await test('keyboard: on the card P and Esc do nothing, and Space goes on', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await page.keyboard.press('p');
    await page.keyboard.press('Escape');
    eq(await page.locator('.overlay .card[aria-label="Paused"]').count(), 0, 'no pause on the card');
    await page.keyboard.press(' ');
    await page.locator('.tray .part').first().waitFor();
  });

  await test('keyboard: everything behind an open card is inert', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    const inert = () => page.evaluate(() => [...document.querySelectorAll('.play, .hud, header.site, footer.site')].map((e) => (e as HTMLElement).inert));
    eq(await inert(), [true, true, true, true], 'inert under the card');
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      assert(await page.evaluate(() => document.activeElement?.closest('.card') !== null || document.activeElement === document.body), 'Tab left the card');
    }
    await clickContinue(page);
    eq(await inert(), [false, false, false, false], 'not inert once the card closes');
  });

  await test('a11y: the wave, placements and bounces are announced', async ({ page }) => {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    await until(async () => (await live(page)).startsWith('Wave 1.'), 'wave announced');
    await clickContinue(page);
    const st = continued(oracle('url-shortener', 'aws', 9, false));
    const t = needed(st);
    await tap(page, t.uid, laneOf(t));
    await until(async () => (await live(page)).includes(' placed in '), 'placement announced');
    const wrong = st.tray.find((x) => classify(st, x) !== 'needed');
    assert(wrong, 'a part to bounce');
    await tap(page, wrong.uid, 'edge');
    await until(async () => (await live(page)) === (await text(page, '.feedback')), 'bounce announced');
  });
}

async function timerTests(): Promise<void> {
  await test('timer: 60 s a wave, warns at 10 s, and running out ends the round with 💥', async ({ page }) => {
    await fakeClock(page, midday);
    await startPractice(page, URL_AWS, 'url-shortener');
    eq(await text(page, '.hud-time'), '1:00', 'the card shows the time the wave will have');
    await freeze(page);
    await page.clock.runFor(20_000);
    eq(await text(page, '.hud-time'), '1:00', 'no time passes while the card is open');
    await page.click('.overlay .card button.primary', { force: true });
    let st = continued(oracle('url-shortener', 'aws', 9, true));
    const t = needed(st);
    await tap(page, t.uid, laneOf(t));
    st = placedIn(st, t);
    for (let i = 0; i < 600 && (await text(page, '.hud-time')) !== '0:10'; i++) {
      await page.clock.runFor(100);
      if ((await text(page, '.hud-time')) === '0:11') eq(await page.locator('.hud-time.low').count(), 0, 'not low at 0:11');
    }
    eq(await text(page, '.hud-time'), '0:10', 'reached 0:10');
    eq(await page.locator('.hud-time.low').count(), 1, 'low from 0:10');
    await page.clock.runFor(50);
    assert((await live(page)).includes('10 seconds left.'), 'warning announced');
    // A part held as time runs out is put back, and the tray stops reacting.
    const held = st.tray[0].uid;
    await page.click(`.tray [data-uid="${held}"]`, { force: true });
    await page.clock.runFor(10_000);
    eq(await page.locator('.tray [aria-disabled="true"]').count(), await page.locator('.tray .part').count(), 'tray frozen');
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 0, 'held part put back');
    await page.click(`.tray [data-uid="${held}"]`, { force: true });
    eq(await page.locator('.tray [aria-pressed="true"]').count(), 0, 'a frozen tray ignores clicks');
    await page.clock.runFor(1_000);
    st = step(st, { type: 'tick', ms: WAVE_MS }).state;
    await checkDebrief(page, st, { kind: 'practice', scenario: 'url-shortener', mode: 'aws' });
    eq(await text(page, '.grades'), '💥⬜⬜⬜', 'grades');
    assert(await page.locator('.wave-log li.wrong .why:text-matches("was needed")').count(), 'needed parts left in the tray are wrong');
  });

  await test('timer: pausing, a hidden tab and a long stall do not eat the wave', async ({ page }) => {
    await fakeClock(page, midday);
    await startPractice(page, '?scenario=photo-feed&seed=9&cloud=gcp', 'photo-feed');
    await freeze(page);
    await page.click('.overlay .card button.primary', { force: true });
    await page.clock.runFor(5_200);
    eq(await text(page, '.hud-time'), '0:55', 'counting');
    await page.click('.hud .icon-button', { force: true });
    await page.locator('.overlay .card[aria-label="Paused"]').waitFor();
    await page.clock.runFor(30_000);
    eq(await text(page, '.hud-time'), '0:55', 'paused');
    await page.click('.overlay .card button.primary', { force: true });
    await page.clock.runFor(1_000);
    eq(await text(page, '.hud-time'), '0:54', 'resumes where it was');
    await page.clock.runFor(300);
    await page.evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))`);
    await page.locator('.overlay .card[aria-label="Paused"]').waitFor();
    await page.clock.runFor(20_000);
    eq(await text(page, '.hud-time'), '0:54', 'a hidden tab pauses');
    await page.evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'))`);
    eq(await page.locator('.overlay .card[aria-label="Paused"]').count(), 1, 'still paused when the tab comes back');
    await page.click('.overlay .card button.primary', { force: true });
    // One frame 20 s late counts as 250 ms.
    await page.clock.fastForward(20_000);
    await page.clock.runFor(100);
    const left = await text(page, '.hud-time');
    assert(left === '0:54' || left === '0:53', `a stall is capped, got ${left}`);
  });

  await test('timer: an untimed round never ends on time', async ({ page }) => {
    await fakeClock(page, midday);
    await startPractice(page, '?scenario=photo-feed&seed=9&cloud=gcp&untimed=1', 'photo-feed');
    await freeze(page);
    await page.click('.overlay .card button.primary', { force: true });
    await page.clock.runFor(180_000);
    eq(await page.locator('.debrief').count(), 0, 'no debrief');
    eq(await text(page, '.hud-time'), '', 'no clock');
  });

  await test('timer: a drag in progress when time runs out is cleaned up', async ({ page }) => {
    await fakeClock(page, midday);
    await startPractice(page, URL_AWS, 'url-shortener');
    await freeze(page);
    await page.click('.overlay .card button.primary', { force: true });
    const st = continued(oracle('url-shortener', 'aws', 9, true));
    const a = await centre(page, `.tray [data-uid="${st.tray[0].uid}"]`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y - 40, { steps: 4 });
    assert(await page.locator('.drag-copy').count(), 'dragging');
    await page.clock.runFor(61_000);
    eq(await page.locator('.drag-copy').count(), 0, 'the copy goes when time runs out');
    const z = await centre(page, '.board [data-zone="edge"]');
    await page.mouse.move(z.x, z.y, { steps: 3 });
    await page.mouse.up();
    await page.locator('.debrief h1').waitFor();
    eq(await text(page, '.debrief h1'), 'Out of time in wave 1', 'timed out');
  });

  await test('timer: Quit to start stops the round for good', async ({ page }) => {
    await fakeClock(page, midday);
    await startPractice(page, URL_AWS, 'url-shortener');
    await freeze(page);
    await page.click('.overlay .card button.primary', { force: true });
    await page.keyboard.press('p');
    await page.click('.overlay .card button:has-text("Quit to start")', { force: true });
    await page.locator('.start h1').waitFor();
    eq(await page.title(), 'Load Bearing', 'title back');
    await page.clock.runFor(120_000);
    eq(await page.locator('.debrief').count(), 0, 'no debrief from the old round');
    await page.keyboard.press('p');
    eq(await page.locator('.overlay').count(), 0, 'the old key handler is gone');
    eq(await page.evaluate(() => [...document.querySelectorAll('header.site, footer.site')].map((e) => (e as HTMLElement).inert)), [false, false], 'header and footer usable');
  });

  await test('pause mid-drag: P drops the drag, and letting go places nothing', async ({ page }) => {
    await startPractice(page, URL_AWS, 'url-shortener');
    await clickContinue(page);
    const st = continued(oracle('url-shortener', 'aws', 9, true));
    const t = needed(st);
    const a = await centre(page, `.tray [data-uid="${t.uid}"]`);
    const b = await centre(page, `.board [data-zone="${laneOf(t)}"]`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.keyboard.press('p');
    await page.locator('.overlay .card[aria-label="Paused"]').waitFor();
    eq(await page.locator('.drag-copy').count(), 0, 'copy removed on pause');
    await page.mouse.up();
    await page.click('.overlay .card button.primary');
    await page.mouse.move(b.x + 5, b.y + 5);
    eq(await page.locator('.drag-copy').count(), 0, 'no drag after resuming');
    eq(await text(page, '.hud-placed'), `Placed 0 of ${sc('url-shortener').waves[0].needs.length}`, 'nothing placed');
  });

  await test('round end: keys pressed before the debrief appears do nothing', async ({ page }) => {
    await startPractice(page, URL_AWS, 'url-shortener');
    let st = oracle('url-shortener', 'aws', 9, true);
    while (st.phase !== 'over') {
      if (st.phase === 'between') {
        await clickContinue(page);
        st = continued(st);
        continue;
      }
      const t = needed(st);
      await tap(page, t.uid, laneOf(t));
      st = placedIn(st, t);
    }
    for (const k of ['p', 'Escape', 'Enter', ' ']) await page.keyboard.press(k);
    eq(await page.locator('.overlay .card').count(), 0, 'no pause or card once the round is over');
    await checkDebrief(page, st, { kind: 'practice', scenario: 'url-shortener', mode: 'aws' });
  });
}

async function dailyTests(): Promise<void> {
  async function playDaily(page: Page, date: string): Promise<void> {
    const d = dailyRound(date, 'aws', scenarioIds);
    assert(d.kind === 'daily', 'daily round');
    await page.click('button:has-text("Play today’s round")');
    await page.locator('.overlay .card').waitFor();
    eq(await text(page, '.hud-title'), `${sc(d.scenario).title} · AWS · Daily #${d.day}`, 'HUD title');
    const st = await playPerfect(page, oracle(d.scenario, 'aws', d.seed, true), d.scenario, tap, { check: false });
    await checkDebrief(page, st, d);
  }
  const debriefNote = async (page: Page) => (await text(page, '.debrief .muted')) ?? '';
  const setStreak = (page: Page, last: string, count: number) =>
    page.evaluate((s) => localStorage.setItem('lb.streak', s), JSON.stringify({ last, count }));

  await test('daily: today’s seeded round starts a streak, then Practise this scenario', async ({ page }) => {
    await fakeClock(page, `${today}T10:00:00Z`);
    await page.goto(url(''));
    await playDaily(page, today);
    assert((await debriefNote(page)).includes('Daily streak: 1.'), 'streak 1');
    eq(await page.evaluate(() => localStorage.getItem('lb.streak')), JSON.stringify({ last: today, count: 1 }), 'stored');
    const d = dailyRound(today, 'aws', scenarioIds);
    await page.click('button:has-text("Practise this scenario")');
    await page.locator('.overlay .card').waitFor();
    eq(await text(page, '.hud-title'), `${sc(d.scenario).title} · AWS · Practice`, 'a timed practice of the same scenario');
    await page.keyboard.press('Enter');
    await page.keyboard.press('p');
    await page.click('button:has-text("Quit to start")');
    eq(await text(page, '.modes .panel .muted'), 'Streak: 1 day', 'the start screen shows the streak');
  });

  await test('daily: a streak continues from yesterday, holds on a replay, resets after a gap', async ({ page }) => {
    await fakeClock(page, `${today}T10:00:00Z`);
    await page.goto(url(''));
    await setStreak(page, addDays(today, -1), 4);
    await page.reload();
    eq(await text(page, '.modes .panel .muted'), 'Streak: 4 days', 'yesterday’s streak is alive');
    await playDaily(page, today);
    assert((await debriefNote(page)).includes('Daily streak: 5.'), 'streak 5');
    await page.click('button:has-text("Change cloud or scenario")');
    await playDaily(page, today);
    assert((await debriefNote(page)).includes('Daily streak: 5.'), 'a replay the same day keeps 5');
    await setStreak(page, addDays(today, -3), 9);
    await page.click('button:has-text("Change cloud or scenario")');
    eq(await page.locator('.modes .panel .muted').count(), 0, 'a stale streak is hidden');
    await playDaily(page, today);
    assert((await debriefNote(page)).includes('Daily streak: 1.'), 'reset to 1');
  });

  await test('daily: corrupt streak data is ignored', async ({ page }) => {
    await page.goto(url(''));
    for (const junk of ['{', '"x"', '{"last":5,"count":"a"}', 'null', '[]']) {
      await page.evaluate((j) => localStorage.setItem('lb.streak', j), junk);
      await page.goto(url(''));
      await page.locator('.start h1').waitFor();
      eq(await page.locator('.modes .panel .muted').count(), 0, `no streak for ${junk}`);
    }
  });

  await test('daily: each cloud has its own seed, and the scenario rotates by day', async () => {
    eq(new Set(MODES.map((m) => dailyRound(today, m, scenarioIds).seed)).size, MODES.length, 'seeds differ by cloud');
    eq(new Set([0, 1, 2].map((i) => dailyRound(addDays(today, i), 'aws', scenarioIds).scenario)).size, 3, 'three days, three scenarios');
  });

  await test('daily: Play after UTC midnight plays the new day’s round', async ({ page }) => {
    await fakeClock(page, `${today}T23:59:58Z`);
    await page.goto(url(''));
    await page.clock.fastForward(5_000);
    await page.click('button:has-text("Play today’s round")');
    await page.locator('.overlay .card').waitFor();
    const next = dailyRound(addDays(today, 1), 'aws', scenarioIds);
    assert(next.kind === 'daily', 'daily round');
    eq(await text(page, '.hud-title'), `${sc(next.scenario).title} · AWS · Daily #${next.day}`, 'tomorrow’s round');
  });
}

async function addressTests(): Promise<void> {
  await test('url: an unknown scenario shows the start screen; a bad cloud or seed falls back', async ({ page }) => {
    for (const q of ['?scenario=nope', '?scenario=', '?scenario=URL-SHORTENER', '?scenario=__proto__', '?scenario=constructor']) {
      await page.goto(url(q));
      await page.locator('.start h1').waitFor();
    }
    await page.goto(url('?scenario=photo-feed&cloud=oracle&seed=abc'));
    await page.locator('.overlay .card').waitFor();
    eq(await text(page, '.hud-title'), 'Photo feed · AWS · Practice', 'a bad cloud falls back');
    for (const seed of ['-1', '1.5', '99999999999', '4294967296', '0', '0000000042']) {
      await page.goto(url(`?scenario=photo-feed&cloud=any&seed=${seed}&untimed=1`));
      await clickContinue(page);
      assert((await page.locator('.tray .part').count()) > 0, `seed ${seed} deals a tray`);
    }
  });

  await test('url: seed 4294967296 wraps to seed 0', async ({ page }) => {
    await startPractice(page, '?scenario=photo-feed&cloud=any&seed=4294967296&untimed=1', 'photo-feed');
    await clickContinue(page);
    const wrapped = await trayTexts(page);
    await startPractice(page, '?scenario=photo-feed&cloud=any&seed=0&untimed=1', 'photo-feed');
    await clickContinue(page);
    eq(await trayTexts(page), wrapped, 'same tray');
  });

  for (const width of [320, 360, 390, 414, 480]) {
    await test(`gallery: every part fits at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(url('?gallery'));
      await page.locator('.gallery h1').waitFor();
      eq(await page.locator('.gallery-grid').count(), MODES.length, 'one grid per mode');
      const overflowing = await page.$$eval('.gallery-slot .part', (els) =>
        els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent),
      );
      eq(overflowing, [], 'parts that overflow');
      await noSidewaysScroll(page, 'gallery');
    });
  }
}

async function storageAndShareTests(): Promise<void> {
  async function finish(page: Page, method: Method = tap): Promise<string> {
    await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
    const st = await playPerfect(page, oracle('url-shortener', 'aws', 9, false), 'url-shortener', method, { check: false });
    return checkDebrief(page, st, { kind: 'practice', scenario: 'url-shortener', mode: 'aws' });
  }

  await test(
    'storage: with localStorage blocked the game still plays',
    async ({ page }) => {
      await finish(page);
      await page.click('button:has-text("Change cloud or scenario")');
      await page.click('.cloud:has-text("Azure")');
      eq(await text(page, '.cloud[aria-pressed="true"] .cloud-name'), 'Azure', 'the cloud picker works');
    },
    { init: `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });` },
  );

  await test('storage: with storage full the game still plays', async ({ page }) => finish(page).then(() => undefined), {
    init: `Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };`,
  });

  await test('storage: the best score is kept per scenario, cloud and timer; Play again keeps the setup', async ({ page }) => {
    /** Plays seed 9 with `mistakes` wrong drops in wave 1, and returns the final state. */
    async function play(mistakes: number): Promise<GameState> {
      await startPractice(page, URL_AWS_UNTIMED, 'url-shortener');
      let st = oracle('url-shortener', 'aws', 9, false);
      await clickContinue(page);
      st = continued(st);
      const n = needed(st);
      await tap(page, n.uid, laneOf(n));
      st = placedIn(st, n);
      for (let i = 0; i < mistakes; i++) {
        const wrong = st.tray.find((x) => classify(st, x) !== 'needed');
        assert(wrong, 'a part to get wrong');
        await tap(page, wrong.uid, 'edge');
        st = placedIn(st, wrong, 'edge');
      }
      st = await playPerfect(page, st, 'url-shortener', tap, { check: false });
      await page.locator('.debrief h1').waitFor();
      return st;
    }
    const worse = await play(1);
    eq(await text(page, '.debrief .muted'), 'A new best for this scenario and cloud.', 'first result');
    eq(await page.evaluate(() => localStorage.getItem('lb2.best.url-shortener.aws.untimed')), String(worse.score), 'untimed best');
    eq(await page.evaluate(() => localStorage.getItem('lb2.best.url-shortener.aws')), null, 'timed best untouched');
    await page.click('button:has-text("Play again")');
    await page.locator('.overlay .card').waitFor();
    eq(await text(page, '.hud-title'), 'URL shortener · AWS · Practice, no timer', 'Play again keeps the setup');
    const best = await play(0);
    assert(best.score > worse.score, 'no mistakes beats one');
    eq(await text(page, '.debrief .muted'), 'A new best for this scenario and cloud.', 'new best');
    await play(1);
    eq(await text(page, '.debrief .muted'), `Best for this scenario and cloud: ${formatPoints(best.score)} pts.`, 'shows the best');
  });

  await test('share: on a desktop the result is copied to the clipboard', async ({ page, ctx }) => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
    const share = await finish(page);
    await page.click('button:has-text("Share result")');
    await until(async () => (await text(page, '.share-status')) === 'Copied to the clipboard.', 'copied');
    eq(await page.evaluate(() => navigator.clipboard.readText()), share, 'clipboard text');
  });

  await test('share: a refused clipboard says to select the text', async ({ page }) => {
    await finish(page);
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } })`);
    await page.click('button:has-text("Share result")');
    await until(async () => ((await text(page, '.share-status')) ?? '').startsWith('Couldn’t share or copy'), 'fallback message');
  });

  await test(
    'share: a phone uses the share sheet; cancelling is silent; a refusal copies instead',
    async ({ page }) => {
      const share = await finish(page, touchTap);
      await page.tap('button:has-text("Share result")');
      await until(async () => (await text(page, '.share-status')) === 'Shared.', 'shared');
      eq(await page.evaluate('window.__shared[0]'), share, 'share sheet text');
      await page.evaluate(`window.__shareMode = 'abort'`);
      await page.tap('button:has-text("Share result")');
      await until(async () => (await text(page, '.share-status')) === '', 'cancel says nothing');
      await page.evaluate(`window.__shareMode = 'deny'`);
      await page.tap('button:has-text("Share result")');
      await until(async () => (await text(page, '.share-status')) === 'Copied to the clipboard.', 'falls back to copying');
    },
    {
      context: { ...devices['Pixel 7'] },
      init: `
        window.__shareMode = 'ok';
        window.__shared = [];
        Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => {
          window.__shared.push(d.text);
          if (window.__shareMode === 'ok') return Promise.resolve();
          return Promise.reject(new DOMException('x', window.__shareMode === 'abort' ? 'AbortError' : 'NotAllowedError'));
        } });
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } });
      `,
    },
  );

  await test('debrief: Quit to start keeps the practice picks', async ({ page }) => {
    await page.goto(url(''));
    await page.selectOption('#scenario', 'photo-feed');
    await page.check('#untimed');
    await page.click('button:has-text("Start practice")');
    await page.locator('.overlay .card').waitFor();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.click('button:has-text("Quit to start")');
    eq(await page.inputValue('#scenario'), 'photo-feed', 'scenario kept');
    eq(await page.isChecked('#untimed'), true, 'No timer kept');
  });

  await test('debrief: fits a 320 px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await finish(page);
    await noSidewaysScroll(page, 'debrief at 320 px');
  });

  await test('dark mode and reduced motion play without errors', async ({ page }) => finish(page).then(() => undefined), {
    context: { colorScheme: 'dark', reducedMotion: 'reduce' },
  });
}

// ───────────────────────── run ─────────────────────────

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: PORT, strictPort: true }, logLevel: 'warn' });
BASE = server.resolvedUrls?.local[0] ?? `http://localhost:${PORT}/load-bearing/`;
try {
  browser = await chromium.launch({ channel: 'chrome' });
} catch {
  browser = await chromium.launch();
}

try {
  await startScreenTests();
  await roundTests();
  await bounceTests();
  await pointerTests();
  await keyboardTests();
  await timerTests();
  await dailyTests();
  await addressTests();
  await storageAndShareTests();
} finally {
  await browser.close();
  await new Promise<void>((r) => server.httpServer.close(() => r()));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log(`Failed:\n${failed.map((f) => `  - ${f.name}`).join('\n')}\nScreenshots: ${OUT}/`);
if (results.length === 0) console.log('No test matched.');
process.exit(failed.length > 0 || results.length === 0 ? 1 : 0);
