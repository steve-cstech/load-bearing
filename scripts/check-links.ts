/**
 * Checks every cloud mapping's docs link: `npm run check:links`. Local only; vendor sites would make CI flaky.
 * Prints each page's title as evidence that the link still points at the right service, and saves the results to
 * .cache/link-check.json for the content review table.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { CLOUDS, type Cloud } from '../src/engine/types';

/** Validated here too, so a script run straight after an edit reports a broken file clearly. */
const content = parseContent(rawContent);

export type Verdict = 'ok' | 'redirected' | 'blocked' | 'failed';

export interface LinkResult {
  concepts: string[];
  cloud: Cloud;
  url: string;
  status: number;
  final: string;
  verdict: Verdict;
  title: string;
}

const CONCURRENCY = 5;
const TIMEOUT_MS = 15_000;
const USER_AGENT = 'load-bearing-link-check (+https://github.com/steve-cstech/load-bearing)';

function normalise(url: string): string {
  return url.replace(/[?#].*$/, '').replace(/\/$/, '');
}

/** ok: a 200 at the address asked for, ignoring the query string and fragment. A 200 anywhere else is listed for a look, a 403 is checked by hand. */
export function linkVerdict(requested: string, final: string, status: number): Verdict {
  if (status === 403) return 'blocked';
  if (status !== 200) return 'failed';
  return normalise(requested) === normalise(final) ? 'ok' : 'redirected';
}

const NAMED_ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' };

/** The page's <title>, with entities decoded in one pass so double-encoded text stays encoded once. */
export function pageTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return '';
  return match[1]
    .replace(/&(nbsp|amp|lt|gt|quot|#\d+|#x[\da-f]+);/gi, (entity, name: string) => {
      const n = name.toLowerCase();
      if (n.startsWith('#x')) return String.fromCodePoint(parseInt(n.slice(2), 16));
      if (n.startsWith('#')) return String.fromCodePoint(Number(n.slice(1)));
      return NAMED_ENTITIES[n] ?? entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

async function check(url: string): Promise<{ status: number; final: string; title: string }> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    const html = res.ok ? await res.text() : '';
    if (!res.ok) await res.body?.cancel();
    return { status: res.status, final: res.url, title: pageTitle(html) };
  } catch {
    return { status: 0, final: '', title: '' };
  }
}

async function main(): Promise<void> {
  const byUrl = new Map<string, { concepts: string[]; cloud: Cloud }>();
  for (const c of content.concepts.values()) {
    for (const cloud of CLOUDS) {
      const m = c.clouds[cloud];
      if ('none' in m) continue;
      const entry = byUrl.get(m.docs) ?? { concepts: [], cloud };
      entry.concepts.push(c.id);
      byUrl.set(m.docs, entry);
    }
  }
  const jobs = [...byUrl.entries()];
  const results: LinkResult[] = new Array<LinkResult>(jobs.length);
  let next = 0;
  async function worker(): Promise<void> {
    for (let i = next++; i < jobs.length; i = next++) {
      const [url, { concepts, cloud }] = jobs[i];
      const r = await check(url);
      results[i] = { concepts, cloud, url, ...r, verdict: linkVerdict(url, r.final, r.status) };
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  for (const r of results) {
    const where = r.verdict === 'redirected' ? `  -> ${r.final}` : '';
    console.log(`${r.verdict.padEnd(10)} ${String(r.status).padEnd(3)} ${r.cloud.padEnd(5)} ${r.concepts.join(', ')}: ${r.title || '(no title)'}${where}`);
  }
  const count = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  const date = new Date().toISOString().slice(0, 10);
  console.log(`\n${date}: ${results.length} links, ${count('ok')} ok, ${count('redirected')} redirected, ${count('blocked')} blocked, ${count('failed')} failed.`);
  mkdirSync('.cache', { recursive: true });
  writeFileSync('.cache/link-check.json', JSON.stringify({ date, results }, null, 2));
  if (count('failed') > 0) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
