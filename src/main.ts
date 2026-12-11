import './styles.css';
import { content } from './content';
import { toCatalogue, toEngineScenario, type ScenarioContent } from './content/model';
import { newRound, rowInterval, step, type Action, type GameEvent, type GameState, type Result } from './engine/engine';
import { utcDate } from './engine/rng';
import { shareText } from './engine/scoring';
import { LANES, type Lane, type Mode } from './engine/types';
import { Board } from './ui/board';
import { h } from './ui/dom';
import { icon } from './ui/icons';
import { keyAction, ownsKey } from './ui/input';
import { dailyRound, roundFromParams, type RoundSetup } from './ui/round';
import { debrief, designPanel, gallery, hud, interviewerCard, pauseCard, startScreen } from './ui/screens';
import { shareOrCopy } from './ui/share';
import { loadCloud, loadStreak, nextStreak, recordResult, saveCloud, type Store } from './ui/storage';
import { LANE_LABEL, feedback, tileFace } from './ui/text';

const app = document.getElementById('app')!;
const live = document.getElementById('live')!;
const catalogue = toCatalogue(content);
const scenarioIds = content.scenarios.map((s) => s.id);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const touch = window.matchMedia('(pointer: coarse)').matches;

/** With reduced motion the game also starts a little slower. */
const REDUCED_MOTION_SLOWER = 1.25;
/** How long the final board stays up before the debrief. */
const DEBRIEF_DELAY_MS = 900;

const store: Store = (() => {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => undefined };
  }
})();

let mode: Mode = loadCloud(store) ?? 'aws';

/**
 * Whether the focused element got focus from the keyboard. :focus-visible can't tell: Chrome turns it on for a
 * clicked button as soon as a key is pressed, before the game's key handler runs. So note the last kind of input,
 * and on each focus change, which kind moved it.
 */
let lastInput: 'keyboard' | 'pointer' = 'pointer';
let keyboardFocused = false;
document.addEventListener(
  'pointerdown',
  () => {
    lastInput = 'pointer';
    // Clicking the element that already has focus fires no focusin, so clear the flag here.
    keyboardFocused = false;
  },
  true,
);
document.addEventListener('keydown', () => (lastInput = 'keyboard'), true);
document.addEventListener('focusin', () => (keyboardFocused = lastInput === 'keyboard'));
let stopRound: (() => void) | null = null;

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

function announce(text: string): void {
  live.textContent = '';
  requestAnimationFrame(() => {
    live.textContent = text;
  });
}

function scenarioById(id: string): ScenarioContent {
  return content.scenarios.find((s) => s.id === id)!;
}

function showStart(): void {
  stopRound?.();
  document.title = 'Load Bearing';
  const today = utcDate(new Date());
  const daily = dailyRound(today, mode, scenarioIds);
  const streak = loadStreak(store);
  // A streak is alive if it was set today, or today's round would extend it.
  const alive = streak && (streak.last === today || nextStreak(streak, today).count === streak.count + 1) ? streak.count : 0;
  app.replaceChildren(
    startScreen({
      content,
      mode,
      daily,
      streak: alive,
      onMode(m) {
        mode = m;
        saveCloud(store, m);
        showStart();
        (app.querySelector('.cloud[aria-pressed="true"]') as HTMLElement | null)?.focus();
      },
      onDaily: () => play(dailyRound(utcDate(new Date()), mode, scenarioIds)),
      onPractice: (scenario, timed) => play({ kind: 'practice', scenario, mode, seed: randomSeed(), timed }),
    }),
  );
}

function play(setup: RoundSetup): void {
  stopRound?.();
  const scenario = scenarioById(setup.scenario);
  document.title = `${scenario.title} · Load Bearing`;
  let state: GameState = newRound({ scenario: toEngineScenario(scenario), catalogue, mode: setup.mode, seed: setup.seed });
  let paused = false;
  let ended = false;
  let outageLane: Lane | null = null;
  let acc = 0;
  let last = performance.now();
  let frame = 0;
  let endTimer = 0;

  const ctx = { content, scenario, mode: setup.mode };
  const top = hud();
  const design = designPanel(content, setup.mode);
  const message = h('p', { class: 'feedback', 'aria-hidden': 'true' }, 'Your first tile is on its way.');
  const board = new Board(content, setup.mode, {
    lane: (i) => dispatch({ type: 'moveTo', lane: i }),
    drop: () => dispatch({ type: 'drop' }),
    bin: () => dispatch({ type: 'bin' }),
  });
  const overlay = h('div', { class: 'overlay-host' });
  const controls = h(
    'div',
    { class: 'controls' },
    h('button', { class: 'control', 'aria-label': 'Move left', onclick: () => dispatch({ type: 'left' }) }, icon('left')),
    h('button', { class: 'control bin', onclick: () => dispatch({ type: 'bin' }) }, icon('bin'), 'Bin'),
    h('button', { class: 'control drop', onclick: () => dispatch({ type: 'drop' }) }, icon('drop'), 'Drop'),
    h('button', { class: 'control', 'aria-label': 'Move right', onclick: () => dispatch({ type: 'right' }) }, icon('right')),
  );
  const playArea = h('div', { class: 'play' }, h('div', { class: 'board-wrap' }, board.heads, board.el, message, controls), design.el);
  top.pause.addEventListener('click', () => setPaused(true));
  app.replaceChildren(h('section', { class: 'game' }, top.el, playArea, overlay));

  /** Where focus was when a card opened, and whether the keyboard put it there, to put both back when it closes. */
  let returnFocus: HTMLElement | null = null;
  let returnKeyboardFocused = false;

  /** While a card is open, everything behind it is out of reach for focus, clicks and screen readers. */
  function setBackgroundInert(on: boolean): void {
    if (on && returnFocus === null) {
      const active = document.activeElement;
      returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
      returnKeyboardFocused = keyboardFocused;
    }
    for (const el of [document.querySelector('header.site'), document.querySelector('footer.site'), top.el, playArea]) {
      if (el instanceof HTMLElement) el.inert = on;
    }
    if (!on) {
      const back = returnFocus;
      returnFocus = null;
      if (back?.isConnected && !ended) {
        back.focus({ preventScroll: true });
        // focus() is classed by the key that closed the card; keep how the player reached this control instead.
        keyboardFocused = returnKeyboardFocused;
      }
    }
  }

  function render(): void {
    top.update(state, scenario, setup);
    board.render(state);
    design.update(state);
  }

  function showCard(): void {
    overlay.replaceChildren(interviewerCard(scenario, state.wave, () => dispatch({ type: 'continue' })));
    setBackgroundInert(true);
    announce(`Wave ${state.wave + 1}. ${scenario.waves[state.wave].interviewer}`);
  }

  function setPaused(p: boolean): void {
    if (ended || state.phase !== 'falling' || p === paused) return;
    paused = p;
    if (p) {
      overlay.replaceChildren(pauseCard(() => setPaused(false), showStart));
      setBackgroundInert(true);
      announce('Paused.');
    } else {
      overlay.replaceChildren();
      setBackgroundInert(false);
      acc = 0;
      startLoop();
      announce('Resumed.');
    }
  }

  function handle(events: GameEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'wave-started':
          overlay.replaceChildren();
          setBackgroundInert(false);
          startLoop();
          break;
        case 'spawned': {
          acc = 0;
          const face = tileFace(e.tile, setup.mode, content);
          const over = state.falling ? LANE_LABEL[LANES[state.falling.lane]] : '';
          announce(`${message.textContent ?? ''} Next tile: ${face.big}${face.small ? `, ${face.small}` : ''}, over ${over}.`);
          break;
        }
        case 'locked':
        case 'debt':
        case 'binned': {
          const d = state.log.at(-1)!;
          message.textContent = feedback(d, ctx);
          message.className = `feedback ${d.correct ? 'good' : 'bad'}`;
          if (e.type !== 'binned') queueMicrotask(() => board.flash(e.tile.uid));
          break;
        }
        case 'wave-cleared':
          message.textContent = `Wave cleared: +${e.points}${e.clean ? ', clean' : ''}.${e.paidOff ? ' Your oldest debt is paid off.' : ''}`;
          message.className = 'feedback good';
          break;
        case 'round-over':
          outageLane = e.lane;
          finish(e.result);
          break;
      }
    }
  }

  function dispatch(action: Action): void {
    if (ended || paused) return;
    const r = step(state, action);
    if (r.state === state) return;
    const movedFrom = state.falling?.lane;
    state = r.state;
    handle(r.events);
    render();
    const moved = action.type === 'left' || action.type === 'right' || action.type === 'moveTo';
    if (moved && state.falling && state.falling.lane !== movedFrom) announce(LANE_LABEL[LANES[state.falling.lane]]);
    if (state.phase === 'between' && !ended && r.events.some((e) => e.type === 'wave-cleared')) showCard();
  }

  function finish(result: Result): void {
    ended = true;
    const saved = recordResult(store, setup, state.score);
    const text = shareText({
      round: setup.kind === 'daily' ? { kind: 'daily', day: setup.day } : { kind: 'practice' },
      mode: setup.mode,
      scenario: scenario.title,
      waves: state.waves,
      totalWaves: scenario.waves.length,
      score: state.score,
    });
    endTimer = window.setTimeout(() => {
      stopRound?.();
      app.replaceChildren(
        debrief({
          content,
          scenario,
          setup,
          state,
          result,
          outageLane,
          ...saved,
          shareText: text,
          async onShare() {
            const how = await shareOrCopy(text, navigator, touch);
            if (how === 'shared') return 'Shared.';
            return how === 'copied' ? 'Copied to the clipboard.' : 'Couldn’t share or copy: select the text below instead.';
          },
          onAgain: () => play({ kind: 'practice', scenario: setup.scenario, mode: setup.mode, seed: randomSeed(), timed: setup.timed }),
          onHome: showStart,
        }),
      );
      window.scrollTo(0, 0);
      const heading = app.querySelector('h1');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
      announce(`${heading?.textContent ?? ''}. ${state.score} points.`);
    }, DEBRIEF_DELAY_MS);
  }

  function onKey(e: KeyboardEvent): void {
    const t = e.target;
    if (t instanceof HTMLElement && ownsKey(t.tagName, e.key, { gameControl: t.closest('.controls, .hud') !== null, keyboardFocus: keyboardFocused })) return;
    if (state.phase === 'between' && !ended) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dispatch({ type: 'continue' });
      }
      return;
    }
    const a = keyAction(e.key);
    if (a === null || ended) return;
    e.preventDefault();
    if (a === 'pause') return setPaused(!paused);
    dispatch(a);
  }

  function onVisibility(): void {
    if (document.hidden) setPaused(true);
  }

  /** The clock only runs while a timed wave is falling, so a paused, untimed or finished round costs no frames. */
  function running(): boolean {
    return setup.timed && !paused && !ended && state.phase === 'falling';
  }

  function startLoop(): void {
    last = performance.now();
    if (frame === 0 && running()) frame = requestAnimationFrame(loop);
  }

  function loop(now: number): void {
    frame = 0;
    if (!running()) return;
    // A frame requested from an input handler can carry a timestamp from just before it, so never step backwards.
    acc += Math.max(0, Math.min(now - last, 250));
    last = now;
    const interval = rowInterval(state.wave) * (reducedMotion.matches ? REDUCED_MOTION_SLOWER : 1);
    while (acc >= interval && running()) {
      acc -= interval;
      dispatch({ type: 'tick' });
    }
    if (frame === 0 && running()) frame = requestAnimationFrame(loop);
  }

  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  startLoop();
  stopRound = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(endTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisibility);
    returnFocus = null; // The round is going away: nothing to return to.
    setBackgroundInert(false);
    stopRound = null;
  };

  render();
  showCard();
}

function boot(): void {
  const params = new URLSearchParams(window.location.search);
  if (params.has('gallery')) {
    app.replaceChildren(gallery(content));
    return;
  }
  const fromAddress = roundFromParams(params, scenarioIds, mode, randomSeed());
  if (fromAddress) play(fromAddress);
  else showStart();
}

boot();
