import { CLOUDS, type Catalogue, type Cloud, type Lane, type Scenario } from '../engine/types';

/**
 * The game's content types and helpers, with no validation library, so the browser doesn't download one.
 * The zod schemas in schema.ts check the same shapes in the tests, and fail the type check if these drift.
 */

/** A cloud's managed service for a concept, checked against its docs page on `checked`. */
export interface Mapping {
  name: string;
  /** Shown on the tile: at most two lines of 12 characters (checked by the content tests). */
  short: string;
  docs: string;
  checked: string;
  /** Says why, where the nearest service is a judgement call or the name is shared. */
  note?: string;
}

/** A managed service, or no managed service in this cloud and why. */
export type CloudEntry = Mapping | { none: string };

export interface Concept {
  id: string;
  name: string;
  /** The concept's label on a tile: one line, 15 characters at most. */
  tile: string;
  lane: Lane;
  description: string;
  clouds: Record<Cloud, CloudEntry>;
}

export interface Joke {
  id: string;
  name: string;
  tile: string;
  lane: Lane;
  reason: string;
}

export interface Reasoned {
  concept: string;
  reason: string;
}

export interface NeedContent extends Reasoned {
  alsoAccepted: Reasoned[];
}

export interface WaveContent {
  /** A word or two for the debrief, e.g. "Viral". */
  label: string;
  /** The interviewer's card before the wave. */
  interviewer: string;
  needs: NeedContent[];
  decoys: Reasoned[];
}

/** The fixed Users box at the start of the board, which an edge can start or end at. */
export const USERS = 'users';

/** An arrow between two parts once both are on the board. `users` is the fixed Users box. */
export interface EdgeContent {
  from: string;
  to: string;
  /** Hidden once any of these is placed. */
  unless?: string[];
}

export interface ScenarioContent {
  id: string;
  title: string;
  brief: string;
  waves: WaveContent[];
  askNext: string[];
  /** Each arrow written once, between primary needs (not their alternatives) or `users`. */
  edges: EdgeContent[];
}

export interface RawContent {
  concepts: unknown;
  scenarios: unknown[];
}

export interface Content {
  concepts: ReadonlyMap<string, Concept>;
  jokes: readonly Joke[];
  scenarios: readonly ScenarioContent[];
}

type RawScenario = Omit<ScenarioContent, 'waves'> & {
  waves: (Omit<WaveContent, 'needs'> & { needs: (Reasoned & { alsoAccepted?: Reasoned[] })[] })[];
};

/**
 * Builds the content from files the tests have already validated with parseContent, without checking them again.
 * It fills in the same default the schema does: a need with no alsoAccepted list accepts nothing else.
 */
export function assembleContent(raw: RawContent): Content {
  const file = raw.concepts as { concepts: Concept[]; jokes: Joke[] };
  const scenarios = (raw.scenarios as RawScenario[]).map((s) => ({
    ...s,
    waves: s.waves.map((w) => ({ ...w, needs: w.needs.map((n) => ({ ...n, alsoAccepted: n.alsoAccepted ?? [] })) })),
  }));
  return { concepts: new Map(file.concepts.map((c) => [c.id, c])), jokes: file.jokes, scenarios };
}

/** The engine's view of the content: lanes and short names, with null where a cloud has no service. */
export function toCatalogue(content: Content): Catalogue {
  const names = (c: Concept) =>
    Object.fromEntries(CLOUDS.map((cloud) => [cloud, 'none' in c.clouds[cloud] ? null : (c.clouds[cloud] as Mapping).short])) as Record<Cloud, string | null>;
  const nothing: Record<Cloud, null> = { aws: null, azure: null, gcp: null };
  return {
    concepts: Object.fromEntries([
      ...[...content.concepts.values()].map((c) => [c.id, { lane: c.lane, names: names(c) }]),
      ...content.jokes.map((j) => [j.id, { lane: j.lane, names: { ...nothing } }]),
    ]),
    jokes: content.jokes.map((j) => j.id),
  };
}

export function toEngineScenario(s: ScenarioContent): Scenario {
  return {
    id: s.id,
    waves: s.waves.map((w) => ({
      needs: w.needs.map((n) => ({ concept: n.concept, alsoAccepted: n.alsoAccepted.map((a) => a.concept) })),
      decoys: w.decoys.map((d) => d.concept),
    })),
  };
}

/** Greedy word wrap at `width` characters, as a tile would wrap a name. A word longer than `width` gets a line of its own. */
export function wrapLines(textToWrap: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of textToWrap.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
