import { describe, expect, it } from 'vitest';
import {
  classify,
  clockWarning,
  newGame,
  placedConcepts,
  step,
  WARN_MS,
  WAVE_MS,
  type Action,
  type GameEvent,
  type GameState,
  type Miss,
} from '../src/engine/game';
import type { Lane, Scenario, Tile } from '../src/engine/types';
import { catalogue, shortener } from './helpers/fixture';

function fresh(timed = true, seed = 1, scenario: Scenario = shortener): GameState {
  return newGame({ scenario, catalogue, mode: 'aws', seed, timed });
}

function begin(timed = true, seed = 1): GameState {
  return step(fresh(timed, seed), { type: 'continue' }).state;
}

function run(s: GameState, ...actions: Action[]): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (const a of actions) {
    const r = step(s, a);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

let nextTestUid = 10_000;
/** The state with a made-up tile added to the tray. */
function withTile(s: GameState, concept: string, from: Tile['from'] = 'aws'): { state: GameState; tile: Tile } {
  const tile = { uid: nextTestUid++, concept, from };
  return { state: { ...s, tray: [...s.tray, tile] }, tile };
}

/** The tray's own-cloud tile for `concept`. */
function inTray(s: GameState, concept: string): Tile {
  const t = s.tray.find((x) => x.concept === concept && x.from === 'aws');
  if (!t) throw new Error(`no ${concept} in the tray`);
  return t;
}

const zoneOf = (concept: string): Lane => catalogue.concepts[concept].lane;
const place = (s: GameState, t: Tile, zone: Lane = zoneOf(t.concept)): Action => ({ type: 'place', uid: t.uid, zone });
const placeConcept = (s: GameState, concept: string) => run(s, place(s, inTray(s, concept)));

/** Every wave played right: continue between waves, place the first needed part in its zone. */
function perfect(s: GameState, limit = 200): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (let i = 0; i < limit && s.phase !== 'over'; i++) {
    const t = s.tray.find((x) => classify(s, x) === 'needed');
    const r = run(s, s.phase === 'between' || !t ? { type: 'continue' } : place(s, t));
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

describe('starting a round', () => {
  it('starts between waves with nothing placed', () => {
    const s = fresh();
    expect(s.phase).toBe('between');
    expect(s.wave).toBe(0);
    expect(s.tray).toEqual([]);
    expect(s.placed).toEqual([]);
    expect(s.score).toBe(0);
    expect(s.result).toBeNull();
  });

  it('continue deals the wave’s tray and starts the clock', () => {
    const { state, events } = run(fresh(true), { type: 'continue' });
    expect(state.phase).toBe('placing');
    expect(state.timeLeft).toBe(WAVE_MS);
    expect(WAVE_MS).toBe(60_000);
    expect(state.mistakes).toBe(0);
    expect(state.waveStart).toBe(0);
    for (const c of ['lb', 'api', 'idgen', 'kv', 'sql']) expect(inTray(state, c)).toBeDefined();
    expect(events).toEqual([{ type: 'wave-started', wave: 0 }]);

    expect(begin(false).timeLeft).toBeNull();
  });

  it('ignores continue while placing and anything but continue between waves', () => {
    const s = begin();
    expect(step(s, { type: 'continue' })).toEqual({ state: s, events: [] });
    expect(step(s, { type: 'continue' }).state).toBe(s);
    const between = fresh();
    expect(step(between, { type: 'tick', ms: 1000 }).state).toBe(between);
    expect(step(between, { type: 'place', uid: 1, zone: 'edge' }).state).toBe(between);
  });

  it('clears a wave straight away when an earlier wave already met its needs', () => {
    const twice: Scenario = {
      id: 'twice',
      waves: [
        { needs: [{ concept: 'kv', alsoAccepted: ['sql'] }], decoys: [] },
        { needs: [{ concept: 'sql', alsoAccepted: [] }], decoys: [] },
      ],
    };
    const first = run(fresh(true, 1, twice), { type: 'continue' }).state;
    const second = run(placeConcept(first, 'sql').state, { type: 'continue' });
    expect(second.state.phase).toBe('over');
    expect(second.state.result).toBe('offer');
    expect(second.events.map((e) => e.type)).toEqual(['wave-started', 'wave-cleared', 'round-over']);
  });
});

describe('placing', () => {
  it('places a needed part in its own zone for 100', () => {
    const s = begin();
    const lb = inTray(s, 'lb');
    const { state, events } = run(s, place(s, lb, 'edge'));
    expect(state.placed).toEqual([{ tile: lb, zone: 'edge', wave: 0 }]);
    expect(state.tray.some((t) => t.uid === lb.uid)).toBe(false);
    expect(state.score).toBe(100);
    expect(state.log.at(-1)).toEqual({ wave: 0, tile: lb, outcome: 'needed', zone: 'edge', correct: true });
    expect(events).toEqual([{ type: 'placed', tile: lb, zone: 'edge', points: 100 }]);
    expect(placedConcepts(state)).toEqual(['lb']);
  });

  it('bounces a needed part in the wrong zone as wrong-zone, −25, and keeps it in the tray', () => {
    const s = placeConcept(begin(), 'lb').state;
    const api = inTray(s, 'api');
    const { state, events } = run(s, place(s, api, 'data'));
    expect(state.tray).toContainEqual(api);
    expect(state.placed.map((p) => p.tile.concept)).toEqual(['lb']);
    expect(state.mistakes).toBe(1);
    expect(state.score).toBe(75);
    expect(state.log.at(-1)).toEqual({ wave: 0, tile: api, outcome: 'needed', zone: 'data', correct: false });
    expect(events).toEqual([{ type: 'bounced', tile: api, zone: 'data', miss: 'wrong-zone', points: -25 }]);
  });

  it.each<[string, string, Tile['from'], Lane, Miss]>([
    ['a decoy', 'graph', 'aws', 'data', 'decoy'],
    ['a premature part', 'cache', 'aws', 'data', 'premature'],
    ['another cloud’s name', 'kv', 'azure', 'data', 'wrong-cloud'],
    ['a second copy', 'lb', 'aws', 'edge', 'already'],
  ])(
    'bounces a decoy, a premature part, another cloud’s name and a second copy with their outcomes: %s',
    (_, concept, from, zone, miss) => {
      const { state: s, tile } = withTile(placeConcept(begin(), 'lb').state, concept, from);
      const { state, events } = run(s, { type: 'place', uid: tile.uid, zone });
      expect(state.tray).toContainEqual(tile);
      expect(state.mistakes).toBe(1);
      expect(state.score).toBe(75);
      expect(state.log.at(-1)).toEqual({ wave: 0, tile, outcome: miss, zone, correct: false });
      expect(events).toEqual([{ type: 'bounced', tile, zone, miss, points: -25 }]);
    },
  );

  it('never takes a wave’s mistakes below the score it started with', () => {
    const s = begin();
    const lb = inTray(s, 'lb');
    const { state } = run(s, place(s, lb, 'data'), place(s, lb, 'async'), place(s, lb, 'services'));
    expect(state.mistakes).toBe(3);
    expect(state.score).toBe(0);

    // In a later wave the floor is that wave's starting score, not 0.
    let later = run(s, ...['lb', 'api', 'idgen', 'kv'].map((c) => place(s, inTray(s, c))), { type: 'continue' }).state;
    expect(later.wave).toBe(1);
    const start = later.score;
    expect(later.waveStart).toBe(start);
    const cache = inTray(later, 'cache');
    later = run(later, place(later, cache, 'edge'), place(later, cache, 'edge')).state;
    expect(later.score).toBe(start);
  });

  it('ignores a uid that is not in the tray', () => {
    const s = begin();
    expect(step(s, { type: 'place', uid: 99_999, zone: 'edge' }).state).toBe(s);
    expect(step(s, { type: 'place', uid: 99_999, zone: 'edge' }).events).toEqual([]);
  });

  it('placing an accepted alternative meets the need and takes the other choices out of the tray', () => {
    const { state: s } = withTile(begin(), 'kv', 'azure');
    const sql = inTray(s, 'sql');
    const { state, events } = run(s, place(s, sql, 'data'));
    expect(events).toEqual([{ type: 'placed', tile: sql, zone: 'data', points: 100 }]);
    expect(placedConcepts(state)).toEqual(['sql']);
    expect(state.tray.some((t) => t.concept === 'kv' || t.concept === 'sql')).toBe(false);
    expect(classify(state, { uid: 1, concept: 'kv', from: 'aws' })).toBe('already');
    expect(state.tray).toEqual(s.tray.filter((t) => t.concept !== 'kv' && t.concept !== 'sql'));
  });
  it('logs each part a placement takes out of the tray as rightly left, with what it was before', () => {
    const { state: s } = withTile(begin(), 'kv', 'azure');
    const sql = inTray(s, 'sql');
    const removed = s.tray.filter((t) => t.uid !== sql.uid && (t.concept === 'kv' || t.concept === 'sql'));
    expect(removed.length).toBeGreaterThan(1);
    const { state } = run(s, place(s, sql, 'data'));
    expect(state.log.slice(s.log.length)).toEqual([
      { wave: 0, tile: sql, outcome: 'needed', zone: 'data', correct: true },
      ...removed.map((tile) => ({ wave: 0, tile, outcome: classify(s, tile), zone: null, correct: true })),
    ]);
    // Another cloud's copy is that; the same cloud's alternative was an answer too.
    expect(state.log.find((d) => d.tile.from === 'azure')?.outcome).toBe('wrong-cloud');
  });
});

describe('clearing waves', () => {
  it('clears the wave when every need is in: +200, +100 when clean, leftovers logged as right', () => {
    const s = begin();
    // Placing a need also takes its other-cloud copies and alternatives out of the tray.
    const leftovers = s.tray.filter((t) => !['lb', 'api', 'idgen', 'kv', 'sql'].includes(t.concept));
    expect(leftovers.length).toBeGreaterThan(0);
    const { state, events } = run(s, ...['lb', 'api', 'idgen', 'kv'].map((c) => place(s, inTray(s, c))));
    expect(events.at(-1)).toEqual({ type: 'wave-cleared', wave: 0, clean: true, points: 300 });
    expect(state.score).toBe(400 + 300);
    expect(state.phase).toBe('between');
    expect(state.wave).toBe(1);
    expect(state.tray).toEqual([]);
    expect(state.waves).toEqual([{ mistakes: 0, result: 'cleared' }]);
    // Every part not placed is logged once as rightly left: the copies and alternatives each placement took out of the
    // tray, then what was still there when the wave cleared.
    const placedUids = new Set(['lb', 'api', 'idgen', 'kv'].map((c) => inTray(s, c).uid));
    const leftLog = state.log.filter((d) => d.zone === null);
    expect(leftLog.map((d) => d.tile.uid).sort((a, b) => a - b)).toEqual(
      s.tray.filter((t) => !placedUids.has(t.uid)).map((t) => t.uid).sort((a, b) => a - b),
    );
    expect(leftLog.every((d) => d.correct)).toBe(true);
    const leftoverLog = leftLog.slice(-leftovers.length);
    expect(leftoverLog.map((d) => d.tile)).toEqual(leftovers);
    expect(leftoverLog.every((d) => d.outcome !== 'needed')).toBe(true);

    const lb = inTray(s, 'lb');
    const messy = run(s, place(s, lb, 'data'), ...['lb', 'api', 'idgen', 'kv'].map((c) => place(s, inTray(s, c))));
    expect(messy.events.at(-1)).toEqual({ type: 'wave-cleared', wave: 0, clean: false, points: 200 });
    expect(messy.state.waves).toEqual([{ mistakes: 1, result: 'cleared' }]);
  });

  it('ends with an offer after the last wave', () => {
    const { state, events } = perfect(fresh());
    expect(state.phase).toBe('over');
    expect(state.result).toBe('offer');
    expect(state.waves).toEqual(Array(4).fill({ mistakes: 0, result: 'cleared' }));
    expect(state.score).toBe(10 * 100 + 4 * 300);
    expect(placedConcepts(state)).toHaveLength(10);
    expect(events.filter((e) => e.type === 'round-over')).toEqual([{ type: 'round-over', result: 'offer' }]);
    expect(events.at(-1)).toEqual({ type: 'round-over', result: 'offer' });
  });
});

describe('the clock', () => {
  it('untimed rounds ignore ticks', () => {
    const s = begin(false);
    expect(step(s, { type: 'tick', ms: 999_999 })).toEqual({ state: s, events: [] });
    expect(step(s, { type: 'tick', ms: 999_999 }).state).toBe(s);
  });

  it('counts down in a timed wave', () => {
    const { state, events } = run(begin(), { type: 'tick', ms: 1000 });
    expect(state.timeLeft).toBe(WAVE_MS - 1000);
    expect(state.phase).toBe('placing');
    expect(events).toEqual([]);
  });

  it('warns once, on the tick that takes a timed wave to 10 seconds left', () => {
    const s = begin();
    const at = (ms: number) => ({ ...s, timeLeft: ms });
    expect(WARN_MS).toBe(10_000);
    expect(clockWarning(at(10_100), at(10_000))).toBe(true);
    expect(clockWarning(at(10_100), at(9_000))).toBe(true);
    expect(clockWarning(at(10_000), at(9_900))).toBe(false);
    expect(clockWarning(at(20_000), at(10_001))).toBe(false);
    // Not when the tick ends the wave, which announces itself, nor in an untimed round.
    expect(clockWarning(at(10_100), { ...at(0), phase: 'over' })).toBe(false);
    expect(clockWarning({ ...s, timeLeft: null }, { ...s, timeLeft: null })).toBe(false);
  });

  it('a tick larger than the time left ends the wave exactly once', () => {
    const s = placeConcept(begin(), 'lb').state;
    const { state, events } = run(s, { type: 'tick', ms: 999_999 });
    expect(events).toEqual([{ type: 'round-over', result: 'timeout' }]);
    expect(state.phase).toBe('over');
    expect(state.result).toBe('timeout');
    expect(state.timeLeft).toBe(0);
    expect(state.waves).toEqual([{ mistakes: 0, result: 'timeout' }]);
    const leftovers = state.log.slice(s.log.length);
    expect(leftovers.every((d) => d.zone === null)).toBe(true);
    expect(leftovers.map((d) => d.tile)).toEqual(s.tray);
    expect(leftovers.find((d) => d.tile.uid === inTray(s, 'api').uid)).toMatchObject({ outcome: 'needed', correct: false });
    expect(leftovers.filter((d) => d.outcome !== 'needed').every((d) => d.correct)).toBe(true);

    const again = step(state, { type: 'tick', ms: 999_999 });
    expect(again.state).toBe(state);
    expect(again.events).toEqual([]);
  });
});

describe('determinism', () => {
  it('is deterministic for a seed', () => {
    const play = () => {
      const s = begin(true, 42);
      const lb = inTray(s, 'lb');
      return run(s, place(s, lb, 'data'), place(s, lb), { type: 'tick', ms: 500 }, place(s, inTray(s, 'sql'))).state;
    };
    expect(play()).toEqual(play());
    expect(perfect(fresh(true, 7))).toEqual(perfect(fresh(true, 7)));
  });
});
