import { z } from 'zod';
import { CLOUDS, LANES, type Catalogue, type Cloud, type Scenario } from '../engine/types';

const text = z.string().trim().min(1);

/** A cloud's managed service for a concept, checked against its docs page on `checked`. */
const mappingSchema = z
  .object({
    name: text,
    /** Shown on the tile: at most two lines of 12 characters (checked by the content tests). */
    short: text,
    docs: z.string().regex(/^https:\/\/\S+$/, 'docs must be an https URL'),
    checked: z.iso.date(),
    /** Says why, where the nearest service is a judgement call or the name is shared. */
    note: text.optional(),
  })
  .strict();

/** No managed service in this cloud, and why. */
const noneSchema = z.object({ none: text }).strict();

const laneSchema = z.enum(LANES as [string, ...string[]]).transform((l) => l as (typeof LANES)[number]);

const conceptSchema = z
  .object({
    id: text,
    name: text,
    /** The concept's label on a tile: one line, 15 characters at most. */
    tile: text,
    lane: laneSchema,
    description: text,
    clouds: z.object({ aws: z.union([mappingSchema, noneSchema]), azure: z.union([mappingSchema, noneSchema]), gcp: z.union([mappingSchema, noneSchema]) }).strict(),
  })
  .strict();

const jokeSchema = z.object({ id: text, name: text, tile: text, lane: laneSchema, reason: text }).strict();

const conceptsFileSchema = z.object({ concepts: z.array(conceptSchema).min(1), jokes: z.array(jokeSchema) }).strict();

const reasoned = z.object({ concept: text, reason: text }).strict();

const needSchema = z.object({ concept: text, reason: text, alsoAccepted: z.array(reasoned).default([]) }).strict();

const waveSchema = z
  .object({
    /** A word or two for the debrief, e.g. "Viral". */
    label: text,
    /** The interviewer's card before the wave. */
    interviewer: text,
    needs: z.array(needSchema).min(1),
    decoys: z.array(reasoned),
  })
  .strict();

const scenarioSchema = z
  .object({ id: text, title: text, brief: text, waves: z.array(waveSchema).min(1), askNext: z.array(text).min(1) })
  .strict();

export type Mapping = z.infer<typeof mappingSchema>;
export type CloudEntry = Mapping | z.infer<typeof noneSchema>;
export type Concept = z.infer<typeof conceptSchema>;
export type Joke = z.infer<typeof jokeSchema>;
export type NeedContent = z.infer<typeof needSchema>;
export type WaveContent = z.infer<typeof waveSchema>;
export type ScenarioContent = z.infer<typeof scenarioSchema>;

export interface RawContent {
  concepts: unknown;
  scenarios: unknown[];
}

export interface Content {
  concepts: ReadonlyMap<string, Concept>;
  jokes: readonly Joke[];
  scenarios: readonly ScenarioContent[];
}

function parse<T>(schema: z.ZodType<T>, value: unknown, where: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${where}: ${z.prettifyError(result.error)}`);
  return result.data;
}

/** Validates the content files and every ID they refer to; throws one readable error listing what is wrong. */
export function parseContent(raw: RawContent): Content {
  const file = parse(conceptsFileSchema, raw.concepts, 'concepts.json');
  const scenarios = raw.scenarios.map((s, i) => parse(scenarioSchema, s, `scenario ${i + 1}`));
  const problems: string[] = [];

  const ids = [...file.concepts.map((c) => c.id), ...file.jokes.map((j) => j.id)];
  for (const id of ids.filter((id, i) => ids.indexOf(id) !== i)) problems.push(`duplicate concept id "${id}"`);
  const concepts = new Map(file.concepts.map((c) => [c.id, c]));
  const scenarioIds = scenarios.map((s) => s.id);
  for (const id of scenarioIds.filter((id, i) => scenarioIds.indexOf(id) !== i)) problems.push(`duplicate scenario id "${id}"`);

  for (const s of scenarios) {
    s.waves.forEach((w, i) => {
      const refs = [...w.needs.flatMap((n) => [n.concept, ...n.alsoAccepted.map((a) => a.concept)]), ...w.decoys.map((d) => d.concept)];
      for (const ref of refs) if (!concepts.has(ref)) problems.push(`${s.id} wave ${i + 1}: unknown concept "${ref}"`);
    });
  }
  if (problems.length > 0) throw new Error(`Content problems:\n${problems.join('\n')}`);
  return { concepts, jokes: file.jokes, scenarios };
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
