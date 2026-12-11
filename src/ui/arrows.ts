import { USERS, type ScenarioContent } from '../content/model';

/** An arrow between two ends: concept ids actually on the board, or `users`. */
export interface Arrow {
  from: string;
  to: string;
}

/** A box on the board, in pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The arrows to draw for the parts on the board. A need's accepted alternative stands in for its primary part, and
 * an edge shows only when both ends are there and none of its `unless` parts is. Sorted, so the same parts give the
 * same arrows in any order.
 */
export function visibleArrows(scenario: ScenarioContent, placed: readonly string[]): Arrow[] {
  const standIn = new Map<string, string>();
  for (const wave of scenario.waves) {
    for (const need of wave.needs) {
      standIn.set(need.concept, need.concept);
      for (const alt of need.alsoAccepted) standIn.set(alt.concept, need.concept);
    }
  }

  // Primary need id -> the concept actually placed for it.
  const onBoard = new Map<string, string>([[USERS, USERS]]);
  for (const id of [...placed].sort()) {
    const primary = standIn.get(id);
    if (primary !== undefined && !onBoard.has(primary)) onBoard.set(primary, id);
  }

  const arrows: Arrow[] = [];
  for (const edge of scenario.edges) {
    const from = onBoard.get(edge.from);
    const to = onBoard.get(edge.to);
    if (from === undefined || to === undefined) continue;
    if (edge.unless?.some((id) => onBoard.has(id))) continue;
    arrows.push({ from, to });
  }
  return arrows.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const half = (n: number): number => Math.round(n * 2) / 2;

/**
 * An SVG path from one box to another, with the end at the edge of `to`. Boxes apart sideways join by their facing
 * sides with a horizontal, vertical, horizontal elbow; boxes apart vertically, top to bottom (or the reverse) with
 * a vertical, horizontal, vertical elbow; overlapping boxes join by their nearest sides. Every coordinate is
 * rounded to 0.5 px.
 */
export function arrowPath(from: Rect, to: Rect): string {
  const apartAcross = to.x >= from.x + from.w || to.x + to.w <= from.x;
  const apartDown = to.y >= from.y + from.h || to.y + to.h <= from.y;
  const dx = to.x + to.w / 2 - (from.x + from.w / 2);
  const dy = to.y + to.h / 2 - (from.y + from.h / 2);
  // Apart sideways wins; failing that apart vertically; overlapping on both axes, the way the centres are further apart.
  const across = apartAcross || (!apartDown && Math.abs(dx) >= Math.abs(dy));

  const points: [number, number][] = [];
  if (across) {
    const x1 = dx >= 0 ? from.x + from.w : from.x;
    const x2 = dx >= 0 ? to.x : to.x + to.w;
    const y1 = from.y + from.h / 2;
    const y2 = to.y + to.h / 2;
    const mid = (x1 + x2) / 2;
    points.push([x1, y1], [mid, y1], [mid, y2], [x2, y2]);
  } else {
    const y1 = dy >= 0 ? from.y + from.h : from.y;
    const y2 = dy >= 0 ? to.y : to.y + to.h;
    const x1 = from.x + from.w / 2;
    const x2 = to.x + to.w / 2;
    const mid = (y1 + y2) / 2;
    points.push([x1, y1], [x1, mid], [x2, mid], [x2, y2]);
  }
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${half(x)} ${half(y)}`).join(' ');
}
