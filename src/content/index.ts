import concepts from './concepts.json';
import { assembleContent, type RawContent } from './model';
import groupChat from './scenarios/group-chat.json';
import photoFeed from './scenarios/photo-feed.json';
import urlShortener from './scenarios/url-shortener.json';

/** The content files as they are on disk. */
export const rawContent: RawContent = { concepts, scenarios: [urlShortener, groupChat, photoFeed] };

/**
 * The game content. The tests validate these files with parseContent (schema.ts) and check this matches it exactly,
 * and CI runs the tests before every build, so a bad edit fails CI, not a player's round, without shipping zod.
 */
export const content = assembleContent(rawContent);
