import { describe, expect, it } from 'vitest';
import { classify, newRound, rowInterval, step, type Action, type GameEvent, type GameState } from '../src/engine/engine';
import { LANES, type Lane, type Mode, type Tile } from '../src/engine/types';
import { catalogue, shortener } from './helpers/fixture';

const lane = (l: Lane) => LANES.indexOf(l);

function begin(mode: Mode = 'aws', seed = 1): GameState {
  return step(newRound({ scenario: shortener, catalogue, mode, seed }), { type: 'continue' }).state;
}

let nextTestUid = 10_000;
function tile(concept: string, from: Tile['from'] = 'aws'): Tile {
  return { uid: nextTestUid++, concept, from };
}

/** The state with `t` falling at `row` of lane `l`; the tile it replaces goes back to the front of the queue. */
function at(s: GameState, t: Tile, l: Lane, row = 0): GameState {
  const queue = s.falling ? [s.falling.tile, ...s.queue] : s.queue;
  return { ...s, queue, falling: { tile: t, lane: lane(l), row } };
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

const drop = (s: GameState, t: Tile, l: Lane) => run(at(s, t, l), { type: 'drop' });
const bin = (s: GameState, t: Tile) => run(at(s, t, 'services'), { type: 'bin' });
const cells = (s: GameState, l: Lane) => s.lanes[lane(l)].map((c) => `${c.kind}:${c.tile.concept}`);

/** Plays every falling tile with `policy` until the round is over; continues between waves. */
function play(s: GameState, policy: (s: GameState) => Action[], limit = 2000): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (let i = 0; i < limit && s.phase !== 'over'; i++) {
    const r = run(s, ...(s.phase === 'between' ? [{ type: 'continue' } as Action] : policy(s)));
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

/** Right lane for what is needed now, bin for everything else. */
const perfect = (s: GameState): Action[] => {
  const t = s.falling!.tile;
  if (classify(s, t) !== 'needed') return [{ type: 'bin' }];
  return [{ type: 'moveTo', lane: lane(catalogue.concepts[t.concept].lane) }, { type: 'drop' }];
};

describe('starting a round', () => {
  it('waits between waves at wave 0 with nothing falling', () => {
    const s = newRound({ scenario: shortener, catalogue, mode: 'aws', seed: 1 });
    expect(s.phase).toBe('between');
    expect(s.wave).toBe(0);
    expect(s.falling).toBeNull();
  });

  it('drops the first tile at the top of the Services lane on continue', () => {
    const { state, events } = run(newRound({ scenario: shortener, catalogue, mode: 'aws', seed: 1 }), { type: 'continue' });
    expect(state.phase).toBe('falling');
    expect(state.falling).toMatchObject({ lane: lane('services'), row: 0 });
    expect(events.map((e) => e.type)).toEqual(['wave-started', 'spawned']);
  });
});

describe('falling', () => {
  it('moves the tile down one row a tick and lands it on the sixth tick in an empty lane', () => {
    const s = at(begin(), tile('lb'), 'edge');
    const fiveTicks = run(s, ...Array<Action>(5).fill({ type: 'tick' }));
    expect(fiveTicks.state.falling?.row).toBe(5);
    expect(fiveTicks.events.some((e) => e.type === 'locked')).toBe(false);
    const sixth = run(fiveTicks.state, { type: 'tick' });
    expect(sixth.events.some((e) => e.type === 'locked')).toBe(true);
  });

  it('lands sooner in a fuller lane', () => {
    let s = begin();
    s = drop(s, tile('graph'), 'data').state;
    s = drop(s, tile('graph'), 'data').state;
    const r = run(at(s, tile('kv'), 'data'), ...Array<Action>(4).fill({ type: 'tick' }));
    expect(r.events.some((e) => e.type === 'locked')).toBe(true);
  });

  it('ignores a sideways move into a lane whose stack is already level with the tile', () => {
    let s = begin();
    for (let i = 0; i < 3; i++) s = drop(s, tile('graph'), 'data').state;
    expect(run(at(s, tile('kv'), 'services', 3), { type: 'right' }).state.falling?.lane).toBe(lane('services'));
    expect(run(at(s, tile('kv'), 'services', 2), { type: 'right' }).state.falling?.lane).toBe(lane('data'));
  });

  it('stops a tap-to-lane move at the first lane that blocks it', () => {
    let s = begin();
    for (let i = 0; i < 3; i++) s = drop(s, tile('graph'), 'data').state;
    expect(run(at(s, tile('kv'), 'edge', 3), { type: 'moveTo', lane: lane('async') }).state.falling?.lane).toBe(lane('services'));
    expect(run(at(s, tile('kv'), 'edge', 0), { type: 'moveTo', lane: lane('async') }).state.falling?.lane).toBe(lane('async'));
  });

  it('keeps the tile on the board at the outer lanes', () => {
    expect(run(at(begin(), tile('lb'), 'edge'), { type: 'left' }).state.falling?.lane).toBe(lane('edge'));
    expect(run(at(begin(), tile('lb'), 'async'), { type: 'right' }).state.falling?.lane).toBe(lane('async'));
  });
});

describe('landing rules', () => {
  it('locks a needed piece in its own lane for 100 points', () => {
    const { state, events } = drop(begin(), tile('lb'), 'edge');
    expect(cells(state, 'edge')).toEqual(['locked:lb']);
    expect(state.score).toBe(100);
    expect(events).toContainEqual(expect.objectContaining({ type: 'locked', lane: 'edge', points: 100 }));
  });

  it('turns a needed piece in the wrong lane into debt and brings it back exactly 3 tiles later', () => {
    const t = tile('kv');
    const { state, events } = run(at(begin(), t, 'edge'), { type: 'drop' }, { type: 'bin' }, { type: 'bin' });
    expect(cells(state, 'edge')).toEqual(['debt:kv']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'wrong-lane' }));
    const spawned = events.filter((e) => e.type === 'spawned').map((e) => e.tile.uid);
    expect(spawned[2]).toBe(t.uid);
  });

  it('takes 25 points for binning a needed piece, never below zero, and brings it back 3 tiles later', () => {
    const scored = drop(begin(), tile('lb'), 'edge').state;
    const t = tile('kv');
    const once = bin(scored, t);
    expect(once.events).toContainEqual(expect.objectContaining({ type: 'binned', outcome: 'needed', points: -25 }));
    expect(once.state.score).toBe(75);
    const { events } = run(once.state, { type: 'bin' }, { type: 'bin' });
    expect([...once.events, ...events].filter((e) => e.type === 'spawned').map((e) => e.tile.uid)[2]).toBe(t.uid);
    expect(bin(begin(), tile('kv')).state.score).toBe(0);
  });

  it('treats a later wave’s need as premature: debt in its own lane, 25 points binned', () => {
    expect(drop(begin(), tile('cache'), 'data').events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'premature' }));
    expect(bin(begin(), tile('cache')).events).toContainEqual(expect.objectContaining({ type: 'binned', outcome: 'premature', points: 25 }));
  });

  it('treats a decoy as debt wherever it lands, 25 points binned', () => {
    expect(drop(begin(), tile('k8s'), 'services').events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'decoy' }));
    expect(drop(begin(), tile('blockchain'), 'async').events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'decoy' }));
    expect(bin(begin(), tile('k8s')).events).toContainEqual(expect.objectContaining({ type: 'binned', outcome: 'decoy', points: 25 }));
  });

  it('treats another cloud’s name for a needed concept as a wrong-cloud decoy', () => {
    expect(drop(begin('aws'), tile('kv', 'azure'), 'data').events).toContainEqual(
      expect.objectContaining({ type: 'debt', outcome: 'wrong-cloud' }),
    );
    expect(bin(begin('aws'), tile('kv', 'azure')).events).toContainEqual(
      expect.objectContaining({ type: 'binned', outcome: 'wrong-cloud', points: 25 }),
    );
  });

  it('treats a second copy of a placed concept as already placed, by concept', () => {
    const s = drop(begin(), tile('lb'), 'edge').state;
    expect(drop(s, tile('lb'), 'edge').events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'already' }));
    expect(bin(s, tile('lb')).events).toContainEqual(expect.objectContaining({ type: 'binned', outcome: 'already', points: 25 }));
  });

  it('locks an accepted alternative for the need, after which the main answer is already placed', () => {
    const s = drop(begin(), tile('sql'), 'data').state;
    expect(cells(s, 'data')).toEqual(['locked:sql']);
    expect(drop(s, tile('kv'), 'data').events).toContainEqual(expect.objectContaining({ type: 'debt', outcome: 'already' }));
  });

  it('logs every decision with whether it was right', () => {
    let s = begin();
    s = drop(s, tile('lb'), 'edge').state;
    s = drop(s, tile('kv'), 'edge').state;
    s = bin(s, tile('k8s')).state;
    expect(s.log.map((d) => [d.tile.concept, d.lane, d.outcome, d.correct])).toEqual([
      ['lb', 'edge', 'needed', true],
      ['kv', 'edge', 'needed', false],
      ['k8s', null, 'decoy', true],
    ]);
  });
});

describe('waves', () => {
  /** Locks wave 0's four needs, with a decoy dropped into Services between them. */
  function clearWaveZeroWithDebt(): { state: GameState; events: GameEvent[] } {
    let s = begin();
    s = drop(s, tile('api'), 'services').state;
    s = drop(s, tile('k8s'), 'services').state;
    s = drop(s, tile('idgen'), 'services').state;
    s = drop(s, tile('lb'), 'edge').state;
    return drop(s, tile('kv'), 'data');
  }

  it('clears when every need is locked: the pieces ship, the debt stays and drops into the gaps', () => {
    const { state, events } = clearWaveZeroWithDebt();
    expect(state.design).toEqual(['api', 'idgen', 'lb', 'kv']);
    expect(cells(state, 'services')).toEqual(['debt:k8s']);
    expect(cells(state, 'edge')).toEqual([]);
    expect(state.phase).toBe('between');
    expect(state.wave).toBe(1);
    expect(state.falling).toBeNull();
    expect(events).toContainEqual(expect.objectContaining({ type: 'wave-cleared', wave: 0, clean: false, points: 200 }));
    expect(state.score).toBe(400 + 200);
  });

  it('pays 100 more for a clean wave and pays off the oldest debt', () => {
    let s = run(clearWaveZeroWithDebt().state, { type: 'continue' }).state;
    s = drop(s, tile('cache'), 'data').state;
    const { state, events } = drop(s, tile('ratelimit'), 'edge');
    expect(events).toContainEqual(expect.objectContaining({ type: 'wave-cleared', wave: 1, clean: true, points: 300 }));
    expect(cells(state, 'services')).toEqual([]);
    expect(state.score).toBe(600 + 200 + 300);
    expect(state.waves.map((w) => w.debt)).toEqual([1, 0]);
  });

  it('makes the offer after the last wave with perfect play, in every mode and for many seeds', () => {
    for (const mode of ['aws', 'azure', 'gcp', 'any'] as const) {
      for (let seed = 1; seed <= 50; seed++) {
        const { state } = play(newRound({ scenario: shortener, catalogue, mode, seed }), perfect);
        expect(state.result).toBe('offer');
        expect(state.waves.map((w) => w.debt)).toEqual([0, 0, 0, 0]);
      }
    }
  });
});

describe('ending a round', () => {
  it('is an outage when a tile lands in a full lane', () => {
    let s = begin();
    for (let i = 0; i < 6; i++) s = drop(s, tile('graph'), 'data').state;
    const { state, events } = drop(s, tile('kv'), 'data');
    expect(state.phase).toBe('over');
    expect(state.result).toBe('outage');
    expect(events).toContainEqual({ type: 'round-over', result: 'outage', lane: 'data' });
    expect(state.waves).toEqual([{ debt: 6, result: 'outage' }]);
  });

  it('gives no time at all over a full lane: the next tick is the outage', () => {
    let s = begin();
    for (let i = 0; i < 6; i++) s = drop(s, tile('graph'), 'data').state;
    expect(run(at(s, tile('kv'), 'data'), { type: 'tick' }).state.result).toBe('outage');
  });

  it('misses the deadline when the wave’s tile budget runs out, so binning everything ends the round', () => {
    const start = begin();
    const { state, events } = play(start, () => [{ type: 'bin' }]);
    expect(state.result).toBe('deadline');
    expect(events.filter((e) => e.type === 'spawned')).toHaveLength(start.budget - 1);
    expect(state.waves).toEqual([{ debt: 0, result: 'deadline' }]);
  });

  it('always ends, whatever the player does', () => {
    for (let seed = 1; seed <= 100; seed++) {
      let choice = seed;
      const random = (): Action[] => {
        choice = (choice * 1103515245 + 12345) % 2147483648;
        const pick = choice % 6;
        return pick === 5 ? [{ type: 'bin' }] : [{ type: 'moveTo', lane: pick % 4 }, { type: 'drop' }];
      };
      expect(play(newRound({ scenario: shortener, catalogue, mode: 'aws', seed }), random).state.phase).toBe('over');
    }
  });

  it('ignores actions that don’t fit the phase', () => {
    const between = newRound({ scenario: shortener, catalogue, mode: 'aws', seed: 1 });
    expect(step(between, { type: 'drop' })).toEqual({ state: between, events: [] });
    const falling = begin();
    expect(step(falling, { type: 'continue' })).toEqual({ state: falling, events: [] });
  });
});

describe('determinism', () => {
  it('gives the same tiles and result for the same moves, however many ticks pass', () => {
    const quick = play(newRound({ scenario: shortener, catalogue, mode: 'gcp', seed: 9 }), perfect);
    // One tick per call: a needed tile falls row by row to land instead of being dropped; anything else falls a row first.
    const slow = play(newRound({ scenario: shortener, catalogue, mode: 'gcp', seed: 9 }), (s) => {
      const actions = perfect(s);
      return actions[0].type === 'bin' ? [{ type: 'tick' }, ...actions] : [actions[0], { type: 'tick' }];
    });
    const tiles = (events: GameEvent[]) => events.filter((e) => e.type === 'spawned').map((e) => `${e.tile.concept}@${e.tile.from}`);
    expect(tiles(slow.events)).toEqual(tiles(quick.events));
    expect(slow.state.score).toBe(quick.state.score);
    expect(slow.state.result).toBe('offer');
  });
});

describe('rowInterval', () => {
  it('starts at 900 ms a row and speeds up by 0.85 a wave', () => {
    expect(rowInterval(0)).toBe(900);
    expect(rowInterval(1)).toBeCloseTo(765);
    expect(rowInterval(3)).toBeCloseTo(552.7, 1);
  });
});
