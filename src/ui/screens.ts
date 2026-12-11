import type { Content, ScenarioContent } from '../content/schema';
import type { GameState, Result } from '../engine/engine';
import { formatPoints, waveGrades, type Grade } from '../engine/scoring';
import { CLOUDS, LANES, type Lane, type Mode } from '../engine/types';
import { tileEl } from './board';
import { h } from './dom';
import { icon } from './icons';
import type { RoundSetup } from './round';
import { CLOUD_LABEL, LANE_LABEL, MODE_NAME, conceptName, feedback, laneOf, resultHeadline, rightAnswer, tileFace } from './text';

const MODES: Mode[] = ['aws', 'azure', 'gcp', 'any'];
const GRADE_MARK: Record<Grade, string> = { clean: '🟩', some: '🟨', heavy: '🟥', boom: '💥', none: '⬜' };
const GRADE_WORDS: Record<Grade, string> = { clean: 'clean', some: 'some debt', heavy: 'heavy debt', boom: 'round ended', none: 'not reached' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-12-11 → 11 Dec 2026. */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export interface StartOptions {
  content: Content;
  mode: Mode;
  daily: RoundSetup;
  streak: number;
  onMode(mode: Mode): void;
  onDaily(): void;
  onPractice(scenario: string, timed: boolean): void;
}

export function startScreen(o: StartOptions): HTMLElement {
  const dailyScenario = o.content.scenarios.find((s) => s.id === o.daily.scenario)!;
  const select = h('select', { id: 'scenario' }, ...o.content.scenarios.map((s) => h('option', { value: s.id }, s.title)));
  const untimed = h('input', { type: 'checkbox', id: 'untimed' });
  return h(
    'section',
    { class: 'start' },
    h('h1', {}, 'Load Bearing'),
    h(
      'p',
      { class: 'lede' },
      'Practise system design interviews by building the architecture. Components fall one at a time: drop each into the right lane, or bin it if it doesn’t belong yet. The interviewer raises the stakes every wave.',
    ),
    h('h2', { id: 'cloud-heading' }, 'Pick a cloud'),
    h(
      'div',
      { class: 'clouds', role: 'group', 'aria-labelledby': 'cloud-heading' },
      ...MODES.map((m) =>
        h(
          'button',
          { class: 'cloud', 'aria-pressed': String(m === o.mode), onclick: () => o.onMode(m) },
          h('span', { class: 'cloud-name' }, MODE_NAME[m]),
          h('span', { class: 'cloud-hint' }, m === 'any' ? 'Concepts only' : 'Real service names'),
        ),
      ),
    ),
    h(
      'div',
      { class: 'modes' },
      h(
        'div',
        { class: 'panel' },
        h('h2', {}, o.daily.kind === 'daily' ? `Daily #${o.daily.day}` : 'Daily'),
        h('p', {}, `${dailyScenario.title}, ${MODE_NAME[o.mode]}. The same round for everyone today.`),
        o.streak > 0 ? h('p', { class: 'muted' }, `Streak: ${o.streak} day${o.streak === 1 ? '' : 's'}`) : null,
        h('button', { class: 'primary', onclick: () => o.onDaily() }, 'Play today’s round'),
      ),
      h(
        'div',
        { class: 'panel' },
        h('h2', {}, 'Practice'),
        h('p', {}, h('label', { for: 'scenario' }, 'Scenario '), select),
        h('p', {}, h('label', { class: 'check' }, untimed, ' Untimed: each tile waits until you place it')),
        h('button', { onclick: () => o.onPractice(select.value, !untimed.checked) }, 'Start practice'),
      ),
    ),
    howToPlay(),
  );
}

function howToPlay(): HTMLElement {
  return h(
    'details',
    { class: 'how' },
    h('summary', {}, 'How to play'),
    h(
      'ul',
      {},
      h('li', {}, 'Four lanes: Edge (traffic in), Services (your code), Data (storage) and Async (messages and events).'),
      h('li', {}, 'A piece this wave needs, dropped in its own lane, locks in. Anything else that lands becomes grey debt that keeps its slot.'),
      h('li', {}, 'Bin what isn’t needed yet: overkill, the wrong tool, another cloud’s service, or a second copy.'),
      h('li', {}, 'A wave clears when every piece it needs is in. A clean wave pays off your oldest debt.'),
      h('li', {}, 'A tile landing in a full lane is an outage. Running out of tiles before the wave clears misses the deadline.'),
      h('li', {}, 'Keys: ← → or A D to move, ↓ to fall faster, Space to drop, ↑ or B to bin, P or Esc to pause.'),
      h('li', {}, 'Touch: tap a lane, swipe down to drop, swipe up to bin.'),
    ),
  );
}

export function hud(): { el: HTMLElement; update(state: GameState, scenario: ScenarioContent, setup: RoundSetup): void; pause: HTMLButtonElement } {
  const title = h('span', { class: 'hud-title' });
  const wave = h('span', { class: 'hud-wave' });
  const score = h('span', { class: 'hud-score' });
  const left = h('span', { class: 'hud-left' });
  const pause = h('button', { class: 'icon-button', 'aria-label': 'Pause' }, icon('pause'));
  return {
    el: h('div', { class: 'hud' }, title, wave, score, left, pause),
    pause,
    update(state, scenario, setup) {
      const round = setup.kind === 'daily' ? `Daily #${setup.day}` : setup.timed ? 'Practice' : 'Practice, untimed';
      title.textContent = `${scenario.title} · ${MODE_NAME[setup.mode]} · ${round}`;
      const w = Math.min(state.wave, scenario.waves.length - 1);
      wave.textContent = `Wave ${w + 1}/${scenario.waves.length} · ${scenario.waves[w].label}`;
      score.textContent = `${formatPoints(state.score)} pts`;
      left.textContent = state.phase === 'falling' ? `${state.budget - state.dropped} tiles left` : '';
    },
  };
}

/** The architecture so far, lane by lane. */
export function designPanel(content: Content, mode: Mode): { el: HTMLElement; update(state: GameState): void } {
  const lists = LANES.map(() => h('ul', {}));
  const el = h(
    'aside',
    { class: 'design', 'aria-label': 'Your design' },
    h('h2', {}, 'Your design'),
    ...LANES.map((lane, i) => h('div', { class: `design-lane lane-${lane}` }, h('h3', {}, icon(lane), LANE_LABEL[lane]), lists[i])),
  );
  return {
    el,
    update(state) {
      LANES.forEach((lane, i) => {
        const items = state.design
          .filter((id) => laneOf(content, id) === lane)
          .map((id) => {
            const face = tileFace({ uid: 0, concept: id, from: mode === 'any' ? null : mode }, mode, content);
            return h('li', {}, face.small === null ? conceptName(content, id) : `${face.big} · ${conceptName(content, id)}`);
          });
        lists[i].replaceChildren(...(items.length > 0 ? items : [h('li', { class: 'muted' }, 'Nothing yet')]));
      });
    },
  };
}

export function interviewerCard(scenario: ScenarioContent, wave: number, onContinue: () => void): HTMLElement {
  const w = scenario.waves[wave];
  const button = h('button', { class: 'primary', onclick: onContinue }, wave === 0 ? 'Start' : 'Continue');
  const card = h(
    'div',
    { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'card-title' },
    h('p', { class: 'eyebrow' }, `Wave ${wave + 1} of ${scenario.waves.length} · ${w.label}`),
    wave === 0 ? h('p', { class: 'brief' }, scenario.brief) : null,
    h('h2', { id: 'card-title', class: 'interviewer' }, `“${w.interviewer}”`),
    h('p', { class: 'muted key-hint' }, 'Press Enter or Space to go on.'),
    button,
  );
  queueMicrotask(() => button.focus());
  return h('div', { class: 'overlay' }, card);
}

export function pauseCard(onResume: () => void, onQuit: () => void): HTMLElement {
  const resume = h('button', { class: 'primary', onclick: onResume }, 'Resume');
  queueMicrotask(() => resume.focus());
  return h(
    'div',
    { class: 'overlay' },
    h('div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused' }, h('h2', {}, 'Paused'), resume, h('button', { onclick: onQuit }, 'Quit to start')),
  );
}

export interface DebriefOptions {
  content: Content;
  scenario: ScenarioContent;
  setup: RoundSetup;
  state: GameState;
  result: Result;
  outageLane: Lane | null;
  best: number;
  newBest: boolean;
  streak: number | null;
  shareText: string;
  onShare(): Promise<string>;
  onAgain(): void;
  onHome(): void;
}

function serviceLinks(content: Content, id: string, mode: Mode): HTMLElement {
  const c = content.concepts.get(id);
  if (!c) return h('span', {});
  const clouds = mode === 'any' ? CLOUDS : [mode];
  return h(
    'span',
    { class: 'services' },
    ...clouds.map((cloud) => {
      const m = c.clouds[cloud];
      const prefix = mode === 'any' ? `${CLOUD_LABEL[cloud]}: ` : '';
      if ('none' in m) return h('span', { class: 'svc' }, prefix, m.none);
      return h(
        'span',
        { class: 'svc' },
        prefix,
        h('a', { href: m.docs, target: '_blank', rel: 'noopener' }, m.name),
        h('span', { class: 'muted' }, ` (docs checked ${shortDate(m.checked)})`),
        m.note ? h('span', { class: 'note' }, ` ${m.note}`) : null,
      );
    }),
  );
}

export function debrief(o: DebriefOptions): HTMLElement {
  const ctx = { content: o.content, scenario: o.scenario, mode: o.setup.mode };
  const grades = waveGrades(o.state.waves, o.scenario.waves.length);
  const status = h('span', { class: 'share-status', role: 'status' });
  const placed = [...o.state.design, ...o.state.lanes.flat().filter((c) => c.kind === 'locked').map((c) => c.tile.concept)];

  const decisions = o.scenario.waves.map((w, wi) => {
    const rows = o.state.log.filter((d) => d.wave === wi);
    if (rows.length === 0) return null;
    return h(
      'section',
      { class: 'wave-log' },
      h('h3', {}, `Wave ${wi + 1}: ${w.label} ${GRADE_MARK[grades[wi]]}`),
      h(
        'ol',
        {},
        ...rows.map((d) => {
          const face = tileFace(d.tile, o.setup.mode, o.content);
          const did = d.lane === null ? 'Binned' : `Dropped in ${LANE_LABEL[d.lane]}`;
          return h(
            'li',
            { class: d.correct ? 'right' : 'wrong' },
            icon(d.correct ? 'check' : 'debt', `icon mark ${d.correct ? 'ok' : 'bad'}`),
            h('span', { class: 'what' }, face.small === null ? face.big : `${face.big} · ${face.small}`),
            h('span', { class: 'did' }, `${did}. ${d.correct ? 'Right' : `Right answer: ${rightAnswer(d, o.content)}`}.`),
            h('span', { class: 'why' }, feedback(d, ctx)),
          );
        }),
      ),
    );
  });

  return h(
    'section',
    { class: 'debrief' },
    h('p', { class: 'eyebrow' }, `${o.scenario.title} · ${MODE_NAME[o.setup.mode]} · ${o.setup.kind === 'daily' ? `Daily #${o.setup.day}` : 'Practice'}`),
    h('h1', {}, resultHeadline(o.result, o.outageLane)),
    h(
      'p',
      { class: 'score-line' },
      h('span', { class: 'big-score' }, `${formatPoints(o.state.score)} pts`),
      h('span', { class: 'grades', role: 'img', 'aria-label': grades.map((g, i) => `wave ${i + 1} ${GRADE_WORDS[g]}`).join(', ') }, grades.map((g) => GRADE_MARK[g]).join('')),
    ),
    h(
      'p',
      { class: 'muted' },
      o.newBest ? 'A new best for this scenario and cloud.' : `Best for this scenario and cloud: ${formatPoints(o.best)} pts.`,
      o.streak !== null ? ` Daily streak: ${o.streak}.` : '',
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          class: 'primary',
          onclick: async () => {
            status.textContent = await o.onShare();
          },
        },
        'Share result',
      ),
      status,
      h('button', { onclick: o.onAgain }, o.setup.kind === 'daily' ? 'Practise this scenario' : 'Play again'),
      h('button', { onclick: o.onHome }, 'Change cloud or scenario'),
    ),
    h('pre', { class: 'share-text' }, o.shareText),
    h('h2', {}, 'Your final design'),
    h(
      'div',
      { class: 'final-design' },
      ...LANES.map((lane) => {
        const ids = placed.filter((id) => laneOf(o.content, id) === lane);
        return h(
          'div',
          { class: `design-lane lane-${lane}` },
          h('h3', {}, icon(lane), LANE_LABEL[lane]),
          h(
            'ul',
            {},
            ...(ids.length > 0
              ? ids.map((id) => h('li', {}, h('strong', {}, conceptName(o.content, id)), ' ', serviceLinks(o.content, id, o.setup.mode)))
              : [h('li', { class: 'muted' }, 'Nothing')]),
          ),
        );
      }),
    ),
    h('h2', {}, 'Every decision'),
    ...decisions,
    h('h2', {}, 'What an interviewer would ask next'),
    h('ul', { class: 'ask-next' }, ...o.scenario.askNext.map((q) => h('li', {}, q))),
  );
}

/** Every tile in every mode at phone size, to check that nothing overflows: ?gallery. Not linked from the game. */
export function gallery(content: Content): HTMLElement {
  const ids = [...content.concepts.keys(), ...content.jokes.map((j) => j.id)];
  return h(
    'section',
    { class: 'gallery' },
    h('h1', {}, 'Tile gallery'),
    ...MODES.map((mode) =>
      h(
        'div',
        { class: 'gallery-grid', 'data-mode': mode },
        h('h2', {}, MODE_NAME[mode]),
        ...ids.map((id) =>
          h('div', { class: 'gallery-slot' }, tileEl({ uid: 0, concept: id, from: mode === 'any' ? null : mode }, mode, content, 'falling')),
        ),
      ),
    ),
  );
}
