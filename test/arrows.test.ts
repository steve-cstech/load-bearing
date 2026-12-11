import { describe, expect, it } from 'vitest';
import { content } from '../src/content';
import { USERS } from '../src/content/model';
import { LANES, type Lane } from '../src/engine/types';
import { arrowKey, arrowPath, routeArrows, visibleArrows, type Arrow, type Rect } from '../src/ui/arrows';

const scenario = (id: string) => {
  const found = content.scenarios.find((s) => s.id === id);
  if (!found) throw new Error(`no scenario ${id}`);
  return found;
};
const shortener = scenario('url-shortener');

describe('visibleArrows', () => {
  it('draws an edge once both ends are placed', () => {
    expect(visibleArrows(shortener, ['load-balancer', 'app-service'])).toContainEqual({
      from: 'load-balancer',
      to: 'app-service',
    });
  });

  it('draws nothing to a part not yet placed', () => {
    expect(visibleArrows(shortener, [])).toEqual([]);
    expect(visibleArrows(shortener, ['app-service'])).toEqual([]);
  });

  it('hides a shortcut once the part in the middle is placed', () => {
    expect(visibleArrows(shortener, ['load-balancer'])).toEqual([{ from: USERS, to: 'load-balancer' }]);
    const withCdn = visibleArrows(shortener, ['load-balancer', 'cdn']);
    expect(withCdn).toContainEqual({ from: USERS, to: 'cdn' });
    expect(withCdn).toContainEqual({ from: 'cdn', to: 'load-balancer' });
    expect(withCdn).not.toContainEqual({ from: USERS, to: 'load-balancer' });
  });

  it('lets an accepted alternative stand in for its need', () => {
    expect(visibleArrows(shortener, ['app-service', 'relational-db'])).toEqual([
      { from: 'app-service', to: 'relational-db' },
    ]);
  });

  it('gives the same arrows for the same parts in any order', () => {
    const parts = ['app-service', 'cdn', 'load-balancer', 'relational-db', 'cache', 'rate-limiter'];
    const forwards = visibleArrows(shortener, parts);
    expect(forwards.length).toBeGreaterThan(0);
    expect(visibleArrows(shortener, [...parts].reverse())).toEqual(forwards);
    expect(visibleArrows(shortener, [parts[3]!, parts[0]!, parts[5]!, parts[1]!, parts[4]!, parts[2]!])).toEqual(
      forwards,
    );
  });
});

describe('arrowPath', () => {
  const box = (x: number, y: number): Rect => ({ x, y, w: 100, h: 40 });
  const shape = /^M[\d.]+ [\d.]+( L[\d.]+ [\d.]+)+$/;

  it('joins whatever rects it is given', () => {
    const from = box(10, 10);
    const rights = arrowPath(from, box(200, 90));
    expect(rights).toMatch(shape);
    expect(rights.startsWith(`M${from.x + from.w} ${from.y + from.h / 2}`)).toBe(true);
    expect(rights.endsWith(`L200 110`)).toBe(true);

    const downs = arrowPath(from, box(30, 150));
    expect(downs).toMatch(shape);
    expect(downs.startsWith(`M${from.x + from.w / 2} ${from.y + from.h}`)).toBe(true);
    expect(downs.endsWith(`L80 150`)).toBe(true);

    const lefts = arrowPath(box(300, 10), box(20, 10));
    expect(lefts).toMatch(shape);
    expect(lefts.startsWith('M300 30')).toBe(true);
    expect(lefts.endsWith('L120 30')).toBe(true);

    const ups = arrowPath(box(30, 150), box(30, 10));
    expect(ups).toMatch(shape);
    expect(ups.startsWith('M80 150')).toBe(true);
    expect(ups.endsWith('L80 50')).toBe(true);

    expect(arrowPath(from, box(60, 30))).toMatch(shape);
  });

  it('turns at the midpoint with one elbow, and rounds to half a pixel', () => {
    expect(arrowPath({ x: 0, y: 0, w: 100, h: 40 }, { x: 200, y: 100, w: 100, h: 40 })).toBe(
      'M100 20 L150 20 L150 120 L200 120',
    );
    expect(arrowPath({ x: 0.2, y: 0.3, w: 100.1, h: 40 }, { x: 200.4, y: 100.8, w: 100, h: 40 })).toBe(
      'M100.5 20.5 L150.5 20.5 L150.5 121 L200.5 121',
    );
  });
});

/** Every need's primary concept, so the scenario's final design. */
const finalDesign = (id: string) => scenario(id).waves.flatMap((w) => w.needs.map((n) => n.concept));
const laneOf = (id: string): Lane => content.concepts.get(id)!.lane;

interface Layout {
  boxes: Map<string, Rect>;
  labels: Rect[];
  bounds: Rect;
}

/** Five columns as the board draws them at 1280 px: Users, then Edge, Services, Data and Async, parts stacked. */
function columns(placed: readonly string[]): Layout {
  const boxes = new Map<string, Rect>([[USERS, { x: 8, y: 48, w: 76.5, h: 40 }]]);
  const labels: Rect[] = [];
  let bottom = 0;
  LANES.forEach((lane, i) => {
    const x = 8 + 76.5 + 14 + i * (139 + 14) + 7.5;
    labels.push({ x, y: 15.5, w: 124, h: 32 });
    placed
      .filter((id) => laneOf(id) === lane)
      .forEach((id, row) => {
        const y = 55.5 + row * (44 + 14);
        boxes.set(id, { x, y, w: 124, h: 44 });
        bottom = Math.max(bottom, y + 44);
      });
  });
  return { boxes, labels, bounds: { x: 0, y: 0, w: 705, h: Math.max(300, bottom + 16) } };
}

/** Five rows as the board draws them on a 390 px phone: Users, then each zone with its label left of its parts. */
function rows(placed: readonly string[]): Layout {
  const boxes = new Map<string, Rect>([[USERS, { x: 8, y: 8, w: 76, h: 38 }]]);
  const labels: Rect[] = [];
  let y = 8 + 38 + 10;
  for (const lane of LANES) {
    labels.push({ x: 15.5, y: y + 7.5, w: 104, h: 32 });
    let x = 127.5;
    let top = y + 7.5;
    let used = 0;
    for (const id of placed.filter((p) => laneOf(p) === lane)) {
      const w = 80 + (id.length % 5) * 6;
      if (x + w > 127.5 + 228) {
        x = 127.5;
        top += 44 + 14;
      }
      boxes.set(id, { x, y: top, w, h: 44 });
      used = top + 44 - (y + 7.5);
      x += w + 14;
    }
    y += Math.max(48, used + 15) + 10;
  }
  return { boxes, labels, bounds: { x: 0, y: 0, w: 371, h: y - 10 + 8 } };
}

type Point = [number, number];

function points(d: string): Point[] {
  expect(d).toMatch(/^M-?[\d.]+ -?[\d.]+( L-?[\d.]+ -?[\d.]+)+$/);
  return d
    .slice(1)
    .split(' L')
    .map((pair) => pair.split(' ').map(Number) as Point);
}

/** True if the segment from a to b passes through the inside of r (touching its edge doesn't count). */
function crossesInside(a: Point, b: Point, r: Rect): boolean {
  const e = 0.01;
  const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return x2 > r.x + e && x1 < r.x + r.w - e && y2 > r.y + e && y1 < r.y + r.h - e;
}

/** True if p lies on the edge of r, to within half a pixel. */
function onEdge([x, y]: Point, r: Rect): boolean {
  const within = (v: number, lo: number, hi: number) => v >= lo - 0.5 && v <= hi + 0.5;
  const near = (v: number, at: number) => Math.abs(v - at) <= 0.5;
  return (
    ((near(x, r.x) || near(x, r.x + r.w)) && within(y, r.y, r.y + r.h)) ||
    ((near(y, r.y) || near(y, r.y + r.h)) && within(x, r.x, r.x + r.w))
  );
}

/** The length two axis-aligned segments share when they lie on the same line. */
function overlap(a: [Point, Point], b: [Point, Point]): number {
  const horizontal = (s: [Point, Point]) => s[0][1] === s[1][1];
  const vertical = (s: [Point, Point]) => s[0][0] === s[1][0];
  const shared = (lo1: number, hi1: number, lo2: number, hi2: number) => Math.min(hi1, hi2) - Math.max(lo1, lo2);
  const span = (s: [Point, Point], i: 0 | 1): [number, number] => [Math.min(s[0][i], s[1][i]), Math.max(s[0][i], s[1][i])];
  if (horizontal(a) && horizontal(b) && a[0][1] === b[0][1]) return shared(...span(a, 0), ...span(b, 0));
  if (vertical(a) && vertical(b) && a[0][0] === b[0][0]) return shared(...span(a, 1), ...span(b, 1));
  return 0;
}

const segments = (p: Point[]): [Point, Point][] => p.slice(1).map((b, i) => [p[i]!, b]);

describe('routeArrows', () => {
  const layouts = [
    ['five columns', columns],
    ['five rows', rows],
  ] as const;
  const cases = ['photo-feed', 'url-shortener', 'group-chat'].flatMap((id) =>
    layouts.map(([name, layout]) => ({ id, name, layout })),
  );

  it.each(cases)('$id in $name: every arrow keeps out of every box and runs side to side', ({ id, layout }) => {
    const placed = finalDesign(id);
    const { boxes, labels, bounds } = layout(placed);
    const arrows = visibleArrows(scenario(id), placed);
    expect(arrows.length).toBeGreaterThan(5);
    const paths = routeArrows(boxes, arrows, bounds, labels);
    expect([...paths.keys()].sort()).toEqual(arrows.map(arrowKey).sort());

    for (const a of arrows) {
      const p = points(paths.get(arrowKey(a))!);
      const from = boxes.get(a.from)!;
      const to = boxes.get(a.to)!;
      for (const [s, e] of segments(p)) {
        // Straight runs only, across or down.
        expect(s[0] === e[0] || s[1] === e[1], `${arrowKey(a)} ${s} → ${e}`).toBe(true);
        for (const [other, r] of boxes) {
          expect(crossesInside(s, e, r), `${arrowKey(a)}: ${s} → ${e} passes through ${other}`).toBe(false);
        }
      }
      expect(onEdge(p[0]!, from), `${arrowKey(a)} starts on ${a.from}`).toBe(true);
      expect(onEdge(p.at(-1)!, to), `${arrowKey(a)} ends on ${a.to}`).toBe(true);
      // The head points into the box: the last run comes from outside it, straight at the edge.
      const [before, end] = [p.at(-2)!, p.at(-1)!];
      const outside = before[0] <= to.x || before[0] >= to.x + to.w || before[1] <= to.y || before[1] >= to.y + to.h;
      expect(outside, `${arrowKey(a)} arrives from outside`).toBe(true);
      expect(Math.hypot(end[0] - before[0], end[1] - before[1]), `${arrowKey(a)} last run`).toBeGreaterThanOrEqual(5);
    }
  });

  it.each(cases)('$id in $name: arrows from different boxes never run along the same line', ({ id, layout }) => {
    const placed = finalDesign(id);
    const { boxes, labels, bounds } = layout(placed);
    const arrows = visibleArrows(scenario(id), placed);
    const paths = routeArrows(boxes, arrows, bounds, labels);
    for (const a of arrows) {
      for (const b of arrows) {
        if (a === b || a.from === b.from) continue;
        for (const sa of segments(points(paths.get(arrowKey(a))!))) {
          for (const sb of segments(points(paths.get(arrowKey(b))!))) {
            expect(overlap(sa, sb), `${arrowKey(a)} and ${arrowKey(b)} overlap`).toBeLessThanOrEqual(0);
          }
        }
      }
    }
  });

  it.each(cases)('$id in $name: the same boxes and arrows give the same paths', ({ id, layout }) => {
    const placed = finalDesign(id);
    const { boxes, labels, bounds } = layout(placed);
    const arrows = visibleArrows(scenario(id), placed);
    const first = routeArrows(boxes, arrows, bounds, labels);
    const again = routeArrows(new Map([...boxes].reverse()), [...arrows].reverse(), bounds, labels);
    expect([...again].sort()).toEqual([...first].sort());
  });

  it('goes around a box in the way rather than through it', () => {
    const boxes = new Map<string, Rect>([
      ['a', { x: 10, y: 50, w: 60, h: 40 }],
      ['b', { x: 110, y: 50, w: 60, h: 40 }],
      ['c', { x: 210, y: 50, w: 60, h: 40 }],
    ]);
    const arrows: Arrow[] = [{ from: 'a', to: 'c' }];
    const p = points(routeArrows(boxes, arrows, { x: 0, y: 0, w: 280, h: 140 }).get('a→c')!);
    expect(p.length).toBeGreaterThan(2);
    for (const [s, e] of segments(p)) expect(crossesInside(s, e, boxes.get('b')!)).toBe(false);
    expect(onEdge(p[0]!, boxes.get('a')!)).toBe(true);
    expect(onEdge(p.at(-1)!, boxes.get('c')!)).toBe(true);
  });

  it('joins two facing boxes with one straight line', () => {
    const boxes = new Map<string, Rect>([
      ['a', { x: 10, y: 50, w: 60, h: 40 }],
      ['b', { x: 110, y: 50, w: 60, h: 40 }],
    ]);
    expect(routeArrows(boxes, [{ from: 'a', to: 'b' }], { x: 0, y: 0, w: 180, h: 140 }).get('a→b')).toBe('M70 70 L110 70');
  });
});
