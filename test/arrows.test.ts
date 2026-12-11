import { describe, expect, it } from 'vitest';
import { content } from '../src/content';
import { USERS } from '../src/content/model';
import { arrowPath, visibleArrows, type Rect } from '../src/ui/arrows';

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
