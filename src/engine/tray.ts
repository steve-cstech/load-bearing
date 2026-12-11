import { shuffle } from './rng';
import { CLOUDS, type Catalogue, type Cloud, type Mode, type Need, type Scenario, type Tile } from './types';

/** Decoys per needed piece, by wave; waves past the end use the last ratio. */
const DECOY_RATIOS = [0.5, 1, 1.5, 2];

export interface WaveTray {
  tiles: Tile[];
  /** The advanced RNG state. */
  rng: number;
  nextUid: number;
}

export interface WaveTrayInput {
  scenario: Scenario;
  catalogue: Catalogue;
  mode: Mode;
  wave: number;
  /** Concepts already in the design. */
  placed: ReadonlySet<string>;
  rng: number;
  nextUid: number;
}

/** True when the need's concept, or one of its accepted alternatives, is in `placed`. */
export function isNeedMet(need: Need, placed: ReadonlySet<string>): boolean {
  return placed.has(need.concept) || need.alsoAccepted.some((c) => placed.has(c));
}

type Draft = Omit<Tile, 'uid'>;

/**
 * Builds one wave's tray of parts: the needed pieces not yet placed, the accepted alternatives to those needs, and
 * decoys. This and the shuffles in it are the only places a round draws on the RNG.
 */
export function buildWaveTray(input: WaveTrayInput): WaveTray {
  const { scenario, catalogue, mode, wave, placed } = input;
  const own: Cloud | null = mode === 'any' ? null : mode;
  const unmet = scenario.waves[wave].needs.filter((n) => !isNeedMet(n, placed));
  const needTiles: Draft[] = unmet.map((n) => ({ concept: n.concept, from: own }));
  const needed = new Set(unmet.map((n) => n.concept));

  // Alternatives are real answers, so they are always in the tray and never count towards the decoy number.
  const alternatives = new Set(unmet.flatMap((n) => n.alsoAccepted).filter((c) => !needed.has(c)));
  const alternativeTiles: Draft[] = [...alternatives].map((concept) => ({ concept, from: own }));

  const pool: Draft[] = [];
  const seen = new Set<string>();
  const add = (d: Draft) => {
    const k = `${d.concept}@${d.from ?? '-'}`;
    if (seen.has(k)) return;
    seen.add(k);
    pool.push(d);
  };
  const addOwn = (concept: string) => {
    if (!needed.has(concept) && !alternatives.has(concept)) add({ concept, from: own });
  };
  scenario.waves[wave].decoys.forEach(addOwn);
  scenario.waves.slice(wave + 1).forEach((w) => w.needs.forEach((n) => addOwn(n.concept)));
  catalogue.jokes.forEach(addOwn);
  if (own !== null) {
    for (const n of unmet) {
      const names = catalogue.concepts[n.concept].names;
      for (const other of CLOUDS) {
        const name = names[other];
        if (other !== own && name !== null && name !== names[own]) add({ concept: n.concept, from: other });
      }
    }
  }

  const ratio = DECOY_RATIOS[Math.min(wave, DECOY_RATIOS.length - 1)];
  const want = Math.ceil(ratio * unmet.length);
  const drawn = shuffle(pool, input.rng);
  const jokes = new Set(catalogue.jokes);
  const decoys: Draft[] = [];
  let jokeTaken = false;
  for (const d of drawn.items) {
    if (decoys.length === want) break;
    const isJoke = jokes.has(d.concept);
    if (isJoke && jokeTaken) continue;
    jokeTaken ||= isJoke;
    decoys.push(d);
  }

  const order = shuffle([...needTiles, ...alternativeTiles, ...decoys], drawn.state);
  const tiles = order.items.map((d, i) => ({ uid: input.nextUid + i, ...d }));
  return { tiles, rng: order.state, nextUid: input.nextUid + tiles.length };
}
