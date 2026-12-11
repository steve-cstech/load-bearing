/**
 * Seeded randomness and the daily round's date maths. Everything here is pure: the RNG state is a plain
 * 32-bit number that callers carry, so the same seed always replays the same round.
 */

/** The first daily round. Day numbers count from 1 on this date. */
export const LAUNCH_DATE = '2026-12-11';

const DAY_MS = 86_400_000;

/** One draw of mulberry32: a value in [0, 1) and the state for the next draw. */
export function nextRandom(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, state: next };
}

/** FNV-1a, 32-bit, over the string's UTF-16 code units. */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A Fisher–Yates shuffle of a copy of `items`; returns the shuffled copy and the advanced RNG state. */
export function shuffle<T>(items: readonly T[], state: number): { items: T[]; state: number } {
  const out = [...items];
  let s = state;
  for (let i = out.length - 1; i > 0; i--) {
    const r = nextRandom(s);
    s = r.state;
    const j = Math.floor(r.value * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return { items: out, state: s };
}

/** The UTC calendar date of `now`, as YYYY-MM-DD. */
export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** The daily round's number: 1 on the launch date, counting calendar days after it. */
export function dayNumber(date: string, launch: string = LAUNCH_DATE): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${launch}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The daily round's seed: the same for everyone on one UTC date and one cloud mode. */
export function dailySeed(date: string, mode: string): number {
  return hashString(`${date}|${mode}`);
}
