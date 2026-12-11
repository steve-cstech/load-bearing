import type { Content } from '../content/schema';
import type { Cell, GameState } from '../engine/engine';
import { LANE_HEIGHT, LANES, type Lane, type Mode, type Tile } from '../engine/types';
import { h } from './dom';
import { icon } from './icons';
import { swipeAction } from './input';
import { LANE_LABEL, tileFace } from './text';

export interface BoardHandlers {
  lane(index: number): void;
  drop(): void;
  bin(): void;
}

/** A tile drawn like a box on an architecture diagram. */
export function tileEl(tile: Tile, mode: Mode, content: Content, kind: 'falling' | 'locked' | 'debt', lane?: Lane): HTMLElement {
  const face = tileFace(tile, mode, content);
  const classes = ['tile', `tile-${kind}`, kind === 'locked' && lane ? `lane-${lane}` : ''].filter(Boolean).join(' ');
  return h(
    'div',
    { class: classes },
    kind === 'locked' ? icon('check', 'icon mark') : kind === 'debt' ? icon('debt', 'icon mark') : null,
    h('span', { class: 'big' }, face.big),
    face.small === null ? null : h('span', { class: 'small' }, face.small),
  );
}

/** The four lanes, the falling tile and its landing guide. Locked and debt blocks are keyed by tile, so they slide when they move. */
export class Board {
  readonly el: HTMLElement;
  readonly heads: HTMLElement;
  private readonly field: HTMLElement;
  private readonly ghost: HTMLElement;
  private readonly slot: HTMLElement;
  private cells = new Map<number, HTMLElement>();
  private fallingUid = -1;
  private readonly headCounts: HTMLElement[] = [];

  constructor(
    private readonly content: Content,
    private readonly mode: Mode,
    handlers: BoardHandlers,
  ) {
    this.heads = h(
      'div',
      { class: 'lane-heads' },
      ...LANES.map((lane) => {
        const count = h('span', { class: 'count' }, `0/${LANE_HEIGHT}`);
        this.headCounts.push(count);
        return h('div', { class: `lane-head lane-${lane}` }, icon(lane), h('span', { class: 'name' }, LANE_LABEL[lane]), count);
      }),
    );
    this.field = h(
      'div',
      { class: 'field' },
      ...LANES.map((lane, i) => h('div', { class: `lane lane-${lane}`, style: `--lane:${i}` })),
    );
    this.ghost = h('div', { class: 'ghost', 'aria-hidden': 'true' });
    this.slot = h('div', { class: 'slot falling-slot', 'aria-hidden': 'true' });
    this.field.append(this.ghost, this.slot);
    this.el = h(
      'div',
      { class: 'board', role: 'group', 'aria-label': 'Board: tap a lane to move the tile there, swipe down to drop, swipe up to bin' },
      this.field,
    );
    this.listen(handlers);
  }

  private listen(handlers: BoardHandlers): void {
    let start: { x: number; y: number; id: number } | null = null;
    this.field.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    this.field.addEventListener('pointerup', (e) => {
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      const swipe = swipeAction(dx, dy);
      if (swipe === 'drop') return handlers.drop();
      if (swipe === 'bin') return handlers.bin();
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
        const rect = this.field.getBoundingClientRect();
        handlers.lane(Math.max(0, Math.min(LANES.length - 1, Math.floor(((e.clientX - rect.left) / rect.width) * LANES.length))));
      }
    });
    this.field.addEventListener('pointercancel', () => {
      start = null;
    });
  }

  render(state: GameState): void {
    const seen = new Set<number>();
    state.lanes.forEach((cells: Cell[], li) => {
      this.headCounts[li].textContent = `${cells.length}/${LANE_HEIGHT}`;
      this.headCounts[li].parentElement?.classList.toggle('full', cells.length >= LANE_HEIGHT - 1);
      cells.forEach((cell, k) => {
        seen.add(cell.tile.uid);
        let el = this.cells.get(cell.tile.uid);
        const kind = cell.kind;
        if (!el || el.dataset.kind !== kind) {
          el?.remove();
          el = h('div', { class: 'slot', 'data-kind': kind }, tileEl(cell.tile, this.mode, this.content, kind, LANES[li]));
          this.cells.set(cell.tile.uid, el);
          this.field.append(el);
        }
        el.style.setProperty('--lane', String(li));
        el.style.setProperty('--r', String(LANE_HEIGHT - 1 - k));
      });
    });
    for (const [uid, el] of this.cells) {
      if (!seen.has(uid)) {
        el.remove();
        this.cells.delete(uid);
      }
    }

    const f = state.falling;
    this.slot.hidden = f === null;
    this.ghost.hidden = f === null;
    if (f === null) return;
    if (f.tile.uid !== this.fallingUid) {
      this.fallingUid = f.tile.uid;
      this.slot.classList.add('appearing');
      this.slot.replaceChildren(tileEl(f.tile, this.mode, this.content, 'falling'));
      requestAnimationFrame(() => requestAnimationFrame(() => this.slot.classList.remove('appearing')));
    }
    this.slot.style.setProperty('--lane', String(f.lane));
    this.slot.style.setProperty('--r', String(f.row));
    const height = state.lanes[f.lane].length;
    this.ghost.hidden = height >= LANE_HEIGHT;
    this.ghost.style.setProperty('--lane', String(f.lane));
    this.ghost.style.setProperty('--r', String(LANE_HEIGHT - 1 - height));
  }

  /** A brief highlight on a block that just landed. */
  flash(uid: number): void {
    const el = this.cells.get(uid);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
}
