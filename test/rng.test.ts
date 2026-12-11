import { describe, expect, it } from 'vitest';
import { dailySeed, dayNumber, hashString, nextRandom, shuffle, utcDate } from '../src/engine/rng';

function draws(seed: number, n: number): number[] {
  const out: number[] = [];
  let state = seed;
  for (let i = 0; i < n; i++) {
    const r = nextRandom(state);
    out.push(r.value);
    state = r.state;
  }
  return out;
}

describe('nextRandom', () => {
  it('gives the same sequence for the same seed', () => {
    expect(draws(42, 20)).toEqual(draws(42, 20));
  });

  it('gives a different sequence for a different seed', () => {
    expect(draws(42, 5)).not.toEqual(draws(43, 5));
  });

  it('stays in [0, 1)', () => {
    for (const v of draws(7, 1000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('hashString', () => {
  it('matches the FNV-1a 32-bit test vectors', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('a')).toBe(0xe40c292c);
    expect(hashString('foobar')).toBe(0xbf9cf968);
  });
});

describe('shuffle', () => {
  it('returns a permutation and leaves the input alone', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const { items } = shuffle(input, 99);
    expect([...items].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('is deterministic for a seed and moves items for most seeds', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(shuffle(input, 5).items).toEqual(shuffle(input, 5).items);
    const unchanged = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((s) => shuffle(input, s).items.join() === input.join());
    expect(unchanged.length).toBeLessThan(2);
  });

  it('returns the advanced RNG state', () => {
    expect(shuffle([1, 2, 3], 5).state).not.toBe(5);
  });
});

describe('daily', () => {
  it('numbers the launch day 1 and counts calendar days after it', () => {
    expect(dayNumber('2026-12-11', '2026-12-11')).toBe(1);
    expect(dayNumber('2026-12-12', '2026-12-11')).toBe(2);
    expect(dayNumber('2027-01-01', '2026-12-11')).toBe(22);
  });

  it('takes the date in UTC', () => {
    expect(utcDate(new Date('2026-12-11T23:30:00-08:00'))).toBe('2026-12-12');
    expect(utcDate(new Date('2026-12-12T00:30:00+01:00'))).toBe('2026-12-11');
  });

  it('seeds by date and cloud', () => {
    expect(dailySeed('2026-12-11', 'aws')).toBe(dailySeed('2026-12-11', 'aws'));
    expect(dailySeed('2026-12-11', 'aws')).not.toBe(dailySeed('2026-12-11', 'azure'));
    expect(dailySeed('2026-12-11', 'aws')).not.toBe(dailySeed('2026-12-12', 'aws'));
  });
});
