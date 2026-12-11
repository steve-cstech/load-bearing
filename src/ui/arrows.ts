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

/** The key for an arrow in `routeArrows`' result: `from→to`. */
export const arrowKey = (a: Arrow): string => `${a.from}→${a.to}`;

type Point = [number, number];

/** Space kept clear around every box. A line runs no closer, and leaves or enters a box through this much straight. */
const MARGIN = 5;
/** Spacing between parallel lanes in a wide gutter, so two lines in it can run side by side. */
const LANE = 5;
/** A line closer than this to a box it doesn't join can look as if it touches it. */
const NEAR = MARGIN + 4;
/** A turn this close to another arrow's line or turn reads as a join between the two. */
const JOIN = 12;
/** What each thing costs a route, in pixels of length. */
const COST = {
  bend: 24,
  /** Per pixel run close beside a box the arrow doesn't join. */
  near: 1.5,
  /** A stretch an arrow from another box already runs along. */
  share: 400,
  /** Per pixel along a stretch an arrow from the same box already runs along. */
  bundle: 0.7,
  /** Turning within `JOIN` of another arrow's line, or passing within `JOIN` of where one turns: it reads as a join. */
  corner: 300,
  crossing: 6,
  /** A stretch through a zone's label. */
  label: 400,
  /** A port off the middle of a side. */
  offCentre: 3,
} as const;

const RIGHT = 0;
const DOWN = 1;
const LEFT = 2;
const UP = 3;
const STEP: readonly Point[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

interface Port {
  /** On the box's edge. */
  at: Point;
  /** The grid node just outside, `MARGIN` away. */
  node: number;
  /** The way out of the box. */
  out: number;
  extra: number;
}

/** A sorted list of coordinates with no two within `gap` of each other, keeping every `fixed` one. */
function lines(fixed: number[], lanes: number[], lo: number, hi: number): number[] {
  const kept = [...new Set(fixed.filter((v) => v >= lo && v <= hi))].sort((a, b) => a - b);
  for (const v of lanes) {
    if (v < lo || v > hi) continue;
    if (kept.some((k) => Math.abs(k - v) < 3)) continue;
    kept.push(v);
  }
  return kept.sort((a, b) => a - b);
}

/** Lanes in each gap between box edges: the middle, then either side `LANE` apart while there is room. */
function gutters(edges: number[]): number[] {
  const sorted = [...new Set(edges)].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]];
    const mid = (a + b) / 2;
    if (b - a < 2) continue;
    out.push(mid);
    for (let k = 1; k * LANE <= (b - a) / 2 - 3; k++) out.push(mid - k * LANE, mid + k * LANE);
  }
  return out;
}

/** True if the axis-aligned segment a–b passes through the inside of r. */
function cuts(a: Point, b: Point, r: Rect): boolean {
  const e = 0.01;
  return (
    Math.max(a[0], b[0]) > r.x + e &&
    Math.min(a[0], b[0]) < r.x + r.w - e &&
    Math.max(a[1], b[1]) > r.y + e &&
    Math.min(a[1], b[1]) < r.y + r.h - e
  );
}

/** The distance between the axis-aligned segment a–b and rect r. */
function gap(a: Point, b: Point, r: Rect): number {
  const dx = Math.max(r.x - Math.max(a[0], b[0]), Math.min(a[0], b[0]) - (r.x + r.w), 0);
  const dy = Math.max(r.y - Math.max(a[1], b[1]), Math.min(a[1], b[1]) - (r.y + r.h), 0);
  return Math.hypot(dx, dy);
}

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/** A binary heap of [priority, order, value], smallest first; ties go to the first pushed, so routes don't vary. */
class Queue {
  private readonly items: [number, number, number][] = [];
  private order = 0;
  get size(): number {
    return this.items.length;
  }
  push(priority: number, value: number): void {
    const items = this.items;
    items.push([priority, this.order++, value]);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }
  pop(): number {
    const items = this.items;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (l < items.length && this.less(items[l], items[m])) m = l;
        if (r < items.length && this.less(items[r], items[m])) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m], items[i]];
        i = m;
      }
    }
    return top[2];
  }
  private less(a: [number, number, number], b: [number, number, number]): boolean {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  }
}

/**
 * A route for each arrow, as an SVG path keyed by `arrowKey`, through the free space between the boxes. Each route
 * runs across and down on a grid of lines taken from the box edges and the gutters between them, keeps `MARGIN`
 * clear of every box, leaves its start box and enters its end box straight through the middle of a side (or near
 * it), and avoids `labels` where it can. Routes cost their length plus a charge for each bend and for running close
 * past a box they don't join. Arrows are routed shortest first; a later one pays heavily to run along a line an
 * earlier one uses unless both leave the same box, and to turn near where another runs, turns or meets a box, so
 * lines that meet read as a crossing, never a join. The same boxes and arrows always give the same paths. Every coordinate is rounded to
 * 0.5 px.
 */
export function routeArrows(
  boxes: ReadonlyMap<string, Rect>,
  arrows: readonly Arrow[],
  bounds: Rect,
  labels: readonly Rect[] = [],
): Map<string, string> {
  const ids = [...boxes.keys()].sort(compare);
  const rects = ids.map((id) => boxes.get(id)!);
  const walls = rects.map((r) => grow(r, MARGIN));
  const index = new Map(ids.map((id, i) => [id, i]));

  // Where each side's ports sit along it: the middle, and either side of it when the side is long enough.
  const along = (len: number): number[] => (len / 4 >= 4 ? [0, -Math.min(10, len / 4), Math.min(10, len / 4)] : [0]);
  const fixedX = [bounds.x + 3, bounds.x + bounds.w - 3];
  const fixedY = [bounds.y + 3, bounds.y + bounds.h - 3];
  for (const r of rects) {
    fixedX.push(r.x - MARGIN, r.x + r.w + MARGIN, ...along(r.w).map((d) => r.x + r.w / 2 + d));
    fixedY.push(r.y - MARGIN, r.y + r.h + MARGIN, ...along(r.h).map((d) => r.y + r.h / 2 + d));
  }
  const edgesX = [bounds.x + 3, bounds.x + bounds.w - 3, ...walls.flatMap((w) => [w.x, w.x + w.w])];
  const edgesY = [bounds.y + 3, bounds.y + bounds.h - 3, ...walls.flatMap((w) => [w.y, w.y + w.h])];
  const xs = lines(fixedX, gutters(edgesX), bounds.x + 3, bounds.x + bounds.w - 3);
  const ys = lines(fixedY, gutters(edgesY), bounds.y + 3, bounds.y + bounds.h - 3);
  const nx = xs.length;
  const count = nx * ys.length;
  const pointOf = (n: number): Point => [xs[n % nx], ys[Math.floor(n / nx)]];
  const free = Array.from({ length: count }, (_, n) => {
    const p = pointOf(n);
    return !walls.some((w) => cuts(p, p, w));
  });

  /** Each node's stretch to its neighbour in each direction: -1 if blocked, else an index into `stretches`. */
  interface Stretch {
    len: number;
    /** Boxes it runs close beside. */
    near: number[];
    label: boolean;
  }
  const stretches: Stretch[] = [];
  const link = new Int32Array(count * 4).fill(-1);
  for (let n = 0; n < count; n++) {
    if (!free[n]) continue;
    const ix = n % nx;
    for (const dir of [RIGHT, DOWN]) {
      const m = dir === RIGHT ? (ix + 1 < nx ? n + 1 : -1) : n + nx < count ? n + nx : -1;
      if (m < 0 || !free[m]) continue;
      const [a, b] = [pointOf(n), pointOf(m)];
      if (walls.some((w) => cuts(a, b, w))) continue;
      const s = stretches.length;
      stretches.push({
        len: Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]),
        near: rects.flatMap((r, i) => (gap(a, b, r) < NEAR ? [i] : [])),
        label: labels.some((l) => cuts(a, b, l)),
      });
      link[n * 4 + dir] = s;
      link[m * 4 + ((dir + 2) % 4)] = s;
    }
  }
  const neighbour = (n: number, dir: number): number => (dir === RIGHT ? n + 1 : dir === LEFT ? n - 1 : dir === DOWN ? n + nx : n - nx);
  const nodeAt = ([x, y]: Point): number => {
    const ix = xs.indexOf(x);
    const iy = ys.indexOf(y);
    return ix < 0 || iy < 0 ? -1 : iy * nx + ix;
  };

  /**
   * Where a side of length `len` from `lo` has ports: its middle, either side of it, and level with the middle of any
   * other box, so two boxes that overlap a little join with a straight line rather than a tiny step.
   */
  const spots = (lo: number, len: number, centres: number[]): { at: number; extra: number }[] => {
    const out = along(len).map((d) => ({ at: lo + len / 2 + d, extra: d === 0 ? 0 : COST.offCentre }));
    const inset = Math.min(8, len / 4);
    for (const c of centres) {
      if (c < lo + inset || c > lo + len - inset || out.some((o) => Math.abs(o.at - c) < 1)) continue;
      out.push({ at: c, extra: COST.offCentre });
    }
    return out;
  };
  const ports: Port[][] = rects.map((r, box) => {
    const out: Port[] = [];
    const side = (dir: number, at: Point, extra: number) => {
      const node = nodeAt([at[0] + STEP[dir][0] * MARGIN, at[1] + STEP[dir][1] * MARGIN]);
      if (node >= 0 && free[node]) out.push({ at, node, out: dir, extra });
    };
    const others = rects.filter((_, i) => i !== box);
    for (const { at, extra } of spots(r.y, r.h, others.map((o) => o.y + o.h / 2))) {
      side(RIGHT, [r.x + r.w, at], extra);
      side(LEFT, [r.x, at], extra);
    }
    for (const { at, extra } of spots(r.x, r.w, others.map((o) => o.x + o.w / 2))) {
      side(DOWN, [at, r.y + r.h], extra);
      side(UP, [at, r.y], extra);
    }
    return out;
  });

  /** Nodes within `JOIN` of each node: a turn this close to another line reads as joining it. */
  const close = (values: number[], i: number): number[] => {
    const out: number[] = [];
    for (let j = i - 1; j >= 0 && values[i] - values[j] <= JOIN; j--) out.push(j);
    for (let j = i + 1; j < values.length && values[j] - values[i] <= JOIN; j++) out.push(j);
    return [i, ...out];
  };
  const nearby = (n: number): number[] => {
    const [ix, iy] = [n % nx, Math.floor(n / nx)];
    return close(ys, iy).flatMap((y) => close(xs, ix).map((x) => y * nx + x));
  };

  // What earlier routes use: each stretch and node, by arrow number, and the nodes where each turns.
  const onStretch = new Map<number, number[]>();
  const atNode = new Map<number, number[]>();
  const turnsAt = new Map<number, number[]>();
  const usedPort = new Map<string, number[]>();
  const add = <K>(map: Map<K, number[]>, key: K, who: number) => {
    const list = map.get(key);
    if (!list) map.set(key, [who]);
    else if (!list.includes(who)) list.push(who);
  };

  const todo = arrows
    .filter((a) => index.has(a.from) && index.has(a.to) && a.from !== a.to)
    .map((a) => {
      const [f, t] = [boxes.get(a.from)!, boxes.get(a.to)!];
      return { a, reach: Math.abs(f.x + f.w / 2 - t.x - t.w / 2) + Math.abs(f.y + f.h / 2 - t.y - t.h / 2) };
    })
    .sort((p, q) => p.reach - q.reach || compare(arrowKey(p.a), arrowKey(q.a)));
  // Duplicates route once.
  const seen = new Set<string>();
  const routed: Arrow[] = [];
  const result = new Map<string, string>();

  for (const { a } of todo) {
    const key = arrowKey(a);
    if (seen.has(key)) continue;
    seen.add(key);
    const me = routed.length;
    routed.push(a);
    const [from, to] = [index.get(a.from)!, index.get(a.to)!];
    // Only arrows from the same box may share a line: a tree from one box reads one way, but a line that joins another
    // box's tree could be read as going to any of its branches.
    const kin = (who: number) => routed[who].from === a.from;
    const strangers = (list: number[] | undefined) => (list ?? []).some((who) => who !== me && !kin(who));
    const portKey = (p: Port) => `${p.at[0]},${p.at[1]}`;
    const strangersNear = (map: Map<number, number[]>, n: number) => nearby(n).some((m) => strangers(map.get(m)));

    const found = route();
    const points = found?.points ?? null;
    result.set(key, found === null ? arrowPath(rects[from], rects[to]) : format(found.points, found.start.out, found.end.out));

    /** A* over (node, heading), from any port of the start box to any port of the end box. */
    function route(): { points: Point[]; start: Port; end: Port } | null {
      const goals = new Map<number, Port[]>();
      for (const p of ports[to]) {
        const list = goals.get(p.node);
        if (list) list.push(p);
        else goals.set(p.node, [p]);
      }
      if (goals.size === 0) return null;
      const targets = [...goals.keys()].map(pointOf);
      const guess = (n: number) => {
        const [x, y] = pointOf(n);
        return Math.min(...targets.map(([tx, ty]) => Math.abs(tx - x) + Math.abs(ty - y)));
      };
      const best = new Float64Array(count * 4).fill(Infinity);
      const prev = new Int32Array(count * 4).fill(-1);
      const startPort = new Map<number, Port>();
      const queue = new Queue();
      // Goals are queued as count * 4 + their number in `ends`, so the first popped is the cheapest finish.
      const ends: { state: number; port: Port }[] = [];

      for (const p of ports[from]) {
        const state = p.node * 4 + p.out;
        const cost = MARGIN + p.extra + (strangers(usedPort.get(portKey(p))) ? COST.share : 0);
        if (cost >= best[state]) continue;
        best[state] = cost;
        startPort.set(state, p);
        queue.push(cost + guess(p.node), state);
      }
      const done = new Uint8Array(count * 4);
      while (queue.size > 0) {
        const s = queue.pop();
        if (s >= count * 4) {
          const end = ends[s - count * 4];
          const path: Point[] = [end.port.at];
          let start: Port | null = null;
          for (let at = end.state; at >= 0; at = prev[at]) {
            path.push(pointOf(at >> 2));
            if (prev[at] < 0) start = startPort.get(at)!;
          }
          path.push(start!.at);
          return { points: path.reverse(), start: start!, end: end.port };
        }
        if (done[s]) continue;
        done[s] = 1;
        const n = s >> 2;
        const heading = s & 3;
        const g = best[s];
        // Arrive straight: the last stretch runs the way the port faces in.
        for (const p of goals.get(n) ?? []) {
          if ((p.out + 2) % 4 !== heading) continue;
          const cost = g + MARGIN + p.extra + (strangers(usedPort.get(portKey(p))) ? COST.share : 0);
          ends.push({ state: s, port: p });
          queue.push(cost, count * 4 + ends.length - 1);
        }
        const turnHere = strangersNear(atNode, n);
        const othersTurnHere = strangersNear(turnsAt, n);
        for (let dir = 0; dir < 4; dir++) {
          if (dir === (heading + 2) % 4) continue;
          const st = link[n * 4 + dir];
          if (st < 0) continue;
          const m = neighbour(n, dir);
          const stretch = stretches[st];
          let cost = stretch.len;
          if (stretch.near.some((b) => b !== from && b !== to)) cost += stretch.len * COST.near;
          if (stretch.label) cost += COST.label;
          const users = onStretch.get(st);
          if (strangers(users)) cost += COST.share;
          else if (users?.some((who) => who !== me)) cost -= stretch.len * (1 - COST.bundle);
          if (dir !== heading) {
            cost += COST.bend;
            if (turnHere) cost += COST.corner;
          }
          if (othersTurnHere) cost += COST.corner;
          if (strangers(atNode.get(m))) cost += COST.crossing;
          const state = m * 4 + dir;
          if (g + cost >= best[state]) continue;
          best[state] = g + cost;
          prev[state] = s;
          queue.push(g + cost + guess(m), state);
        }
      }
      return null;
    }

    if (points !== null) {
      const nodes = points.slice(1, -1).map(nodeAt);
      add(usedPort, `${points[0][0]},${points[0][1]}`, me);
      add(usedPort, `${points.at(-1)![0]},${points.at(-1)![1]}`, me);
      nodes.forEach((n, i) => {
        add(atNode, n, me);
        if (i > 0) {
          const dir = directionOf(pointOf(nodes[i - 1]), pointOf(n));
          add(onStretch, link[nodes[i - 1] * 4 + dir], me);
        }
      });
      // A node is a turn if the path changes heading there. The nodes just outside its two boxes count as turns too, so
      // no other line crosses right behind an arrowhead or right where a line leaves its box.
      for (let i = 1; i < points.length - 1; i++) {
        const end = i === 1 || i === points.length - 2;
        if (end || directionOf(points[i - 1], points[i]) !== directionOf(points[i], points[i + 1])) add(turnsAt, nodeAt(points[i]), me);
      }
    }
  }
  return result;
}

/**
 * The path as SVG, rounded to 0.5 px. The ends round away from their boxes, so a line never pokes into the box it
 * leaves or enters.
 */
function format(points: Point[], startOut: number, endOut: number): string {
  const away = (v: number, dir: number) => (dir === RIGHT || dir === DOWN ? Math.ceil(v * 2) / 2 : Math.floor(v * 2) / 2);
  const end = (p: Point, dir: number): Point => (dir === RIGHT || dir === LEFT ? [away(p[0], dir), half(p[1])] : [half(p[0]), away(p[1], dir)]);
  const out = simplify(points).map(([x, y]): Point => [half(x), half(y)]);
  out[0] = end(points[0], startOut);
  out[out.length - 1] = end(points.at(-1)!, endOut);
  return out.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
}

function directionOf(a: Point, b: Point): number {
  if (b[0] > a[0]) return RIGHT;
  if (b[0] < a[0]) return LEFT;
  return b[1] > a[1] ? DOWN : UP;
}

/** The corners of a path: points in the middle of a straight run go. */
function simplify(points: Point[]): Point[] {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [out.at(-1)!, points[i], points[i + 1]];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
    out.push(b);
  }
  out.push(points.at(-1)!);
  return out;
}
