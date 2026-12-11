import { describe, expect, it } from 'vitest';
import { buildWaveTray } from '../src/engine/tray';
import type { Mode, Tile } from '../src/engine/types';
import { catalogue, shortener } from './helpers/fixture';

function build(wave: number, mode: Mode = 'aws', rng = 1, placed: string[] = []) {
  return buildWaveTray({ scenario: shortener, catalogue, mode, wave, placed: new Set(placed), rng, nextUid: 100 });
}

const key = (t: Tile) => `${t.concept}@${t.from ?? '-'}`;

describe('buildWaveTray', () => {
  it('holds every unplaced need of the wave exactly once, in the current cloud', () => {
    const { tiles } = build(0);
    const needs = tiles.filter((t) => ['lb', 'api', 'idgen', 'kv'].includes(t.concept) && t.from === 'aws');
    expect(needs.map((t) => t.concept).sort()).toEqual(['api', 'idgen', 'kv', 'lb']);
  });

  it('leaves out a need that an earlier wave already placed, including by an accepted alternative', () => {
    const { tiles } = build(0, 'aws', 1, ['sql']);
    expect(tiles.some((t) => t.concept === 'kv' && t.from === 'aws')).toBe(false);
  });

  it('adds decoys at 0.5, 1, 1.5 and 2 per needed piece, rounded up', () => {
    // Wave 0 also carries one accepted alternative (sql, for kv), which is not a decoy.
    const decoys = (wave: number, placed: string[], alternatives: number) => {
      const { tiles } = build(wave, 'aws', 3, placed);
      return tiles.length - shortener.waves[wave].needs.length - alternatives;
    };
    expect(decoys(0, [], 1)).toBe(2);
    expect(decoys(1, ['lb', 'api', 'idgen', 'kv'], 0)).toBe(2);
    expect(decoys(2, ['lb', 'api', 'idgen', 'kv', 'cache', 'ratelimit'], 0)).toBe(3);
    expect(decoys(3, ['lb', 'api', 'idgen', 'kv', 'cache', 'ratelimit', 'stream', 'search'], 0)).toBe(4);
  });

  it('takes every decoy there is when the pool is too small, with at most one joke', () => {
    // Any cloud, last wave: the pool is k8s plus the two jokes, so only two decoys can be drawn.
    for (let seed = 1; seed <= 30; seed++) {
      const { tiles } = build(3, 'any', seed);
      const decoys = tiles.filter((t) => t.concept !== 'cdn' && t.concept !== 'queue');
      expect(decoys).toHaveLength(2);
      expect(decoys.filter((t) => catalogue.jokes.includes(t.concept))).toHaveLength(1);
    }
  });

  it('shows no cloud names in Any cloud mode', () => {
    for (let seed = 1; seed <= 30; seed++) {
      expect(build(0, 'any', seed).tiles.every((t) => t.from === null)).toBe(true);
    }
  });

  it('draws premature decoys only from later waves', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) build(1, 'any', seed, ['lb', 'api', 'idgen', 'kv']).tiles.forEach((t) => seen.add(t.concept));
    expect(seen.has('stream')).toBe(true);
    expect(seen.has('lb')).toBe(false);
  });

  it('uses other clouds’ names for the needed concepts as wrong-cloud decoys', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) build(0, 'aws', seed).tiles.forEach((t) => seen.add(key(t)));
    expect(seen.has('kv@azure')).toBe(true);
    expect(seen.has('idgen@azure')).toBe(false);
  });

  it('never makes a wrong-cloud decoy with the current cloud’s own name for the concept', () => {
    const placed = ['lb', 'api', 'idgen', 'kv', 'cache', 'ratelimit'];
    for (let seed = 1; seed <= 200; seed++) {
      expect(build(2, 'aws', seed, placed).tiles.some((t) => key(t) === 'search@gcp')).toBe(false);
    }
  });

  it('gives the same tray for the same seed, and a different order for another', () => {
    expect(build(0, 'aws', 7).tiles).toEqual(build(0, 'aws', 7).tiles);
    const orders = new Set([1, 2, 3, 4, 5].map((s) => build(0, 'aws', s).tiles.map(key).join()));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('numbers tiles from nextUid and returns the next free uid', () => {
    const t = build(0);
    expect(t.tiles.map((x) => x.uid).sort((a, b) => a - b)).toEqual([100, 101, 102, 103, 104, 105, 106]);
    expect(t.nextUid).toBe(107);
  });

  it('puts each unmet need’s accepted alternatives in the tray', () => {
    const t = buildWaveTray({ scenario: shortener, catalogue, mode: 'aws', wave: 0, placed: new Set(), rng: 1, nextUid: 1 });
    expect(t.tiles.filter((x) => x.concept === 'sql')).toEqual([expect.objectContaining({ from: 'aws' })]);
  });

  it('leaves out the alternatives of a need already met', () => {
    const t = buildWaveTray({ scenario: shortener, catalogue, mode: 'aws', wave: 0, placed: new Set(['kv']), rng: 1, nextUid: 1 });
    expect(t.tiles.some((x) => x.concept === 'sql' || x.concept === 'kv')).toBe(false);
  });

  it('has no budget', () => {
    expect('budget' in buildWaveTray({ scenario: shortener, catalogue, mode: 'any', wave: 0, placed: new Set(), rng: 1, nextUid: 1 })).toBe(false);
  });

  it('does not count alternatives towards the decoys, nor copy them to other clouds', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const { tiles } = build(0, 'aws', seed);
      expect(tiles.filter((t) => t.concept === 'sql')).toHaveLength(1);
      expect(tiles).toHaveLength(7);
    }
  });
});
