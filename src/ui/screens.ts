import { USERS, type Content, type ScenarioContent } from '../content/model';
import { WAVE_MS, placedConcepts, type GameState, type Placement, type Result } from '../engine/game';
import { formatPoints, waveGrades, type Grade } from '../engine/scoring';
import { isNeedMet } from '../engine/tray';
import { CLOUDS, LANES, type Mode } from '../engine/types';
import { visibleArrows } from './arrows';
import { partEl } from './board';
import { h } from './dom';
import { icon } from './icons';
import type { RoundSetup } from './round';
import { CLOUD_LABEL, MODE_NAME, ZONE_LABEL, conceptName, feedback, resultHeadline, rightAnswer, tileFace } from './text';

const MODES: Mode[] = ['aws', 'azure', 'gcp', 'any'];
const GRADE_MARK: Record<Grade, string> = { clean: '🟩', some: '🟨', heavy: '🟥', boom: '💥', none: '⬜' };
const GRADE_WORDS: Record<Grade, string> = { clean: 'clean', some: '1 or 2 mistakes', heavy: '3 or more mistakes', boom: 'out of time', none: 'not reached' };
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
      'Practise system design interviews by building the architecture. Each wave the interviewer raises the stakes and hands you a tray of parts: put the ones the design needs in the right zone, and leave the rest.',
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
        h('p', {}, h('label', { class: 'check' }, untimed, ' No timer: take as long as you like on each wave')),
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
      h('li', {}, 'Users on the left, then four zones: Edge (traffic in), Services (your code), Data (storage) and Async (messages and events).'),
      h('li', {}, 'Put each part this wave needs in its zone. The wave clears when the last one is in, and arrows show how the parts connect.'),
      h('li', {}, 'Leave the rest in the tray: overkill, the wrong tool, another cloud’s service, or a second copy.'),
      h('li', {}, 'A part in the wrong place goes back to the tray and counts as a mistake. A wave with none earns a bonus.'),
      h('li', {}, 'Each wave has a minute. If time runs out, the round ends.'),
      h('li', {}, 'Mouse or touch: drag a part into a zone, or tap a part and then a zone.'),
      h('li', {}, 'Keys: Tab to a part, Enter or Space to pick it up, arrow keys to choose a zone, Enter to place it, Esc to put it back, P to pause.'),
    ),
  );
}

/** 0:42 */
function clock(ms: number): string {
  const secs = Math.ceil(ms / 1000);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

export function hud(): { el: HTMLElement; update(state: GameState, scenario: ScenarioContent, setup: RoundSetup): void; pause: HTMLButtonElement } {
  const title = h('span', { class: 'hud-title' });
  const wave = h('span', { class: 'hud-wave' });
  const score = h('span', { class: 'hud-score' });
  const placed = h('span', { class: 'hud-placed' });
  const time = h('span', { class: 'hud-time' });
  const pause = h('button', { class: 'icon-button', 'aria-label': 'Pause' }, icon('pause'));
  return {
    el: h('div', { class: 'hud' }, title, wave, score, placed, time, pause),
    pause,
    update(state, scenario, setup) {
      const round = setup.kind === 'daily' ? `Daily #${setup.day}` : setup.timed ? 'Practice' : 'Practice, no timer';
      title.textContent = `${scenario.title} · ${MODE_NAME[setup.mode]} · ${round}`;
      const w = Math.min(state.wave, scenario.waves.length - 1);
      wave.textContent = `Wave ${w + 1}/${scenario.waves.length} · ${scenario.waves[w].label}`;
      score.textContent = `${formatPoints(state.score)} pts`;
      const needs = state.scenario.waves[w].needs;
      const on = new Set(placedConcepts(state));
      placed.textContent = `Placed ${needs.filter((n) => isNeedMet(n, on)).length} of ${needs.length}`;
      // Between waves, the time the next wave will have.
      const left = state.phase === 'between' ? WAVE_MS : (state.timeLeft ?? WAVE_MS);
      time.textContent = setup.timed ? clock(left) : '';
      time.classList.toggle('low', setup.timed && left <= 10_000);
    },
  };
}

/** The architecture so far, zone by zone, then the arrows between the parts as text. */
export function designPanel(content: Content, scenario: ScenarioContent, mode: Mode): { el: HTMLElement; update(state: GameState): void } {
  const lists = LANES.map(() => h('ul', {}));
  const arrows = h('ul', { class: 'design-arrows' });
  const el = h(
    'aside',
    { class: 'design', 'aria-label': 'Your design' },
    h('h2', {}, 'Your design'),
    ...LANES.map((lane, i) => h('div', { class: `design-zone zone-${lane}` }, h('h3', {}, icon(lane), ZONE_LABEL[lane]), lists[i])),
    h('div', { class: 'design-zone' }, h('h3', {}, 'Arrows'), arrows),
  );
  let shown: readonly Placement[] | null = null;
  return {
    el,
    update(state) {
      if (state.placed === shown) return;
      shown = state.placed;
      LANES.forEach((lane, i) => {
        const items = state.placed
          .filter((p) => p.zone === lane)
          .map((p) => {
            const face = tileFace(p.tile, mode, content);
            const name = conceptName(content, p.tile.concept);
            return h('li', {}, face.small === null ? name : `${face.big} · ${name}`);
          });
        lists[i].replaceChildren(...(items.length > 0 ? items : [h('li', { class: 'muted' }, 'Nothing yet')]));
      });
      // Arrows name each part as its box does: the cloud's short name, or the concept where there is none.
      const names = new Map([[USERS, 'Users'], ...state.placed.map((p): [string, string] => [p.tile.concept, tileFace(p.tile, mode, content).big])]);
      const lines = visibleArrows(scenario, placedConcepts(state)).map((a) => h('li', {}, `${names.get(a.from)} → ${names.get(a.to)}`));
      arrows.replaceChildren(...(lines.length > 0 ? lines : [h('li', { class: 'muted' }, 'None yet')]));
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
  const placed = o.state.placed;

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
          const did = d.zone === null ? 'Left in the tray' : `Placed in ${ZONE_LABEL[d.zone]}`;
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
    h('h1', {}, resultHeadline(o.result, o.state.wave)),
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
        const ids = placed.filter((p) => p.zone === lane).map((p) => p.tile.concept);
        return h(
          'div',
          { class: `design-zone zone-${lane}` },
          h('h3', {}, icon(lane), ZONE_LABEL[lane]),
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

/** Every part in every mode at phone size, to check that nothing overflows: ?gallery. Not linked from the game. */
export function gallery(content: Content): HTMLElement {
  const ids = [...content.concepts.keys(), ...content.jokes.map((j) => j.id)];
  return h(
    'section',
    { class: 'gallery' },
    h('h1', {}, 'Part gallery'),
    ...MODES.map((mode) =>
      h(
        'div',
        { class: 'gallery-grid', 'data-mode': mode },
        h('h2', {}, MODE_NAME[mode]),
        ...ids.map((id) =>
          h('div', { class: 'gallery-slot' }, partEl({ uid: 0, concept: id, from: mode === 'any' ? null : mode }, mode, content, 'gallery')),
        ),
      ),
    ),
  );
}
