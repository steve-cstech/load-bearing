import { assembleContent } from './model';
import { rawContent } from './raw';

export { rawContent };

/**
 * The game content, unchecked here so the browser needn't load zod. `npm run build` first runs
 * scripts/validate-content.ts, which checks these files with parseContent, and the tests check this matches its
 * result, so a bad edit fails the build and CI, not a player's round.
 */
export const content = assembleContent(rawContent);
