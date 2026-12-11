import { describe, expect, it } from 'vitest';
import { formatPoints, shareText, waveGrades } from '../src/engine/scoring';

describe('waveGrades', () => {
  it('grades by the debt each wave created, with unreached waves last', () => {
    const grades = waveGrades(
      [
        { debt: 0, result: 'cleared' },
        { debt: 2, result: 'cleared' },
        { debt: 3, result: 'cleared' },
        { debt: 1, result: 'outage' },
      ],
      5,
    );
    expect(grades).toEqual(['clean', 'some', 'heavy', 'boom', 'none']);
  });

  it('grades a missed deadline like an outage', () => {
    expect(waveGrades([{ debt: 0, result: 'deadline' }], 2)).toEqual(['boom', 'none']);
  });

  it('counts one debt block as some debt, not clean', () => {
    expect(waveGrades([{ debt: 1, result: 'cleared' }], 1)).toEqual(['some']);
  });
});

describe('shareText', () => {
  it('matches the daily format in the plan', () => {
    const text = shareText({
      round: { kind: 'daily', day: 12 },
      mode: 'aws',
      scenario: 'URL shortener',
      waves: [
        { debt: 0, result: 'cleared' },
        { debt: 1, result: 'cleared' },
        { debt: 0, result: 'cleared' },
        { debt: 0, result: 'outage' },
      ],
      totalWaves: 4,
      score: 2450,
    });
    expect(text).toBe('Load Bearing · Daily #12 · AWS\nURL shortener 🟩🟨🟩💥  2,450 pts\nsteve-cstech.github.io/load-bearing');
  });

  it('labels a practice round and each cloud mode', () => {
    const base = { scenario: 'Group chat', waves: [{ debt: 4, result: 'cleared' as const }], totalWaves: 2, score: 300 };
    expect(shareText({ ...base, round: { kind: 'practice' }, mode: 'any' }).split('\n')[0]).toBe('Load Bearing · Practice · Any cloud');
    expect(shareText({ ...base, round: { kind: 'practice' }, mode: 'gcp' }).split('\n')[0]).toBe('Load Bearing · Practice · Google Cloud');
    expect(shareText({ ...base, round: { kind: 'practice' }, mode: 'azure' }).split('\n')[1]).toBe('Group chat 🟥⬜  300 pts');
  });
});

describe('formatPoints', () => {
  it('groups thousands with commas whatever the browser locale', () => {
    expect(formatPoints(0)).toBe('0');
    expect(formatPoints(999)).toBe('999');
    expect(formatPoints(1000)).toBe('1,000');
    expect(formatPoints(1234567)).toBe('1,234,567');
  });
});
