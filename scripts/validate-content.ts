/**
 * Checks the content files with parseContent and fails with its readable error if one is broken. `npm run build`
 * runs this first, because the game itself no longer validates its content. The content rules beyond the schema live
 * in the tests, which CI and the Pages deploy both run before building.
 *
 * Parsing alone isn't enough: the game ships assembleContent's output, which skips zod, so this also fails when the
 * two differ (the schema trims strings, so a stray space would pass the schema but ship untrimmed).
 */
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { assembleContent, type RawContent } from '../src/content/model';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';

export function validateContent(raw: RawContent): void {
  const validated = parseContent(raw);
  if (!isDeepStrictEqual(assembleContent(raw), validated)) {
    throw new Error(
      'The content the game ships differs from what the schema validated. Look for stray spaces around a value.',
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  validateContent(rawContent);
  console.log('Content is valid.');
}
