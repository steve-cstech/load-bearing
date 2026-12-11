import { POINTS } from './scoring';
import { buildWaveQueue, isNeedMet } from './stream';
import { LANE_HEIGHT, LANES, type Catalogue, type Lane, type Mode, type Scenario, type Tile } from './types';

/**
 * The game as a pure reducer: `step(state, action)` returns the next state and what happened. No DOM, no timers;
 * the caller sends a tick each time a row's worth of time has passed.
 */

/** What a tile turns out to be when it lands or is binned. */
export type Outcome = 'needed' | 'premature' | 'decoy' | 'wrong-cloud' | 'already';
/** Why a block is debt: its tile's outcome, or a needed piece put in the wrong lane. */
export type DebtReason = Exclude<Outcome, 'needed'> | 'wrong-lane';

export type Phase = 'between' | 'falling' | 'over';
export type Result = 'offer' | 'outage' | 'deadline';

export interface Cell {
  kind: 'locked' | 'debt';
  tile: Tile;
  reason: DebtReason | null;
  /** Order of arrival across the board; the oldest debt is paid off first. */
  seq: number;
}

export interface Falling {
  tile: Tile;
  /** Index into LANES. */
  lane: number;
  /** 0 is the top slot. */
  row: number;
}

export interface Decision {
  wave: number;
  tile: Tile;
  outcome: Outcome;
  /** Where it landed, or null if binned. */
  lane: Lane | null;
  correct: boolean;
}

export interface WaveRecord {
  /** Debt blocks this wave created. */
  debt: number;
  result: 'cleared' | 'outage' | 'deadline';
}

export interface GameState {
  scenario: Scenario;
  catalogue: Catalogue;
  mode: Mode;
  phase: Phase;
  result: Result | null;
  /** The wave being played, or between waves the next one. */
  wave: number;
  rng: number;
  nextUid: number;
  nextSeq: number;
  /** Each lane's blocks, bottom first, in LANES order. */
  lanes: Cell[][];
  /** Shipped concepts, in the order they locked. */
  design: string[];
  queue: Tile[];
  falling: Falling | null;
  /** Tiles dropped this wave, and the most it may drop. */
  dropped: number;
  budget: number;
  newDebt: number;
  score: number;
  waves: WaveRecord[];
  log: Decision[];
}

export type Action =
  | { type: 'tick' }
  | { type: 'left' }
  | { type: 'right' }
  | { type: 'moveTo'; lane: number }
  | { type: 'drop' }
  | { type: 'bin' }
  | { type: 'continue' };

export type GameEvent =
  | { type: 'wave-started'; wave: number }
  | { type: 'spawned'; tile: Tile }
  | { type: 'locked'; tile: Tile; lane: Lane; points: number }
  | { type: 'debt'; tile: Tile; lane: Lane; outcome: DebtReason }
  | { type: 'binned'; tile: Tile; outcome: Outcome; points: number }
  | { type: 'wave-cleared'; wave: number; clean: boolean; paidOff: Tile | null; points: number }
  | { type: 'round-over'; result: Result; lane: Lane | null };

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

/** New tiles appear at the top of this lane. */
const SPAWN_LANE = LANES.indexOf('services');
/** A binned or misplaced needed piece comes back as the third tile after the current one. */
const RETURN_AFTER = 2;

const FIRST_ROW_MS = 900;
const SPEED_UP = 0.85;

/** Milliseconds per row in a wave (0-based). */
export function rowInterval(wave: number): number {
  return FIRST_ROW_MS * SPEED_UP ** wave;
}

export function newRound(input: { scenario: Scenario; catalogue: Catalogue; mode: Mode; seed: number }): GameState {
  return {
    scenario: input.scenario,
    catalogue: input.catalogue,
    mode: input.mode,
    phase: 'between',
    result: null,
    wave: 0,
    rng: input.seed >>> 0,
    nextUid: 1,
    nextSeq: 1,
    lanes: LANES.map(() => []),
    design: [],
    queue: [],
    falling: null,
    dropped: 0,
    budget: 0,
    newDebt: 0,
    score: 0,
    waves: [],
    log: [],
  };
}

/** Concepts in the design or locked this wave. */
function placedSet(s: GameState): Set<string> {
  const placed = new Set(s.design);
  for (const cells of s.lanes) for (const c of cells) if (c.kind === 'locked') placed.add(c.tile.concept);
  return placed;
}

/** What `tile` is right now: needed this wave, needed later, a decoy, another cloud's name, or a repeat. */
export function classify(s: GameState, tile: Tile): Outcome {
  if (s.mode !== 'any' && tile.from !== null && tile.from !== s.mode) return 'wrong-cloud';
  const placed = placedSet(s);
  const waves = s.scenario.waves;
  const matches = (need: { concept: string; alsoAccepted: readonly string[] }) =>
    need.concept === tile.concept || need.alsoAccepted.includes(tile.concept);
  if (waves[s.wave].needs.some((n) => !isNeedMet(n, placed) && matches(n))) return 'needed';
  if (placed.has(tile.concept)) return 'already';
  if (waves.slice(s.wave + 1).some((w) => w.needs.some((n) => n.concept === tile.concept))) return 'premature';
  if (waves.slice(0, s.wave + 1).some((w) => w.needs.some(matches))) return 'already';
  return 'decoy';
}

const height = (s: GameState, lane: number) => s.lanes[lane].length;

/** True when lane `lane` has a block at `row` or below it, so a tile at `row` can't move in. */
const blocks = (s: GameState, lane: number, row: number) => height(s, lane) >= LANE_HEIGHT - row;

export function step(s: GameState, action: Action): StepResult {
  const unchanged = { state: s, events: [] };
  if (action.type === 'continue') return s.phase === 'between' ? startWave(s) : unchanged;
  if (s.phase !== 'falling' || s.falling === null) return unchanged;
  const f = s.falling;
  switch (action.type) {
    case 'tick':
      if (f.row < LANE_HEIGHT - 1 - height(s, f.lane)) return { state: { ...s, falling: { ...f, row: f.row + 1 } }, events: [] };
      return land(s);
    case 'left':
      return moveTowards(s, f.lane - 1);
    case 'right':
      return moveTowards(s, f.lane + 1);
    case 'moveTo':
      return moveTowards(s, action.lane);
    case 'drop':
      return land(s);
    case 'bin':
      return binTile(s);
  }
}

/** Moves one lane at a time towards `target`, stopping at the board's edge or at a lane that blocks the tile. */
function moveTowards(s: GameState, target: number): StepResult {
  const f = s.falling!;
  const goal = Math.max(0, Math.min(LANES.length - 1, target));
  let lane = f.lane;
  while (lane !== goal) {
    const next = lane + Math.sign(goal - lane);
    if (blocks(s, next, f.row)) break;
    lane = next;
  }
  return { state: lane === f.lane ? s : { ...s, falling: { ...f, lane } }, events: [] };
}

function startWave(s: GameState): StepResult {
  const q = buildWaveQueue({
    scenario: s.scenario,
    catalogue: s.catalogue,
    mode: s.mode,
    wave: s.wave,
    placed: placedSet(s),
    rng: s.rng,
    nextUid: s.nextUid,
  });
  const started: GameState = {
    ...s,
    phase: 'falling',
    rng: q.rng,
    nextUid: q.nextUid,
    queue: q.tiles,
    budget: q.budget,
    dropped: 0,
    newDebt: 0,
  };
  const events: GameEvent[] = [{ type: 'wave-started', wave: s.wave }];
  if (allNeedsMet(started)) return clearWave(started, events);
  return spawn(started, events);
}

function allNeedsMet(s: GameState): boolean {
  const placed = placedSet(s);
  return s.scenario.waves[s.wave].needs.every((n) => isNeedMet(n, placed));
}

/** Drops the next tile, or ends the round if the wave's tile budget is spent. */
function spawn(s: GameState, events: GameEvent[]): StepResult {
  if (s.dropped >= s.budget || s.queue.length === 0) return endRound({ ...s, falling: null }, events, 'deadline', null);
  const [tile, ...queue] = s.queue;
  events.push({ type: 'spawned', tile });
  return { state: { ...s, queue, falling: { tile, lane: SPAWN_LANE, row: 0 }, dropped: s.dropped + 1 }, events };
}

function bringBack(queue: Tile[], tile: Tile): Tile[] {
  const at = Math.min(RETURN_AFTER, queue.length);
  return [...queue.slice(0, at), tile, ...queue.slice(at)];
}

function binTile(s: GameState): StepResult {
  const tile = s.falling!.tile;
  const outcome = classify(s, tile);
  const needed = outcome === 'needed';
  const points = needed ? POINTS.binNeeded : POINTS.binRight;
  const next: GameState = {
    ...s,
    falling: null,
    score: Math.max(0, s.score + points),
    queue: needed ? bringBack(s.queue, tile) : s.queue,
    log: [...s.log, { wave: s.wave, tile, outcome, lane: null, correct: !needed }],
  };
  return spawn(next, [{ type: 'binned', tile, outcome, points }]);
}

function land(s: GameState): StepResult {
  const { tile, lane: li } = s.falling!;
  const lane = LANES[li];
  if (height(s, li) >= LANE_HEIGHT) return endRound({ ...s, falling: null }, [], 'outage', lane);

  const outcome = classify(s, tile);
  const ownLane = s.catalogue.concepts[tile.concept].lane === lane;
  const locks = outcome === 'needed' && ownLane;
  const cell: Cell = {
    kind: locks ? 'locked' : 'debt',
    tile,
    reason: locks ? null : outcome === 'needed' ? 'wrong-lane' : outcome,
    seq: s.nextSeq,
  };
  const lanes = s.lanes.map((cells, i) => (i === li ? [...cells, cell] : cells));
  const next: GameState = {
    ...s,
    lanes,
    nextSeq: s.nextSeq + 1,
    falling: null,
    score: s.score + (locks ? POINTS.lock : 0),
    newDebt: s.newDebt + (locks ? 0 : 1),
    queue: outcome === 'needed' && !locks ? bringBack(s.queue, tile) : s.queue,
    log: [...s.log, { wave: s.wave, tile, outcome, lane, correct: locks }],
  };
  const events: GameEvent[] = [
    locks
      ? { type: 'locked', tile, lane, points: POINTS.lock }
      : { type: 'debt', tile, lane, outcome: cell.reason as DebtReason },
  ];
  if (locks && allNeedsMet(next)) return clearWave(next, events);
  return spawn(next, events);
}

/** Ships the locked pieces, lets the debt drop into the gaps, and pays off the oldest debt after a clean wave. */
function clearWave(s: GameState, events: GameEvent[]): StepResult {
  const shipped = s.lanes
    .flat()
    .filter((c) => c.kind === 'locked')
    .sort((a, b) => a.seq - b.seq)
    .map((c) => c.tile.concept);
  let lanes = s.lanes.map((cells) => cells.filter((c) => c.kind === 'debt'));
  const clean = s.newDebt === 0;
  let paidOff: Tile | null = null;
  if (clean) {
    const oldest = lanes.flat().sort((a, b) => a.seq - b.seq)[0];
    if (oldest) {
      paidOff = oldest.tile;
      lanes = lanes.map((cells) => cells.filter((c) => c !== oldest));
    }
  }
  const points = POINTS.waveClear + (clean ? POINTS.cleanWave : 0);
  const last = s.wave === s.scenario.waves.length - 1;
  const next: GameState = {
    ...s,
    lanes,
    design: [...s.design, ...shipped],
    queue: [],
    falling: null,
    score: s.score + points,
    waves: [...s.waves, { debt: s.newDebt, result: 'cleared' }],
    phase: last ? 'over' : 'between',
    result: last ? 'offer' : null,
    wave: last ? s.wave : s.wave + 1,
  };
  events.push({ type: 'wave-cleared', wave: s.wave, clean, paidOff, points });
  if (last) events.push({ type: 'round-over', result: 'offer', lane: null });
  return { state: next, events };
}

function endRound(s: GameState, events: GameEvent[], result: 'outage' | 'deadline', lane: Lane | null): StepResult {
  events.push({ type: 'round-over', result, lane });
  return {
    state: { ...s, phase: 'over', result, waves: [...s.waves, { debt: s.newDebt, result }] },
    events,
  };
}
