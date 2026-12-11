import { describe, expect, it } from 'vitest';
import { content, rawContent } from '../src/content';
import { assembleContent, toCatalogue, toEngineScenario, wrapLines, type RawContent } from '../src/content/model';
import { parseContent } from '../src/content/schema';
import { classify, newRound, step, type Action, type GameState } from '../src/engine/engine';
import { CLOUDS, LANES, type Cloud, type Mode } from '../src/engine/types';

const MODES: Mode[] = ['aws', 'azure', 'gcp', 'any'];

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
      },
    ],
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

  it('needs no concept twice in a scenario, counting accepted alternatives', () => {
    for (const s of content.scenarios) {
      const ids = s.waves.flatMap((w) => w.needs.flatMap((n) => [n.concept, ...n.alsoAccepted.map((a) => a.concept)]));
      expect(ids.length, s.id).toBe(new Set(ids).size);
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

  it('keeps every lane label in the engine’s lane list', () => {
    for (const c of [...concepts, ...content.jokes]) expect(LANES).toContain(c.lane);
  });

  describe('simulated play, every scenario in every mode for 200 seeds', () => {
    const catalogue = toCatalogue(content);
    const rounds = content.scenarios.flatMap((s) =>
      MODES.flatMap((mode) => Array.from({ length: 200 }, (_, i) => ({ s, mode, seed: i + 1 }))),
    );

    function play(state: GameState, policy: (s: GameState) => Action[]): GameState {
      for (let i = 0; i < 5000 && state.phase !== 'over'; i++) {
        for (const a of state.phase === 'between' ? [{ type: 'continue' } as Action] : policy(state)) state = step(state, a).state;
      }
      return state;
    }

    it('clears every wave without debt with perfect play', () => {
      const perfect = (s: GameState): Action[] => {
        const t = s.falling!.tile;
        if (classify(s, t) !== 'needed') return [{ type: 'bin' }];
        return [{ type: 'moveTo', lane: LANES.indexOf(catalogue.concepts[t.concept].lane) }, { type: 'drop' }];
      };
      for (const { s, mode, seed } of rounds) {
        const end = play(newRound({ scenario: toEngineScenario(s), catalogue, mode, seed }), perfect);
        expect(end.result, `${s.id} ${mode} ${seed}`).toBe('offer');
        expect(end.waves.every((w) => w.debt === 0)).toBe(true);
      }
    });

    it('always ends within the tile budget, for a bot that bins everything and one that plays at random', () => {
      for (const { s, mode, seed } of rounds) {
        const start = newRound({ scenario: toEngineScenario(s), catalogue, mode, seed });
        expect(play(start, () => [{ type: 'bin' }]).result).toBe('deadline');
        let choice = seed;
        const random = (): Action[] => {
          choice = (choice * 1103515245 + 12345) % 2147483648;
          const pick = choice % 6;
          return pick === 5 ? [{ type: 'bin' }] : [{ type: 'moveTo', lane: pick % 4 }, { type: 'drop' }];
        };
        expect(play(start, random).phase).toBe('over');
      }
    });
  });
});
