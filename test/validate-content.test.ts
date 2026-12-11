import { describe, expect, it } from 'vitest';
import { validateContent } from '../scripts/validate-content';
import { rawContent } from '../src/content/raw';
import type { RawContent } from '../src/content/model';

function shipped(): RawContent {
  return structuredClone(rawContent);
}

/** The first scenario, typed just enough to edit its brief. */
function firstScenario(raw: RawContent): { brief: string } {
  return raw.scenarios[0] as { brief: string };
}

describe('validateContent', () => {
  it('passes the shipped content', () => {
    expect(() => validateContent(shipped())).not.toThrow();
  });

  it('fails content the schema rejects', () => {
    const raw = shipped();
    firstScenario(raw).brief = '';
    expect(() => validateContent(raw)).toThrow();
  });

  it('fails content the schema accepts but the game would ship differently, such as a stray space', () => {
    const raw = shipped();
    firstScenario(raw).brief += ' ';
    expect(() => validateContent(raw)).toThrow(/differs from what the schema validated/);
  });
});
