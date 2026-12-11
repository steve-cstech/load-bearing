import { dailySeed, dayNumber } from '../engine/rng';
import type { Mode } from '../engine/types';

export type RoundSetup =
  | { kind: 'daily'; day: number; date: string; scenario: string; mode: Mode; seed: number; timed: true }
  | { kind: 'practice'; scenario: string; mode: Mode; seed: number; timed: boolean };

const MODES: readonly Mode[] = ['aws', 'azure', 'gcp', 'any'];

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

/** Today's round for a cloud: the scenario rotates by day number, the seed comes from the date and the cloud. */
export function dailyRound(date: string, mode: Mode, scenarioIds: readonly string[]): RoundSetup {
  const day = dayNumber(date);
  const scenario = scenarioIds[(((day - 1) % scenarioIds.length) + scenarioIds.length) % scenarioIds.length];
  return { kind: 'daily', day, date, scenario, mode, seed: dailySeed(date, mode), timed: true };
}

/**
 * A practice round from the address, e.g. ?scenario=url-shortener&seed=42&cloud=aws&untimed=1, for the demo
 * recording, smoke tests and bug reports. Null when the address names no known scenario.
 */
export function roundFromParams(
  params: URLSearchParams,
  scenarioIds: readonly string[],
  fallbackMode: Mode,
  randomSeed: number,
): RoundSetup | null {
  const scenario = params.get('scenario');
  if (scenario === null || !scenarioIds.includes(scenario)) return null;
  const cloud = params.get('cloud');
  const seedText = params.get('seed');
  const seed = seedText !== null && /^\d{1,10}$/.test(seedText) ? Number(seedText) >>> 0 : randomSeed;
  return {
    kind: 'practice',
    scenario,
    mode: isMode(cloud) ? cloud : fallbackMode,
    seed,
    timed: params.get('untimed') !== '1',
  };
}
