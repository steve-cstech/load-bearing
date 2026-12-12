import { describe, expect, it } from 'vitest';
import { content } from '../src/content';
import { assembleContent, toCatalogue, toEngineScenario, USERS, type RawContent } from '../src/content/model';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { classify, newGame, step, type Action, type GameState } from '../src/engine/game';
import { CLOUDS, LANES, type Cloud, type Mode } from '../src/engine/types';
import { visibleArrows } from '../src/ui/arrows';

const MODES: Mode[] = ['aws', 'azure', 'gcp', 'any'];

/** Greedy word wrap at `width` characters, as a tile would wrap a name. A word longer than `width` gets a line of its own. */
function wrapLines(textToWrap: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of textToWrap.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** A minimal valid content set to break one field at a time. */
function minimal(): RawContent {
  const mapping = { name: 'Amazon S3', short: 'S3', docs: 'https://docs.aws.amazon.com/s3/', checked: '2026-12-11' };
  return {
    concepts: {
      concepts: [
        {
          id: 'object-storage',
          name: 'Object storage',
          tile: 'object storage',
          lane: 'data',
          description: 'Stores files.',
          clouds: { aws: mapping, azure: { none: 'Not in this test.' }, gcp: { none: 'Not in this test.' } },
        },
      ],
      jokes: [{ id: 'blockchain', name: 'Blockchain', tile: 'Blockchain', lane: 'data', reason: 'No.' }],
    },
    scenarios: [
      {
        id: 'photos',
        title: 'Photos',
        brief: 'Store photos.',
        waves: [
          {
            label: 'Launch',
            interviewer: 'Store some photos.',
            needs: [{ concept: 'object-storage', reason: 'Photos are files.', alsoAccepted: [] }],
            decoys: [],
          },
        ],
        askNext: ['What next?'],
        edges: [{ from: 'users', to: 'object-storage' }],
      },
    ],
  };
}

/** The first scenario, typed just enough to edit its needs and edges. */
function scenarioOf(raw: RawContent) {
  return raw.scenarios[0] as {
    waves: { needs: { alsoAccepted: { concept: string; reason: string }[] }[] }[];
    edges: { from: string; to: string; unless?: string[] }[];
  };
}

describe('parseContent', () => {
  it('accepts a minimal valid set', () => {
    expect(() => parseContent(minimal())).not.toThrow();
  });

  it('names a scenario reference to a concept that does not exist', () => {
    const raw = minimal();
    (raw.scenarios[0] as { waves: { needs: { concept: string }[] }[] }).waves[0].needs[0].concept = 'nosuch';
    expect(() => parseContent(raw)).toThrow(/nosuch/);
  });

  it('rejects a docs link that is not https, and a checked date that is not a date', () => {
    const http = minimal();
    (http.concepts as { concepts: { clouds: { aws: { docs: string } } }[] }).concepts[0].clouds.aws.docs = 'http://example.com';
    expect(() => parseContent(http)).toThrow();
    const date = minimal();
    (date.concepts as { concepts: { clouds: { aws: { checked: string } } }[] }).concepts[0].clouds.aws.checked = '11/12/2026';
    expect(() => parseContent(date)).toThrow();
  });

  it('rejects a cloud with neither a mapping nor a note saying why there is none', () => {
    const raw = minimal();
    (raw.concepts as { concepts: { clouds: Record<string, unknown> }[] }).concepts[0].clouds.azure = { none: '' };
    expect(() => parseContent(raw)).toThrow();
  });

  it('rejects an edge to a concept that is not in the scenario', () => {
    const raw = minimal();
    scenarioOf(raw).edges.push({ from: 'users', to: 'nosuch' });
    expect(() => parseContent(raw)).toThrow(/edge users→nosuch/);
  });

  it('rejects an edge to an accepted alternative rather than the need itself', () => {
    const raw = minimal();
    const file = raw.concepts as { concepts: { id: string }[] };
    file.concepts.push({ ...file.concepts[0], id: 'file-store' });
    scenarioOf(raw).waves[0].needs[0].alsoAccepted.push({ concept: 'file-store', reason: 'Also files.' });
    scenarioOf(raw).edges.push({ from: 'users', to: 'file-store' });
    expect(() => parseContent(raw)).toThrow(/edge users→file-store/);
  });

  it('rejects an edge hidden by a concept that is not a need', () => {
    const raw = minimal();
    scenarioOf(raw).edges[0].unless = ['blockchain'];
    expect(() => parseContent(raw)).toThrow(/edge users→object-storage: unless "blockchain"/);
  });

  it('rejects an edge from a part to itself', () => {
    const raw = minimal();
    scenarioOf(raw).edges.push({ from: 'object-storage', to: 'object-storage' });
    expect(() => parseContent(raw)).toThrow(/edge object-storage→object-storage/);
  });

  it('turns content into the engine’s catalogue, with no name where a cloud has no service', () => {
    const catalogue = toCatalogue(parseContent(minimal()));
    expect(catalogue.concepts['object-storage']).toEqual({ lane: 'data', names: { aws: 'S3', azure: null, gcp: null } });
    expect(catalogue.concepts.blockchain).toEqual({ lane: 'data', names: { aws: null, azure: null, gcp: null } });
    expect(catalogue.jokes).toEqual(['blockchain']);
  });
});

describe('assembleContent', () => {
  it('builds exactly what parseContent validates from the shipped files, so the game can skip zod', () => {
    expect(content).toEqual(parseContent(rawContent));
  });

  it('fills in a missing alsoAccepted the way the schema does', () => {
    const raw = minimal();
    delete (raw.scenarios[0] as { waves: { needs: { alsoAccepted?: unknown }[] }[] }).waves[0].needs[0].alsoAccepted;
    expect(assembleContent(raw)).toEqual(parseContent(raw));
    expect(assembleContent(raw).scenarios[0].waves[0].needs[0].alsoAccepted).toEqual([]);
  });
});

describe('wrapLines', () => {
  it('wraps greedily at spaces to the given width', () => {
    expect(wrapLines('Notification Hubs', 12)).toEqual(['Notification', 'Hubs']);
    expect(wrapLines('Cloud LB', 12)).toEqual(['Cloud LB']);
    expect(wrapLines('Amazon Kinesis Data Streams', 12)).toEqual(['Amazon', 'Kinesis Data', 'Streams']);
  });
});

describe('the shipped content', () => {
  const concepts = [...content.concepts.values()];
  const mappings = concepts.flatMap((c) => CLOUDS.map((cloud) => ({ concept: c, cloud, m: c.clouds[cloud] })));

  it('has three scenarios of four waves', () => {
    expect(content.scenarios.map((s) => s.waves.length)).toEqual([4, 4, 4]);
  });

  it('fits every short name on a phone tile: at most two lines of 12 characters', () => {
    for (const { concept, cloud, m } of mappings) {
      if ('none' in m) continue;
      const lines = wrapLines(m.short, 12);
      expect(lines.length, `${concept.id} ${cloud}: ${m.short}`).toBeLessThanOrEqual(2);
      expect(Math.max(...lines.map((l) => l.length)), `${concept.id} ${cloud}: ${m.short}`).toBeLessThanOrEqual(12);
    }
  });

  it('fits every tile label on one line: 15 characters at most', () => {
    for (const c of [...concepts, ...content.jokes]) expect(c.tile.length, c.id).toBeLessThanOrEqual(15);
  });

  it('needs no concept twice in a scenario, except an accepted alternative that a later wave needs', () => {
    for (const s of content.scenarios) {
      const needs = s.waves.flatMap((w) => w.needs.map((n) => n.concept));
      expect(needs.length, s.id).toBe(new Set(needs).size);
      // An alternative may be needed later (placing it early meets that need too), but never earlier or twice.
      const alternatives = s.waves.flatMap((w, wi) => w.needs.flatMap((n) => n.alsoAccepted.map((a) => ({ id: a.concept, wi }))));
      expect(alternatives.length, s.id).toBe(new Set(alternatives.map((a) => a.id)).size);
      for (const a of alternatives) {
        const neededIn = s.waves.findIndex((w) => w.needs.some((n) => n.concept === a.id));
        expect(neededIn === -1 || neededIn > a.wi, `${s.id}: ${a.id}`).toBe(true);
      }
    }
  });

  it('never makes a needed piece, or an accepted alternative, a decoy in the same scenario', () => {
    for (const s of content.scenarios) {
      const needed = new Set(s.waves.flatMap((w) => w.needs.flatMap((n) => [n.concept, ...n.alsoAccepted.map((a) => a.concept)])));
      for (const w of s.waves) for (const d of w.decoys) expect(needed.has(d.concept), `${s.id}: ${d.concept}`).toBe(false);
    }
  });

  it('gives a repeated short name within a scenario a note on both mappings', () => {
    for (const s of content.scenarios) {
      const ids = new Set(s.waves.flatMap((w) => w.needs.flatMap((n) => [n.concept, ...n.alsoAccepted.map((a) => a.concept)])));
      for (const cloud of CLOUDS) {
        const byName = new Map<string, string[]>();
        for (const id of ids) {
          const m = content.concepts.get(id)!.clouds[cloud];
          if (!('none' in m)) byName.set(m.short, [...(byName.get(m.short) ?? []), id]);
        }
        for (const [name, shared] of byName) {
          if (shared.length < 2) continue;
          for (const id of shared) {
            const m = content.concepts.get(id)!.clouds[cloud];
            expect('note' in m && m.note, `${s.id} ${cloud}: ${name} is shared by ${shared.join(', ')}`).toBeTruthy();
          }
        }
      }
    }
  });

  it('never makes a wrong-cloud decoy from a name the current cloud uses too', () => {
    const shortNames = (cloud: Cloud) => new Set(mappings.filter((x) => x.cloud === cloud && !('none' in x.m)).map((x) => ('short' in x.m ? x.m.short : '')));
    for (const s of content.scenarios) {
      for (const cloud of CLOUDS) {
        const own = shortNames(cloud);
        for (const w of s.waves) {
          for (const n of w.needs) {
            for (const other of CLOUDS) {
              const m = content.concepts.get(n.concept)!.clouds[other];
              const mine = content.concepts.get(n.concept)!.clouds[cloud];
              if (other === cloud || 'none' in m || (!('none' in mine) && mine.short === m.short)) continue;
              expect(own.has(m.short), `${s.id}, ${cloud} round: ${other}'s ${m.short} for ${n.concept}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it('connects every needed part with at least one arrow', () => {
    for (const s of content.scenarios) {
      const ends = new Set(s.edges.flatMap((e) => [e.from, e.to]));
      expect(ends.has(USERS), s.id).toBe(true);
      for (const w of s.waves) for (const n of w.needs) expect(ends.has(n.concept), `${s.id}: ${n.concept}`).toBe(true);
    }
  });

  it('draws each final design as one connected diagram from Users, with an arrow to or from every part', () => {
    for (const s of content.scenarios) {
      const placed = s.waves.flatMap((w) => w.needs.map((n) => n.concept));
      const arrows = visibleArrows(s, placed);
      const linked = new Map<string, string[]>([USERS, ...placed].map((id) => [id, []]));
      for (const a of arrows) {
        linked.get(a.from)!.push(a.to);
        linked.get(a.to)!.push(a.from);
      }
      for (const id of placed) expect(linked.get(id)!.length, `${s.id}: ${id} has no arrow`).toBeGreaterThan(0);
      // Following arrows either way from Users reaches every part.
      const reached = new Set([USERS]);
      const todo = [USERS];
      while (todo.length > 0) {
        for (const next of linked.get(todo.pop()!)!) {
          if (!reached.has(next)) {
            reached.add(next);
            todo.push(next);
          }
        }
      }
      expect([...reached].sort(), s.id).toEqual([USERS, ...placed].sort());
    }
  });

  it('keeps every lane label in the engine’s lane list', () => {
    for (const c of [...concepts, ...content.jokes]) expect(LANES).toContain(c.lane);
  });

  describe('simulated play, every scenario in every mode for 200 seeds', () => {
    const catalogue = toCatalogue(content);
    const rounds = content.scenarios.flatMap((s) =>
      MODES.flatMap((mode) => Array.from({ length: 200 }, (_, i) => ({ s, mode, seed: i + 1 }))),
    );
    const start = (s: (typeof content.scenarios)[number], mode: Mode, seed: number, timed: boolean) =>
      newGame({ scenario: toEngineScenario(s), catalogue, mode, seed, timed });

    function play(state: GameState, policy: (s: GameState) => Action): GameState {
      for (let i = 0; i < 5000 && state.phase !== 'over'; i++) {
        state = step(state, state.phase === 'between' ? { type: 'continue' } : policy(state)).state;
      }
      return state;
    }

    it('clears every wave with no mistakes with perfect play', () => {
      const perfect = (s: GameState): Action => {
        const t = s.tray.find((x) => classify(s, x) === 'needed');
        if (!t) throw new Error(`nothing needed in the tray in wave ${s.wave + 1}`);
        return { type: 'place', uid: t.uid, zone: catalogue.concepts[t.concept].lane };
      };
      for (const { s, mode, seed } of rounds) {
        const end = play(start(s, mode, seed, false), perfect);
        expect(end.result, `${s.id} ${mode} ${seed}`).toBe('offer');
        expect(end.waves.every((w) => w.mistakes === 0)).toBe(true);
      }
    });

    it('always ends: a random player untimed, and a player who does nothing timed', () => {
      for (const { s, mode, seed } of rounds) {
        let choice = seed;
        const random = (g: GameState): Action => {
          choice = (choice * 1103515245 + 12345) % 2147483648;
          const pick = Math.floor(choice / 65536);
          return { type: 'place', uid: g.tray[pick % g.tray.length].uid, zone: LANES[Math.floor(pick / g.tray.length) % 4] };
        };
        expect(play(start(s, mode, seed, false), random).phase, `${s.id} ${mode} ${seed}`).toBe('over');
        expect(play(start(s, mode, seed, true), () => ({ type: 'tick', ms: 1000 })).result, `${s.id} ${mode} ${seed}`).toBe('timeout');
      }
    });
  });
});
