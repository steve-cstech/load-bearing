/**
 * Checks the content files with parseContent and fails with its readable error if one is broken. `npm run build`
 * runs this first, because the game itself no longer validates its content and the Pages deploy builds without
 * running the tests.
 */
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';

parseContent(rawContent);
console.log('Content is valid.');
