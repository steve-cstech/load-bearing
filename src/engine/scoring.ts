import type { WaveRecord } from './game';
import type { Mode } from './types';

/** clean: no mistakes · some: 1–2 · heavy: 3+ · boom: out of time · none: not reached. */
export type Grade = 'clean' | 'some' | 'heavy' | 'boom' | 'none';

export const GRADE_MARK: Record<Grade, string> = { clean: '🟩', some: '🟨', heavy: '🟥', boom: '💥', none: '⬜' };

export const MODE_LABEL: Record<Mode, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', any: 'Any cloud' };

const SHARE_URL = 'steve-cstech.github.io/load-bearing';

export function waveGrades(waves: readonly WaveRecord[], totalWaves: number): Grade[] {
  const played = waves.map((w): Grade => {
    if (w.result !== 'cleared') return 'boom';
    if (w.mistakes === 0) return 'clean';
    return w.mistakes <= 2 ? 'some' : 'heavy';
  });
  return [...played, ...Array<Grade>(Math.max(0, totalWaves - played.length)).fill('none')];
}

/** Digits grouped in threes with commas, the same in every locale. */
export function formatPoints(points: number): string {
  return String(Math.trunc(points)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface ShareInput {
  round: { kind: 'daily'; day: number } | { kind: 'practice' };
  mode: Mode;
  /** The scenario's display title. */
  scenario: string;
  waves: readonly WaveRecord[];
  totalWaves: number;
  score: number;
}

export function shareText(input: ShareInput): string {
  const round = input.round.kind === 'daily' ? `Daily #${input.round.day}` : 'Practice';
  const marks = waveGrades(input.waves, input.totalWaves)
    .map((g) => GRADE_MARK[g])
    .join('');
  return [
    `Load Bearing · ${round} · ${MODE_LABEL[input.mode]}`,
    `${input.scenario} ${marks}  ${formatPoints(input.score)} pts`,
    SHARE_URL,
  ].join('\n');
}
