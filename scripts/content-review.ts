/**
 * Writes every answer in the game to one Markdown file for review: `npm run content:review`.
 * Run `npm run check:links` first to include each docs page's title as evidence. The output goes to
 * docs/superpowers/ (git-ignored), since it is a working document, not part of the repo.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rawContent } from '../src/content/raw';
import { parseContent } from '../src/content/schema';
import { USERS, type Concept } from '../src/content/model';
import { CLOUDS, type Cloud } from '../src/engine/types';

/** Validated here too, so a script run straight after an edit reports a broken file clearly. */
const content = parseContent(rawContent);

const OUT = 'docs/superpowers/content-review.md';
const CLOUD_LABEL: Record<Cloud, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' };

interface LinkCheck {
  date: string;
  results: { url: string; verdict: string; title: string }[];
}

const links: LinkCheck | null = existsSync('.cache/link-check.json')
  ? (JSON.parse(readFileSync('.cache/link-check.json', 'utf8')) as LinkCheck)
  : null;
const titleOf = (url: string) => links?.results.find((r) => r.url === url);

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function cloudCell(c: Concept, cloud: Cloud): string {
  const m = c.clouds[cloud];
  if ('none' in m) return `*none:* ${cell(m.none)}`;
  const check = titleOf(m.docs);
  const evidence = check ? ` (${check.verdict}: “${cell(check.title)}”)` : '';
  const note = m.note ? `<br>*note:* ${cell(m.note)}` : '';
  return `**${cell(m.short)}**: [${cell(m.name)}](${m.docs})${evidence}, checked ${m.checked}${note}`;
}

const name = (id: string) => (id === USERS ? 'Users' : (content.concepts.get(id)?.name ?? id));
const lines: string[] = [];
const out = (s = '') => lines.push(s);

out('# Load Bearing: content review');
out();
out(`Generated ${new Date().toISOString().slice(0, 10)}. Links last checked: ${links ? links.date : 'not yet (run npm run check:links)'}.`);
out();
out('For each answer: is it right, is the reason right, and would an interviewer accept anything the game marks wrong?');
out('Defensible answers belong in `alsoAccepted`, never in the decoys.');
out();

for (const s of content.scenarios) {
  out(`## ${s.title}`);
  out();
  out(`*Brief:* ${s.brief}`);
  out();
  s.waves.forEach((w, i) => {
    out(`### Wave ${i + 1}: ${w.label}`);
    out();
    out(`> ${w.interviewer}`);
    out();
    out('| | Concept | Zone | Reason |');
    out('|---|---|---|---|');
    for (const n of w.needs) {
      out(`| ✓ needed | ${name(n.concept)} | ${content.concepts.get(n.concept)?.lane} | ${cell(n.reason)} |`);
      for (const a of n.alsoAccepted) out(`| ✓ also accepted | ${name(a.concept)} | ${content.concepts.get(a.concept)?.lane} | ${cell(a.reason)} |`);
    }
    for (const d of w.decoys) out(`| ✗ decoy | ${name(d.concept)} | ${content.concepts.get(d.concept)?.lane} | ${cell(d.reason)} |`);
    out();
  });
  out('*Ask next:*');
  for (const q of s.askNext) out(`- ${q}`);
  out();

  out(`*Arrows (${s.edges.length}), drawn once both ends are on the board:*`);
  out();
  out('| From | To | Hidden once placed |');
  out('|---|---|---|');
  for (const e of s.edges) out(`| ${name(e.from)} | ${name(e.to)} | ${(e.unless ?? []).map(name).join(', ')} |`);
  out();

  const shared: string[] = [];
  const ids = new Set(s.waves.flatMap((w) => w.needs.flatMap((n) => [n.concept, ...n.alsoAccepted.map((a) => a.concept)])));
  for (const cloud of CLOUDS) {
    const byShort = new Map<string, string[]>();
    for (const id of ids) {
      const m = content.concepts.get(id)!.clouds[cloud];
      if (!('none' in m)) byShort.set(m.short, [...(byShort.get(m.short) ?? []), name(id)]);
    }
    for (const [short, which] of byShort) if (which.length > 1) shared.push(`${CLOUD_LABEL[cloud]}: **${short}** is ${which.join(' and ')}`);
  }
  if (shared.length > 0) {
    out('*Shared names in this scenario:*');
    for (const x of shared) out(`- ${x}`);
    out();
  }
}

out('## Concepts and cloud names');
out();
out('| Concept | Zone | Part | Description | AWS | Azure | Google Cloud |');
out('|---|---|---|---|---|---|---|');
for (const c of content.concepts.values()) {
  out(`| ${c.name} | ${c.lane} | ${c.tile} | ${cell(c.description)} | ${CLOUDS.map((cloud) => cloudCell(c, cloud)).join(' | ')} |`);
}
out();
out('## Jokes');
out();
for (const j of content.jokes) out(`- **${j.name}** (${j.lane}): ${j.reason}`);
out();
out('## Generated reasons');
out();
out('- Needed later: "Premature: not at this scale yet. <Part> is needed in wave N (label)." Left in the tray: "Good call: <Part> isn’t needed until wave N (label)."');
out('- Another cloud’s name: "Cosmos DB is Azure’s. This is an AWS round." Left in the tray: "Good call: Cosmos DB is Azure’s. This is an AWS round."');
out('- A second copy: "You already have one." Left in the tray: "Good call: you already have one."');
out('- A needed piece in the wrong zone: "Right piece, wrong zone: <Part> belongs in Data."');
out('- A decoy left in the tray: "Good call. <decoy reason>"');

mkdirSync('docs/superpowers', { recursive: true });
writeFileSync(OUT, `${lines.join('\n')}\n`);
console.log(`Wrote ${OUT}.`);
