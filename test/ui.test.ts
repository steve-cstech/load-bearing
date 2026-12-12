import { describe, expect, it } from 'vitest';
import { content } from '../src/content';
import type { Decision } from '../src/engine/game';
import { dailySeed } from '../src/engine/rng';
import type { Tile } from '../src/engine/types';
import { dragEnd, isDrag, ownsKey, roundKey, zoneAt, zoneKey } from '../src/ui/input';
import { dailyRound, roundFromParams } from '../src/ui/round';
import { shareOrCopy } from '../src/ui/share';
import { nextStreak, recordResult, type Store } from '../src/ui/storage';
import { arrowLines, decisionLine, feedback, placedText, resultHeadline, rightAnswer, tileFace } from '../src/ui/text';

const shortener = content.scenarios.find((s) => s.id === 'url-shortener')!;
const ctx = (mode: 'aws' | 'azure' | 'gcp' | 'any' = 'aws') => ({ content, scenario: shortener, mode });
const t = (concept: string, from: Tile['from'] = 'aws'): Tile => ({ uid: 1, concept, from });
const d = (tile: Tile, outcome: Decision['outcome'], zone: Decision['zone'], correct: boolean, wave = 0): Decision => ({
  wave,
  tile,
  outcome,
  zone,
  correct,
});

describe('tileFace', () => {
  it('shows the cloud’s short name large and the concept small', () => {
    expect(tileFace(t('cache'), content)).toEqual({ big: 'ElastiCache', small: 'cache' });
  });

  it('shows another cloud’s name on a wrong-cloud tile', () => {
    expect(tileFace(t('key-value-db', 'azure'), content)).toEqual({ big: 'Cosmos DB', small: 'key-value DB' });
  });

  it('shows the concept only in Any cloud mode, or where the cloud has no service', () => {
    expect(tileFace(t('cache', null), content)).toEqual({ big: 'cache', small: null });
    expect(tileFace(t('id-generator'), content)).toEqual({ big: 'ID generator', small: null });
    expect(tileFace(t('blockchain'), content)).toEqual({ big: 'Blockchain', small: null });
  });
});

describe('feedback', () => {
  it('gives the need’s reason when a part is placed', () => {
    expect(feedback(d(t('id-generator'), 'needed', 'services', true), ctx())).toContain('two servers must never hand out the same one');
  });

  it('gives the alternative’s own reason when an accepted alternative is placed', () => {
    expect(feedback(d(t('relational-db'), 'needed', 'data', true), ctx())).toContain('one indexed table');
  });

  it('names the right zone for a needed part in the wrong one', () => {
    expect(feedback(d(t('key-value-db'), 'needed', 'edge', false), ctx())).toBe('Right piece, wrong zone: Key-value database belongs in Data.');
  });

  it('says a needed part still in the tray when time ran out was needed, and why', () => {
    expect(feedback(d(t('cache'), 'needed', null, false, 1), ctx())).toMatch(/^Cache was needed: [^.]+\.$/);
  });

  it('points a premature piece at the wave that needs it', () => {
    expect(feedback(d(t('cache'), 'premature', 'data', false), ctx())).toBe('Premature: not at this scale yet. Cache is needed in wave 2 (Viral).');
    expect(feedback(d(t('cache'), 'premature', null, true), ctx())).toBe('Good call: Cache isn’t needed until wave 2 (Viral).');
  });

  it('uses the wave’s own reason for a decoy, then any wave’s, then a joke’s', () => {
    expect(feedback(d(t('kubernetes'), 'decoy', 'services', false), ctx())).toContain('One small service');
    expect(feedback(d(t('kubernetes'), 'decoy', null, true, 1), ctx())).toBe(
      'Good call. More traffic means more copies of one service, which a managed container service already does.',
    );
    expect(feedback(d(t('blockchain'), 'decoy', 'data', false), ctx())).toContain('Your own database already trusts you');
  });

  it('explains a wrong-cloud tile by naming both clouds', () => {
    expect(feedback(d(t('key-value-db', 'azure'), 'wrong-cloud', 'data', false), ctx())).toBe('Cosmos DB is Azure’s. This is an AWS round.');
    expect(feedback(d(t('key-value-db', 'gcp'), 'wrong-cloud', null, true), ctx())).toBe('Good call: Firestore is Google Cloud’s. This is an AWS round.');
    expect(feedback(d(t('key-value-db', 'aws'), 'wrong-cloud', 'data', false), { ...ctx(), mode: 'gcp' })).toBe('DynamoDB is AWS’s. This is a Google Cloud round.');
  });

  it('says you already have one', () => {
    expect(feedback(d(t('cache'), 'already', 'data', false), ctx())).toBe('You already have one.');
  });
});

describe('placedText, rightAnswer and resultHeadline', () => {
  it('says where a placed part went and why it is needed', () => {
    expect(placedText(d(t('id-generator'), 'needed', 'services', true), ctx())).toMatch(
      /^ID generator placed in Services\. .*two servers must never hand out the same one/,
    );
  });

  it('gives the zone for a needed part and Leave it in the tray for anything else', () => {
    expect(rightAnswer(d(t('cache'), 'needed', null, false), content)).toBe('Data zone');
    expect(rightAnswer(d(t('kubernetes'), 'decoy', 'services', false), content)).toBe('Leave it in the tray');
  });

  it('decisionLine says where a part went, or that it was left, and whether that was right', () => {
    expect(decisionLine(d(t('key-value-db'), 'needed', 'data', true), content)).toBe('Placed in Data. Right.');
    expect(decisionLine(d(t('key-value-db'), 'needed', 'edge', false), content)).toBe('Placed in Edge. Right answer: Data zone.');
    expect(decisionLine(d(t('kubernetes'), 'decoy', null, true), content)).toBe('Left in the tray. Right.');
  });

  it('arrowLines names each end as its box does, from Users outwards: the cloud’s short name, or the concept where there is none', () => {
    const at = (concept: string, zone: Decision['zone'] & string, from: Tile['from'] = 'aws') => ({ tile: t(concept, from), zone, wave: 0 });
    expect(arrowLines(content, shortener, [at('load-balancer', 'edge'), at('app-service', 'services')])).toEqual(['Users → ELB', 'ELB → ECS']);
    expect(arrowLines(content, shortener, [at('load-balancer', 'edge', null)])).toEqual(['Users → load balancer']);
    expect(arrowLines(content, shortener, [])).toEqual([]);
  });

  it('words each ending', () => {
    expect(resultHeadline('offer', 3)).toBe('Offer made');
    expect(resultHeadline('timeout', 1)).toBe('Out of time in wave 2');
  });
});

describe('rounds', () => {
  const ids = ['url-shortener', 'group-chat', 'photo-feed'];

  it('rotates the daily scenario by day and seeds it by date and cloud', () => {
    expect(dailyRound('2026-12-11', 'aws', ids)).toEqual({
      kind: 'daily',
      day: 1,
      date: '2026-12-11',
      scenario: 'url-shortener',
      mode: 'aws',
      seed: dailySeed('2026-12-11', 'aws'),
      timed: true,
    });
    expect(dailyRound('2026-12-12', 'gcp', ids).scenario).toBe('group-chat');
    expect(dailyRound('2026-12-14', 'gcp', ids).scenario).toBe('url-shortener');
  });

  it('opens a practice round with a fixed seed from the address', () => {
    expect(roundFromParams(new URLSearchParams('scenario=photo-feed&seed=42&cloud=azure&untimed=1'), ids, 'aws', 7)).toEqual({
      kind: 'practice',
      scenario: 'photo-feed',
      mode: 'azure',
      seed: 42,
      timed: false,
    });
  });

  it('falls back to the saved cloud and a random seed, and ignores an unknown scenario', () => {
    expect(roundFromParams(new URLSearchParams('scenario=group-chat&seed=x&cloud=nope'), ids, 'gcp', 7)).toMatchObject({
      mode: 'gcp',
      seed: 7,
      timed: true,
    });
    expect(roundFromParams(new URLSearchParams('scenario=nope'), ids, 'aws', 7)).toBeNull();
    expect(roundFromParams(new URLSearchParams(''), ids, 'aws', 7)).toBeNull();
  });
});

describe('storage', () => {
  function memory(): Store & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }

  it('counts a streak of consecutive daily rounds', () => {
    expect(nextStreak(null, '2026-12-11')).toEqual({ last: '2026-12-11', count: 1 });
    expect(nextStreak({ last: '2026-12-11', count: 1 }, '2026-12-12')).toEqual({ last: '2026-12-12', count: 2 });
    expect(nextStreak({ last: '2026-12-12', count: 2 }, '2026-12-12')).toEqual({ last: '2026-12-12', count: 2 });
    expect(nextStreak({ last: '2026-12-12', count: 2 }, '2026-12-14')).toEqual({ last: '2026-12-14', count: 1 });
  });

  it('keeps the best score per scenario and cloud, and the streak for daily rounds only', () => {
    const store = memory();
    const daily = { kind: 'daily' as const, day: 1, date: '2026-12-11', scenario: 'url-shortener', mode: 'aws' as const, seed: 1, timed: true as const };
    expect(recordResult(store, daily, 900)).toEqual({ best: 900, newBest: true, streak: 1 });
    expect(recordResult(store, daily, 400)).toEqual({ best: 900, newBest: false, streak: 1 });
    const practice = { kind: 'practice' as const, scenario: 'url-shortener', mode: 'azure' as const, seed: 1, timed: true };
    expect(recordResult(store, practice, 100)).toEqual({ best: 100, newBest: true, streak: null });
  });

  it('keeps best scores under lb2.best, apart from the falling game’s', () => {
    const store = memory();
    store.data.set('lb.best.url-shortener.aws', '5000');
    const practice = { kind: 'practice' as const, scenario: 'url-shortener', mode: 'aws' as const, seed: 1, timed: true };
    expect(recordResult(store, practice, 300)).toEqual({ best: 300, newBest: true, streak: null });
    expect(store.data.get('lb2.best.url-shortener.aws')).toBe('300');
  });

  it('keeps untimed bests apart from timed ones', () => {
    const store = memory();
    const timed = { kind: 'practice' as const, scenario: 'url-shortener', mode: 'aws' as const, seed: 1, timed: true };
    expect(recordResult(store, { ...timed, timed: false }, 900)).toEqual({ best: 900, newBest: true, streak: null });
    expect(recordResult(store, timed, 300)).toEqual({ best: 300, newBest: true, streak: null });
    expect(store.data.get('lb2.best.url-shortener.aws')).toBe('300');
    expect(store.data.get('lb2.best.url-shortener.aws.untimed')).toBe('900');
  });

  it('keeps playing when storage is blocked', () => {
    const broken: Store = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const practice = { kind: 'practice' as const, scenario: 'url-shortener', mode: 'aws' as const, seed: 1, timed: true };
    expect(recordResult(broken, practice, 100)).toEqual({ best: 100, newBest: true, streak: null });
  });
});

describe('input', () => {
  const card = { gameControl: false, keyboardFocus: false };
  const clicked = { gameControl: true, keyboardFocus: false };
  const tabbed = { gameControl: true, keyboardFocus: true };

  it('leaves Space and Enter to a focused button, link or summary outside the game controls, and every key to a form field', () => {
    expect(ownsKey('BUTTON', ' ', card)).toBe(true);
    expect(ownsKey('BUTTON', 'Enter', card)).toBe(true);
    expect(ownsKey('A', 'Enter', card)).toBe(true);
    expect(ownsKey('SUMMARY', ' ', card)).toBe(true);
    expect(ownsKey('SELECT', 'ArrowDown', card)).toBe(true);
    expect(ownsKey('INPUT', 'a', card)).toBe(true);
    expect(ownsKey('TEXTAREA', ' ', card)).toBe(true);
  });

  it('leaves Space and Enter to a game control reached with the keyboard', () => {
    expect(ownsKey('BUTTON', ' ', tabbed)).toBe(true);
    expect(ownsKey('BUTTON', 'Enter', tabbed)).toBe(true);
  });

  it('passes Space and Enter on a clicked game control to the round’s key handler', () => {
    expect(ownsKey('BUTTON', ' ', clicked)).toBe(false);
    expect(ownsKey('BUTTON', 'Enter', clicked)).toBe(false);
  });

  it('keeps the other game keys on any focused button, and every key elsewhere', () => {
    expect(ownsKey('BUTTON', 'ArrowLeft', tabbed)).toBe(false);
    expect(ownsKey('BUTTON', 'p', card)).toBe(false);
    expect(ownsKey('BODY', ' ', card)).toBe(false);
    expect(ownsKey('DIV', 'Enter', card)).toBe(false);
  });
});

describe('shareOrCopy', () => {
  it('uses the share sheet on a touch device, and the clipboard elsewhere', async () => {
    const shared: string[] = [];
    const copied: string[] = [];
    const nav = {
      share: async (d: { text: string }) => void shared.push(d.text),
      clipboard: { writeText: async (s: string) => void copied.push(s) },
    };
    expect(await shareOrCopy('hi', nav, true)).toBe('shared');
    expect(await shareOrCopy('hi', nav, false)).toBe('copied');
    expect([shared, copied]).toEqual([['hi'], ['hi']]);
  });

  it('copies when sharing fails, and reports failure when nothing works', async () => {
    const copied: string[] = [];
    const flaky = {
      share: async () => Promise.reject(new Error('no')),
      clipboard: { writeText: async (s: string) => void copied.push(s) },
    };
    expect(await shareOrCopy('hi', flaky, true)).toBe('copied');
    expect(await shareOrCopy('hi', {}, false)).toBe('failed');
  });

  it('leaves the clipboard alone when the player cancels the share sheet', async () => {
    const copied: string[] = [];
    const cancelled = {
      share: async () => Promise.reject(new DOMException('cancelled', 'AbortError')),
      clipboard: { writeText: async (s: string) => void copied.push(s) },
    };
    expect(await shareOrCopy('hi', cancelled, true)).toBe('cancelled');
    expect(copied).toEqual([]);
  });
});

describe('drag, tap and key helpers', () => {
  const zones = [
    { zone: 'edge' as const, rect: { left: 0, top: 0, right: 100, bottom: 50 } },
    { zone: 'services' as const, rect: { left: 100, top: 0, right: 200, bottom: 50 } },
  ];

  it('isDrag: 7 px is a tap, 8 px is a drag', () => {
    expect(isDrag(7, 0)).toBe(false);
    expect(isDrag(8, 0)).toBe(true);
    expect(isDrag(6, 6)).toBe(true);
  });

  it('zoneAt finds the zone under the pointer, including its edge, else null', () => {
    expect(zoneAt(50, 25, zones)).toBe('edge');
    expect(zoneAt(0, 0, zones)).toBe('edge');
    expect(zoneAt(200, 50, zones)).toBe('services');
    expect(zoneAt(201, 25, zones)).toBeNull();
    expect(zoneAt(50, 51, zones)).toBeNull();
  });

  it('dragEnd places on a zone and returns cancel off every zone', () => {
    expect(dragEnd('data')).toEqual({ type: 'place', zone: 'data' });
    expect(dragEnd(null)).toEqual({ type: 'cancel' });
  });

  it('zoneKey moves between zones (clamped), places with Enter or Space, cancels with Escape', () => {
    expect(zoneKey('ArrowRight', 1)).toEqual({ move: 2 });
    expect(zoneKey('ArrowDown', 0)).toEqual({ move: 1 });
    expect(zoneKey('ArrowLeft', 2)).toEqual({ move: 1 });
    expect(zoneKey('ArrowUp', 2)).toEqual({ move: 1 });
    expect(zoneKey('ArrowRight', 3)).toEqual({ move: 3 });
    expect(zoneKey('ArrowDown', 3)).toEqual({ move: 3 });
    expect(zoneKey('ArrowLeft', 0)).toEqual({ move: 0 });
    expect(zoneKey('Enter', 1)).toBe('place');
    expect(zoneKey(' ', 1)).toBe('place');
    expect(zoneKey('Escape', 1)).toBe('cancel');
    expect(zoneKey('x', 1)).toBeNull();
  });

  it('roundKey: Esc cancels a pick-up before it pauses', () => {
    expect(roundKey('Escape', true)).toBeNull();
    expect(roundKey('Escape', false)).toBe('pause');
    expect(roundKey('p', true)).toBe('pause');
    expect(roundKey('P', false)).toBe('pause');
    expect(roundKey('x', false)).toBeNull();
  });
});
