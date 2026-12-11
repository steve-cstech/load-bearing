import concepts from './concepts.json';
import type { RawContent } from './model';
import groupChat from './scenarios/group-chat.json';
import photoFeed from './scenarios/photo-feed.json';
import urlShortener from './scenarios/url-shortener.json';

/** The content files as they are on disk, before any checking. */
export const rawContent: RawContent = { concepts, scenarios: [urlShortener, groupChat, photoFeed] };
