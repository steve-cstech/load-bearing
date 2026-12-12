import type { Mode } from '../engine/types';
import { isMode, type RoundSetup } from './round';

/** The part of localStorage used here. Nothing leaves the browser: no cookies, analytics or accounts. */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Streak {
  last: string;
  count: number;
}

// Untimed rounds can't run out of time, so their bests are kept apart from timed ones.
const KEY = {
  cloud: 'lb.cloud',
  streak: 'lb.streak',
  best: (r: RoundSetup) => `lb2.best.${r.scenario}.${r.mode}${r.timed ? '' : '.untimed'}`,
};

/** Storage can be blocked (private browsing, settings); the game carries on without it. */
function read(store: Store, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function write(store: Store, key: string, value: string): void {
  try {
    store.setItem(key, value);
  } catch {
    // Not saved; nothing else depends on it.
  }
}

export function loadCloud(store: Store): Mode | null {
  const v = read(store, KEY.cloud);
  return isMode(v) ? v : null;
}

export function saveCloud(store: Store, mode: Mode): void {
  write(store, KEY.cloud, mode);
}

export function loadStreak(store: Store): Streak | null {
  try {
    const v = JSON.parse(read(store, KEY.streak) ?? 'null') as Streak | null;
    return v && typeof v.last === 'string' && typeof v.count === 'number' ? v : null;
  } catch {
    return null;
  }
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The streak after finishing a daily round on `today`: one more if the last was yesterday, else it starts again. */
export function nextStreak(prev: Streak | null, today: string): Streak {
  if (prev?.last === today) return prev;
  if (prev && addDays(prev.last, 1) === today) return { last: today, count: prev.count + 1 };
  return { last: today, count: 1 };
}

export function recordResult(
  store: Store,
  round: RoundSetup,
  score: number,
): { best: number; newBest: boolean; streak: number | null } {
  const key = KEY.best(round);
  const old = Number(read(store, key) ?? 'NaN');
  const newBest = !Number.isFinite(old) || score > old;
  const best = newBest ? score : old;
  if (newBest) write(store, key, String(score));
  if (round.kind !== 'daily') return { best, newBest, streak: null };
  const streak = nextStreak(loadStreak(store), round.date);
  write(store, KEY.streak, JSON.stringify(streak));
  return { best, newBest, streak: streak.count };
}
