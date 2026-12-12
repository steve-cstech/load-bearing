import './styles.css';
import { content } from './content';
import { toCatalogue, toEngineScenario, type ScenarioContent } from './content/model';
import { clockWarning, newGame, step, type Action, type Decision, type GameEvent, type GameState, type Result } from './engine/game';
import { utcDate } from './engine/rng';
import { shareText } from './engine/scoring';
import type { Mode } from './engine/types';
import { DesignBoard } from './ui/board';
import { h } from './ui/dom';
import { ownsKey, roundKey } from './ui/input';
import { dailyRound, roundFromParams, type RoundSetup } from './ui/round';
import { debrief, designPanel, gallery, hud, interviewerCard, pauseCard, startScreen, type PracticePick } from './ui/screens';
import { shareOrCopy } from './ui/share';
import { loadCloud, loadStreak, nextStreak, recordResult, saveCloud, type Store } from './ui/storage';
import { feedback, placedText } from './ui/text';

const app = document.getElementById('app')!;
const live = document.getElementById('live')!;
const catalogue = toCatalogue(content);
const scenarioIds = content.scenarios.map((s) => s.id);
const touch = window.matchMedia('(pointer: coarse)').matches;

/** The longest frame the clock counts, so a stalled or backgrounded tab doesn't eat the wave. */
const MAX_FRAME_MS = 250;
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

/** The Practice panel's last picks, so a cloud change doesn't reset them. */
let practicePick: PracticePick = { scenario: scenarioIds[0], timed: true };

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
      practice: practicePick,
      onMode(m, pick) {
        mode = m;
        practicePick = pick;
        saveCloud(store, m);
        showStart();
        (app.querySelector('.cloud[aria-pressed="true"]') as HTMLElement | null)?.focus();
      },
      onDaily: () => play(dailyRound(utcDate(new Date()), mode, scenarioIds)),
      onPractice(scenario, timed) {
        practicePick = { scenario, timed };
        play({ kind: 'practice', scenario, mode, seed: randomSeed(), timed });
      },
    }),
  );
}

function play(setup: RoundSetup): void {
  stopRound?.();
  const scenario = scenarioById(setup.scenario);
  document.title = `${scenario.title} · Load Bearing`;
  let state: GameState = newGame({
    scenario: toEngineScenario(scenario),
    catalogue,
    mode: setup.mode,
    seed: setup.seed,
    timed: setup.timed,
  });
  let paused = false;
  let ended = false;
  let last = performance.now();
  let frame = 0;
  let endTimer = 0;

  const ctx = { content, scenario, mode: setup.mode };
  const top = hud();
  const design = designPanel(content, scenario);
  const message = h('p', { class: 'feedback', 'aria-hidden': 'true' }, 'Put each part the design needs in its zone. Leave the rest in the tray.');
  const board = new DesignBoard(content, scenario, {
    place: (uid, zone) => dispatch({ type: 'place', uid, zone }),
    announce,
  });
  const overlay = h('div', { class: 'overlay-host' });
  const playArea = h('div', { class: 'play' }, h('div', { class: 'board-wrap' }, board.el, message), design.el);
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

  /** Opens the interviewer's card for the next wave, and returns what to announce. */
  function showCard(): string {
    overlay.replaceChildren(interviewerCard(scenario, state.wave, () => dispatch({ type: 'continue' })));
    setBackgroundInert(true);
    return `Wave ${state.wave + 1}. ${scenario.waves[state.wave].interviewer}`;
  }

  function setPaused(p: boolean): void {
    if (ended || state.phase !== 'placing' || p === paused) return;
    paused = p;
    if (p) {
      board.cancel({ silent: true });
      overlay.replaceChildren(pauseCard(() => setPaused(false), showStart));
      setBackgroundInert(true);
      announce('Paused.');
    } else {
      overlay.replaceChildren();
      setBackgroundInert(false);
      startLoop();
      announce('Resumed.');
    }
  }

  /** The latest decision about a part: a part can bounce more than once, and a cleared wave logs what was left. */
  function decisionFor(uid: number): Decision {
    for (let i = state.log.length - 1; i >= 0; i--) if (state.log[i].tile.uid === uid) return state.log[i];
    throw new Error(`No decision for part ${uid}`);
  }

  /** Acts on what happened, and returns what to announce. */
  function handle(events: GameEvent[]): string[] {
    const said: string[] = [];
    for (const e of events) {
      switch (e.type) {
        case 'wave-started':
          overlay.replaceChildren();
          setBackgroundInert(false);
          // A keyboard player who closed the card goes straight to the new parts.
          if (lastInput === 'keyboard') board.focusPart();
          startLoop();
          break;
        case 'placed': {
          const d = decisionFor(e.tile.uid);
          message.textContent = feedback(d, ctx);
          message.className = 'feedback good';
          said.push(placedText(d, ctx));
          break;
        }
        case 'bounced': {
          const d = decisionFor(e.tile.uid);
          message.textContent = feedback(d, ctx);
          message.className = 'feedback bad';
          board.bounce(e.tile.uid);
          said.push(message.textContent);
          break;
        }
        case 'wave-cleared':
          message.textContent = `Wave cleared: +${e.points}${e.clean ? ', clean' : ''}.`;
          message.className = 'feedback good';
          said.push(message.textContent);
          break;
        case 'round-over':
          finish(e.result);
          break;
      }
    }
    return said;
  }

  function dispatch(action: Action): void {
    if (ended || paused) return;
    const r = step(state, action);
    if (r.state === state) return;
    const before = state;
    state = r.state;
    // Render first, so a bounce shakes the part where it now is.
    render();
    const said = handle(r.events);
    if (clockWarning(before, state)) said.push('10 seconds left.');
    if (state.phase === 'between' && !ended && r.events.some((e) => e.type === 'wave-cleared')) said.push(showCard());
    if (said.length > 0) announce(said.join(' '));
  }

  function finish(result: Result): void {
    ended = true;
    board.stop();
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
          ...saved,
          shareText: text,
          async onShare() {
            const how = await shareOrCopy(text, navigator, touch);
            if (how === 'shared') return 'Shared.';
            if (how === 'cancelled') return '';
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
    // Handled already (a zone's arrow keys), or a browser shortcut such as Ctrl+P.
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && ownsKey(t.tagName, e.key, { gameControl: t.closest('.design-board, .hud') !== null, keyboardFocus: keyboardFocused })) return;
    if (ended) return;
    if (state.phase === 'between') {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dispatch({ type: 'continue' });
      }
      return;
    }
    if (roundKey(e.key, board.pickedUp) === 'pause') {
      e.preventDefault();
      setPaused(!paused);
    } else if (e.key === 'Escape' && board.pickedUp && !paused) {
      e.preventDefault();
      board.cancel();
    }
  }

  function onVisibility(): void {
    if (document.hidden) setPaused(true);
  }

  /** The clock only runs while a timed wave is being played, so a paused, untimed or finished round costs no frames. */
  function running(): boolean {
    return setup.timed && !paused && !ended && state.phase === 'placing';
  }

  function startLoop(): void {
    last = performance.now();
    if (frame === 0 && running()) frame = requestAnimationFrame(loop);
  }

  function loop(now: number): void {
    frame = 0;
    if (!running()) return;
    // A frame requested from an input handler can carry a timestamp from just before it, so never step backwards.
    const ms = Math.max(0, Math.min(now - last, MAX_FRAME_MS));
    last = now;
    if (ms > 0) dispatch({ type: 'tick', ms });
    if (frame === 0 && running()) frame = requestAnimationFrame(loop);
  }

  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  stopRound = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(endTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisibility);
    board.destroy();
    returnFocus = null; // The round is going away: nothing to return to.
    setBackgroundInert(false);
    stopRound = null;
  };

  render();
  announce(showCard());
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
