import { USERS, type Content, type ScenarioContent } from '../content/model';
import { MODE_LABEL } from '../engine/scoring';
import type { Decision, Placement, Result } from '../engine/game';
import { LANES, type Cloud, type Lane, type Mode, type Tile } from '../engine/types';
import { visibleArrows } from './arrows';

export const ZONE_LABEL: Record<Lane, string> = { edge: 'Edge', services: 'Services', data: 'Data', async: 'Async' };
export const MODE_NAME: Record<Mode, string> = MODE_LABEL;
export const CLOUD_LABEL: Record<Cloud, string> = MODE_LABEL;

export interface TextContext {
  content: Content;
  scenario: ScenarioContent;
  mode: Mode;
}

function conceptOf(content: Content, id: string) {
  return content.concepts.get(id) ?? content.jokes.find((j) => j.id === id);
}

/** The concept's full name, e.g. "Key-value database". */
export function conceptName(content: Content, id: string): string {
  return conceptOf(content, id)?.name ?? id;
}

/** The tile's cloud short name, or null where it shows the concept only. */
export function shortName(content: Content, tile: Tile): string | null {
  const c = content.concepts.get(tile.concept);
  if (!c || tile.from === null) return null;
  const m = c.clouds[tile.from];
  return 'none' in m ? null : m.short;
}

/** What a tile shows: the cloud's short name large and the concept small, or the concept alone. */
export function tileFace(tile: Tile, content: Content): { big: string; small: string | null } {
  const label = conceptOf(content, tile.concept)?.tile ?? tile.concept;
  const name = shortName(content, tile);
  return name === null ? { big: label, small: null } : { big: name, small: label };
}

export function laneOf(content: Content, id: string): Lane {
  return (conceptOf(content, id)?.lane ?? 'services') as Lane;
}

function needReason(ctx: TextContext, wave: number, concept: string): string {
  for (const n of ctx.scenario.waves[wave]?.needs ?? []) {
    if (n.concept === concept) return n.reason;
    const alt = n.alsoAccepted.find((a) => a.concept === concept);
    if (alt) return alt.reason;
  }
  return '';
}

function decoyReason(ctx: TextContext, wave: number, concept: string): string {
  const own = ctx.scenario.waves[wave]?.decoys.find((x) => x.concept === concept);
  if (own) return own.reason;
  for (const w of ctx.scenario.waves) {
    const any = w.decoys.find((x) => x.concept === concept);
    if (any) return any.reason;
  }
  return ctx.content.jokes.find((j) => j.id === concept)?.reason ?? 'Not part of this design.';
}

function neededIn(ctx: TextContext, concept: string): { n: number; label: string } | null {
  const i = ctx.scenario.waves.findIndex((w) => w.needs.some((n) => n.concept === concept));
  return i < 0 ? null : { n: i + 1, label: ctx.scenario.waves[i].label };
}

/** One line on what a decision was worth and why, for the live feedback and the debrief. */
export function feedback(d: Decision, ctx: TextContext): string {
  const name = conceptName(ctx.content, d.tile.concept);
  // Left in the tray: still there when the wave ended.
  const left = d.zone === null;
  switch (d.outcome) {
    case 'needed': {
      const reason = needReason(ctx, d.wave, d.tile.concept);
      if (d.correct) return `${name}: ${reason}`;
      if (left) return `${name} was needed: ${reason}`;
      return `Right piece, wrong zone: ${name} belongs in ${ZONE_LABEL[laneOf(ctx.content, d.tile.concept)]}.`;
    }
    case 'premature': {
      const when = neededIn(ctx, d.tile.concept);
      const at = when ? `wave ${when.n} (${when.label})` : 'a later wave';
      return left ? `Good call: ${name} isn’t needed until ${at}.` : `Premature: not at this scale yet. ${name} is needed in ${at}.`;
    }
    case 'decoy': {
      const reason = decoyReason(ctx, d.wave, d.tile.concept);
      return left ? `Good call. ${reason}` : reason;
    }
    case 'wrong-cloud': {
      const which = d.tile.from === null ? 'another cloud' : `${CLOUD_LABEL[d.tile.from]}’s`;
      const line = `${shortName(ctx.content, d.tile) ?? name} is ${which}. This is ${/^[AEIOU]/.test(MODE_NAME[ctx.mode]) ? 'an' : 'a'} ${MODE_NAME[ctx.mode]} round.`;
      return left ? `Good call: ${line}` : line;
    }
    case 'already':
      return left ? 'Good call: you already have one.' : 'You already have one.';
  }
}

/** What the live region says when a part goes in: where it went, and why the design needs it. */
export function placedText(d: Decision, ctx: TextContext): string {
  const zone = ZONE_LABEL[d.zone ?? laneOf(ctx.content, d.tile.concept)];
  return `${conceptName(ctx.content, d.tile.concept)} placed in ${zone}. ${needReason(ctx, d.wave, d.tile.concept)}`;
}

export function rightAnswer(d: Decision, content: Content): string {
  return d.outcome === 'needed' ? `${ZONE_LABEL[laneOf(content, d.tile.concept)]} zone` : 'Leave it in the tray';
}

/**
 * The arrows between the parts placed, as text: "Users → ELB". Each end is named as its box shows it: the cloud's
 * short name, or the concept where there is none. The text equivalent of the diagram's arrows, in the order the
 * diagram reads: from Users, then from Edge, Services, Data and Async.
 */
export function arrowLines(content: Content, scenario: ScenarioContent, placed: readonly Placement[]): string[] {
  const names = new Map([[USERS, 'Users'], ...placed.map((p): [string, string] => [p.tile.concept, tileFace(p.tile, content).big])]);
  const rank = (id: string) => (id === USERS ? -1 : LANES.indexOf(laneOf(content, id)));
  return visibleArrows(
    scenario,
    placed.map((p) => p.tile.concept),
  )
    .sort((a, b) => rank(a.from) - rank(b.from))
    .map((a) => `${names.get(a.from)} → ${names.get(a.to)}`);
}

/** The debrief's line for a decision: where the part went, or that it was left, and the right answer if it was wrong. */
export function decisionLine(d: Decision, content: Content): string {
  const did = d.zone === null ? 'Left in the tray' : `Placed in ${ZONE_LABEL[d.zone]}`;
  return `${did}. ${d.correct ? 'Right' : `Right answer: ${rightAnswer(d, content)}`}.`;
}

/** The debrief's headline. `wave` is the wave being played when the round ended, counted from 0. */
export function resultHeadline(result: Result, wave: number): string {
  return result === 'offer' ? 'Offer made' : `Out of time in wave ${wave + 1}`;
}
