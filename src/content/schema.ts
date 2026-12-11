import { z } from 'zod';
import { LANES } from '../engine/types';
import { USERS, type CloudEntry, type Concept, type Content, type EdgeContent, type Joke, type Mapping, type NeedContent, type RawContent, type ScenarioContent, type WaveContent } from './model';

/** Validation for the content files, run by the tests and scripts in Node. The game itself uses model.ts and never loads zod. */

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

/** An arrow between two parts once both are on the board. `users` is the fixed Users box. */
const edgeSchema = z
  .object({
    from: text,
    to: text,
    /** Hidden once any of these is placed. */
    unless: z.array(text).optional(),
  })
  .strict();

const scenarioSchema = z
  .object({
    id: text,
    title: text,
    brief: text,
    waves: z.array(waveSchema).min(1),
    askNext: z.array(text).min(1),
    edges: z.array(edgeSchema),
  })
  .strict();

/** True when two types are the same both ways. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

/** Fails the type check if a schema and its interface in model.ts drift apart. */
export type SchemasMatchModel = [
  Assert<Same<z.infer<typeof mappingSchema>, Mapping>>,
  Assert<Same<z.infer<typeof mappingSchema> | z.infer<typeof noneSchema>, CloudEntry>>,
  Assert<Same<z.infer<typeof conceptSchema>, Concept>>,
  Assert<Same<z.infer<typeof jokeSchema>, Joke>>,
  Assert<Same<z.infer<typeof needSchema>, NeedContent>>,
  Assert<Same<z.infer<typeof waveSchema>, WaveContent>>,
  Assert<Same<z.infer<typeof edgeSchema>, EdgeContent>>,
  Assert<Same<z.infer<typeof scenarioSchema>, ScenarioContent>>,
];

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
    // Arrows join the primary needs only: an alternative is drawn in its need's place, so each edge is written once.
    const needs = new Set(s.waves.flatMap((w) => w.needs.map((n) => n.concept)));
    for (const e of s.edges) {
      const edge = `${s.id}: edge ${e.from}→${e.to}`;
      for (const end of [e.from, e.to]) {
        if (end !== USERS && !needs.has(end)) problems.push(`${edge}: "${end}" is not users or a need of this scenario`);
      }
      if (e.from === e.to) problems.push(`${edge}: goes from a part to itself`);
      for (const u of e.unless ?? []) if (!needs.has(u)) problems.push(`${edge}: unless "${u}" is not a need of this scenario`);
    }
  }
  if (problems.length > 0) throw new Error(`Content problems:\n${problems.join('\n')}`);
  return { concepts, jokes: file.jokes, scenarios };
}
