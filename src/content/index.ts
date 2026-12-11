import concepts from './concepts.json';
import groupChat from './scenarios/group-chat.json';
import photoFeed from './scenarios/photo-feed.json';
import urlShortener from './scenarios/url-shortener.json';
import { parseContent } from './schema';

/** The validated game content. Parsing at load means a bad edit fails the tests and the build, not a player's round. */
export const content = parseContent({ concepts, scenarios: [urlShortener, groupChat, photoFeed] });
