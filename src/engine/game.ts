import { buildWaveTray, isNeedMet } from './tray';
import type { Catalogue, Lane, Mode, Need, Scenario, Tile } from './types';

/**
 * The placing game as a pure reducer: `step(state, action)` returns the next state and what happened. No DOM, no
 * timers; the caller sends a tick with the milliseconds that have passed.
 */

/** What a part turns out to be when it is placed, or left in the tray. */
export type Outcome = 'needed' | 'premature' | 'decoy' | 'wrong-cloud' | 'already';
/** Why a part bounced: its outcome, or a needed part put in the wrong zone. */
export type Miss = Exclude<Outcome, 'needed'> | 'wrong-zone';

export type Phase = 'between' | 'placing' | 'over';
export type Result = 'offer' | 'timeout';

/** Time for one wave in a timed round. */
export const WAVE_MS = 60_000;

/** Time left in a wave when the player is warned that it is running out. */
export const WARN_MS = 10_000;

/** Points for each event in a round. */
export const POINTS = { place: 100, mistake: -25, waveClear: 200, cleanWave: 100 } as const;

export interface Placement {
  tile: Tile;
  zone: Lane;
  /** The wave it was placed in. */
  wave: number;
}

export interface Decision {
  wave: number;
  tile: Tile;
  outcome: Outcome;
  /** Where it was dropped, or null if it was still in the tray when the wave ended. */
  zone: Lane | null;
  correct: boolean;
}

export interface WaveRecord {
  mistakes: number;
  result: 'cleared' | 'timeout';
}

export interface GameState {
  scenario: Scenario;
  catalogue: Catalogue;
  mode: Mode;
  timed: boolean;
  phase: Phase;
  result: Result | null;
  /** The wave being played, or between waves the next one. */
  wave: number;
  rng: number;
  nextUid: number;
  /** Parts not yet placed this wave. */
  tray: Tile[];
  /** Parts on the board, in the order placed. */
  placed: Placement[];
  /** Bounces this wave. */
  mistakes: number;
  /** The score when this wave started; its mistakes never take the score below it. */
  waveStart: number;
  /** Milliseconds left in this wave, or null in an untimed round. */
  timeLeft: number | null;
  score: number;
  waves: WaveRecord[];
  log: Decision[];
}

export type Action = { type: 'place'; uid: number; zone: Lane } | { type: 'tick'; ms: number } | { type: 'continue' };

export type GameEvent =
  | { type: 'wave-started'; wave: number }
  | { type: 'placed'; tile: Tile; zone: Lane; points: number }
  | { type: 'bounced'; tile: Tile; zone: Lane; miss: Miss; points: number }
  | { type: 'wave-cleared'; wave: number; clean: boolean; points: number }
  | { type: 'round-over'; result: Result };

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

export function newGame(input: {
  scenario: Scenario;
  catalogue: Catalogue;
  mode: Mode;
  seed: number;
  timed: boolean;
}): GameState {
  return {
    scenario: input.scenario,
    catalogue: input.catalogue,
    mode: input.mode,
    timed: input.timed,
    phase: 'between',
    result: null,
    wave: 0,
    rng: input.seed >>> 0,
    nextUid: 1,
    tray: [],
    placed: [],
    mistakes: 0,
    waveStart: 0,
    timeLeft: null,
    score: 0,
    waves: [],
    log: [],
  };
}

/** Concepts on the board, in the order placed. */
export function placedConcepts(s: GameState): string[] {
  return s.placed.map((p) => p.tile.concept);
}

/** True on the one step that takes a timed wave still being played to `WARN_MS` left or less. */
export function clockWarning(before: GameState, after: GameState): boolean {
  if (before.timeLeft === null || after.timeLeft === null || after.phase !== 'placing') return false;
  return before.timeLeft > WARN_MS && after.timeLeft <= WARN_MS;
}

/** True when `concept` is the need's own concept or one it also accepts. */
const answers = (need: Need, concept: string) => need.concept === concept || need.alsoAccepted.includes(concept);

/** What `tile` is right now: needed this wave, needed later, a decoy, another cloud's name, or a repeat. */
export function classify(s: GameState, tile: Tile): Outcome {
  if (s.mode !== 'any' && tile.from !== null && tile.from !== s.mode) return 'wrong-cloud';
  const placed = new Set(placedConcepts(s));
  const waves = s.scenario.waves;
  if (waves[s.wave].needs.some((n) => !isNeedMet(n, placed) && answers(n, tile.concept))) return 'needed';
  if (placed.has(tile.concept)) return 'already';
  if (waves.slice(s.wave + 1).some((w) => w.needs.some((n) => n.concept === tile.concept))) return 'premature';
  if (waves.slice(0, s.wave + 1).some((w) => w.needs.some((n) => answers(n, tile.concept)))) return 'already';
  return 'decoy';
}

export function step(s: GameState, action: Action): StepResult {
  const unchanged = { state: s, events: [] };
  if (action.type === 'continue') return s.phase === 'between' ? startWave(s) : unchanged;
  if (s.phase !== 'placing') return unchanged;
  switch (action.type) {
    case 'place':
      return place(s, action.uid, action.zone);
    case 'tick':
      return tick(s, action.ms);
  }
}

function startWave(s: GameState): StepResult {
  const t = buildWaveTray({
    scenario: s.scenario,
    catalogue: s.catalogue,
    mode: s.mode,
    wave: s.wave,
    placed: new Set(placedConcepts(s)),
    rng: s.rng,
    nextUid: s.nextUid,
  });
  const started: GameState = {
    ...s,
    phase: 'placing',
    rng: t.rng,
    nextUid: t.nextUid,
    tray: t.tiles,
    mistakes: 0,
    waveStart: s.score,
    timeLeft: s.timed ? WAVE_MS : null,
  };
  const events: GameEvent[] = [{ type: 'wave-started', wave: s.wave }];
  // An earlier wave can already have met every need, with a part this wave also accepts.
  if (allNeedsMet(started)) return clearWave(started, events);
  return { state: started, events };
}

function allNeedsMet(s: GameState): boolean {
  const placed = new Set(placedConcepts(s));
  return s.scenario.waves[s.wave].needs.every((n) => isNeedMet(n, placed));
}

function place(s: GameState, uid: number, zone: Lane): StepResult {
  const tile = s.tray.find((t) => t.uid === uid);
  if (!tile) return { state: s, events: [] };
  const outcome = classify(s, tile);
  const correct = outcome === 'needed' && s.catalogue.concepts[tile.concept].lane === zone;
  const log = [...s.log, { wave: s.wave, tile, outcome, zone, correct }];

  if (!correct) {
    const score = Math.max(s.waveStart, s.score + POINTS.mistake);
    const miss: Miss = outcome === 'needed' ? 'wrong-zone' : outcome;
    const next: GameState = { ...s, mistakes: s.mistakes + 1, score, log };
    return { state: next, events: [{ type: 'bounced', tile, zone, miss, points: score - s.score }] };
  }

  // The need is met, so every part that would answer it, in any cloud, leaves the tray. Each is logged as rightly
  // left, with what it was before this placement, so the debrief lists every part the player saw.
  const placed = new Set(placedConcepts(s));
  const met = s.scenario.waves[s.wave].needs.filter((n) => !isNeedMet(n, placed) && answers(n, tile.concept));
  const taken = (t: Tile) => t.uid !== uid && met.some((n) => answers(n, t.concept));
  const gone = s.tray.filter(taken).map((t): Decision => ({ wave: s.wave, tile: t, outcome: classify(s, t), zone: null, correct: true }));
  const next: GameState = {
    ...s,
    tray: s.tray.filter((t) => t.uid !== uid && !taken(t)),
    placed: [...s.placed, { tile, zone, wave: s.wave }],
    score: s.score + POINTS.place,
    log: [...log, ...gone],
  };
  const events: GameEvent[] = [{ type: 'placed', tile, zone, points: POINTS.place }];
  if (allNeedsMet(next)) return clearWave(next, events);
  return { state: next, events };
}

/** Logs the parts left in the tray, all rightly left out now that every need is met, and moves to the next wave. */
function clearWave(s: GameState, events: GameEvent[]): StepResult {
  const clean = s.mistakes === 0;
  const points = POINTS.waveClear + (clean ? POINTS.cleanWave : 0);
  const last = s.wave === s.scenario.waves.length - 1;
  const leftovers = s.tray.map(
    (tile): Decision => ({ wave: s.wave, tile, outcome: classify(s, tile), zone: null, correct: true }),
  );
  const next: GameState = {
    ...s,
    tray: [],
    score: s.score + points,
    waves: [...s.waves, { mistakes: s.mistakes, result: 'cleared' }],
    log: [...s.log, ...leftovers],
    phase: last ? 'over' : 'between',
    result: last ? 'offer' : null,
    wave: last ? s.wave : s.wave + 1,
  };
  events.push({ type: 'wave-cleared', wave: s.wave, clean, points });
  if (last) events.push({ type: 'round-over', result: 'offer' });
  return { state: next, events };
}

/** Counts down a timed wave; when time runs out, a needed part still in the tray was a wrong call. */
function tick(s: GameState, ms: number): StepResult {
  if (s.timeLeft === null) return { state: s, events: [] };
  const timeLeft = Math.max(0, s.timeLeft - ms);
  if (timeLeft > 0) return { state: { ...s, timeLeft }, events: [] };
  const leftovers = s.tray.map((tile): Decision => {
    const outcome = classify(s, tile);
    return { wave: s.wave, tile, outcome, zone: null, correct: outcome !== 'needed' };
  });
  const next: GameState = {
    ...s,
    timeLeft,
    phase: 'over',
    result: 'timeout',
    waves: [...s.waves, { mistakes: s.mistakes, result: 'timeout' }],
    log: [...s.log, ...leftovers],
  };
  return { state: next, events: [{ type: 'round-over', result: 'timeout' }] };
}
