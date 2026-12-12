import { USERS, type Content, type ScenarioContent } from '../content/model';
import { placedConcepts, type GameState } from '../engine/game';
import { LANES, type Lane, type Mode, type Tile } from '../engine/types';
import { arrowKey, routeArrows, visibleArrows, type Rect } from './arrows';
import { h, svg } from './dom';
import { icon } from './icons';
import { dragEnd, isDrag, zoneAt, zoneKey } from './input';
import { ZONE_LABEL, laneOf, tileFace } from './text';

export interface BoardHandlers {
  place(uid: number, zone: Lane): void;
  announce(text: string): void;
}

/** A part drawn like a box on an architecture diagram: a button in the tray, a box on the board or in the gallery. */
export function partEl(tile: Tile, mode: Mode, content: Content, state: 'tray' | 'placed' | 'gallery'): HTMLElement {
  const face = tileFace(tile, mode, content);
  const body = [h('span', { class: 'big' }, face.big), face.small === null ? null : h('span', { class: 'small' }, face.small)];
  if (state === 'tray') {
    return h('button', { class: 'part', type: 'button', 'data-uid': tile.uid, 'aria-pressed': 'false' }, ...body);
  }
  // Spans, not divs: a placed part sits inside its zone's button.
  if (state === 'gallery') return h('span', { class: 'part' }, ...body);
  return h('span', { class: `part part-placed zone-${laneOf(content, tile.concept)}`, 'data-concept': tile.concept }, ...body);
}

function faceText(tile: Tile, mode: Mode, content: Content): string {
  const face = tileFace(tile, mode, content);
  return face.small === null ? face.big : `${face.big}, ${face.small}`;
}

interface Drag {
  uid: number;
  pointer: number;
  part: HTMLElement;
  /** The copy that follows the pointer. */
  copy: HTMLElement;
  /** Where the part was grabbed, from its top left corner. */
  grab: { x: number; y: number };
  over: Lane | null;
}

let boards = 0;

/**
 * The Users box and the four zones, the wave's tray of parts under them, and the arrows between the parts placed.
 * A part goes in three ways: dragged onto a zone; tapped, then a zone tapped; or picked up with Enter or Space, moved
 * between zones with the arrow keys and placed with Enter. Without handlers the board is read-only and has no tray.
 */
export class DesignBoard {
  readonly el: HTMLElement;
  private readonly board: HTMLElement;
  private readonly users: HTMLElement;
  private readonly zones: HTMLElement[];
  private readonly zoneParts = new Map<Lane, HTMLElement>();
  private readonly tray: HTMLElement | null;
  /** Under the lines: each line again, wider and in the board's colour, so a line reads clearly where it crosses. */
  private readonly halos: SVGGElement;
  private readonly arrows: SVGGElement;
  private readonly markerId = `arrowhead-${++boards}`;
  private readonly trayParts = new Map<number, HTMLButtonElement>();
  private readonly placedParts = new Map<string, HTMLElement>();
  private readonly resize: ResizeObserver;
  private state: GameState | null = null;
  /** The part picked up by a tap or a key, waiting for a zone. */
  private held: number | null = null;
  private press: { uid: number; pointer: number; x: number; y: number } | null = null;
  private drag: Drag | null = null;
  /** A drag just ended, so the click that follows it isn't a tap. */
  private dragged = false;
  /** The round is over: the tray stays on show but no longer reacts. */
  private stopped = false;
  private frame = 0;

  constructor(
    private readonly content: Content,
    private readonly scenario: ScenarioContent,
    private readonly mode: Mode,
    private readonly handlers: BoardHandlers | null,
  ) {
    this.users = h('div', { class: 'users', 'data-concept': USERS }, 'Users');
    this.zones = LANES.map((lane, i) => {
      const parts = h('span', { class: 'zone-parts' });
      this.zoneParts.set(lane, parts);
      const head = h('span', { class: 'zone-head' }, icon(lane), ZONE_LABEL[lane]);
      if (!handlers) return h('div', { class: `zone zone-${lane}`, 'data-zone': lane, role: 'group', 'aria-label': ZONE_LABEL[lane] }, head, parts);
      return h(
        'button',
        {
          class: `zone zone-${lane}`,
          type: 'button',
          'data-zone': lane,
          'aria-label': `Place in ${ZONE_LABEL[lane]}`,
          disabled: true,
          onclick: (e: Event) => this.placeHeld(lane, (e as MouseEvent).detail === 0),
          onkeydown: (e: Event) => this.zoneKeydown(e as KeyboardEvent, i),
        },
        head,
        parts,
      );
    });
    this.halos = svg('g', { class: 'halos' });
    this.arrows = svg('g');
    const marker = svg(
      'marker',
      { id: this.markerId, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      svg('path', { d: 'M0 0L10 5L0 10z' }),
    );
    const layer = svg('svg', { class: 'arrows', 'aria-hidden': 'true' }, svg('defs', {}, marker), this.halos, this.arrows);
    this.board = h('div', { class: 'board' }, this.users, ...this.zones);
    this.board.append(layer);
    this.tray = handlers ? h('div', { class: 'tray', role: 'group', 'aria-label': 'Parts for this wave' }) : null;
    this.el = h('div', { class: 'design-board' }, this.board, this.tray);
    this.resize = new ResizeObserver(() => this.drawSoon());
    this.resize.observe(this.board);
  }

  /** A part is picked up or being dragged. */
  get pickedUp(): boolean {
    return this.held !== null || this.drag !== null;
  }

  /** The zones, the tray, then the arrows on the next frame. */
  render(state: GameState): void {
    const prev = this.state;
    this.state = state;
    if (prev && prev.tray === state.tray && prev.placed === state.placed) return;

    const inTray = new Set(state.tray.map((t) => t.uid));
    for (const [uid, el] of this.trayParts) {
      if (inTray.has(uid)) continue;
      el.remove();
      this.trayParts.delete(uid);
    }
    if (this.held !== null && !inTray.has(this.held)) this.setHeld(null);
    if (this.drag && !inTray.has(this.drag.uid)) this.endDrag(null);
    // Within a wave parts only leave the tray, so appending new ones keeps the order without moving the focused one.
    for (const tile of state.tray) {
      if (this.trayParts.has(tile.uid) || !this.tray) continue;
      const el = partEl(tile, this.mode, this.content, 'tray') as HTMLButtonElement;
      this.listen(el, tile);
      this.trayParts.set(tile.uid, el);
      this.tray.append(el);
    }

    for (const p of state.placed) {
      if (this.placedParts.has(p.tile.concept)) continue;
      const el = partEl(p.tile, this.mode, this.content, 'placed');
      this.placedParts.set(p.tile.concept, el);
      this.zoneParts.get(p.zone)!.append(el);
    }
    this.drawSoon();
  }

  /** Shakes a part that went back to the tray. */
  bounce(uid: number): void {
    const el = this.trayParts.get(uid);
    if (!el) return;
    el.classList.remove('bounce');
    void el.offsetWidth;
    el.classList.add('bounce');
  }

  /**
   * Puts a picked-up or dragged part back in the tray, with focus on it. Silent when the round pauses or ends, which
   * announce themselves.
   */
  cancel({ silent = false }: { silent?: boolean } = {}): void {
    if (this.drag) {
      this.endDrag(null);
      return;
    }
    if (this.held === null) return;
    // A pause or the end of the round doesn't scroll the page to the tray.
    this.trayParts.get(this.held)?.focus({ preventScroll: silent });
    this.setHeld(null);
    if (!silent) this.handlers?.announce('Put back in the tray.');
  }

  /** The round is over: puts back anything picked up, silently, and the tray no longer reacts to taps or drags. */
  stop(): void {
    this.cancel({ silent: true });
    this.stopped = true;
    // A press still held as the round ends can't become a drag afterwards.
    this.press = null;
    for (const el of this.trayParts.values()) el.setAttribute('aria-disabled', 'true');
  }

  /** Focus on the first part in the tray: for a keyboard player starting a wave, or after a part leaves the tray. */
  focusPart(preventScroll = false): void {
    this.tray?.querySelector('button')?.focus({ preventScroll });
  }

  destroy(): void {
    this.resize.disconnect();
    cancelAnimationFrame(this.frame);
    this.drag?.copy.remove();
    this.drag = null;
  }

  private setHeld(uid: number | null): void {
    this.held = uid;
    for (const [u, el] of this.trayParts) el.setAttribute('aria-pressed', String(u === uid));
    for (const z of this.zones) if (z instanceof HTMLButtonElement) z.disabled = uid === null;
    this.el.classList.toggle('holding', uid !== null);
  }

  private pickUp(tile: Tile, byKeyboard: boolean): void {
    if (this.held === tile.uid) {
      this.setHeld(null);
      this.handlers?.announce('Put back in the tray.');
      return;
    }
    this.setHeld(tile.uid);
    this.handlers?.announce(`Picked up ${faceText(tile, this.mode, this.content)}. Choose a zone.`);
    if (byKeyboard) this.zones[0].focus();
  }

  /**
   * Places the picked-up part. Focus goes back to the tray, before the zones are disabled under it: to the same part
   * if it bounced, else the first part. A tap or click doesn't scroll the page to it.
   */
  private placeHeld(zone: Lane, byKeyboard: boolean): void {
    const uid = this.held;
    if (uid === null || !this.handlers) return;
    const part = this.trayParts.get(uid);
    part?.focus({ preventScroll: !byKeyboard });
    this.setHeld(null);
    this.handlers.place(uid, zone);
    if (!part?.isConnected) this.focusPart(!byKeyboard);
  }

  private zoneKeydown(e: KeyboardEvent, index: number): void {
    if (this.held === null || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = zoneKey(e.key, index);
    // Enter and Space click the zone, which places the part; Esc goes to cancel() through the round's key handler.
    if (k === null || typeof k === 'string') return;
    e.preventDefault();
    this.zones[k.move].focus();
  }

  private listen(part: HTMLButtonElement, tile: Tile): void {
    part.addEventListener('click', (e) => {
      if (this.stopped) return;
      if (e.detail > 0 && this.dragged) {
        this.dragged = false;
        return;
      }
      this.pickUp(tile, e.detail === 0);
    });
    part.addEventListener('pointerdown', (e) => {
      this.dragged = false;
      if (this.stopped || !e.isPrimary || e.button !== 0) return;
      this.press = { uid: tile.uid, pointer: e.pointerId, x: e.clientX, y: e.clientY };
      // Captured from the start, so a fast flick off the part's edge still becomes a drag, and the release is heard.
      part.setPointerCapture(e.pointerId);
    });
    part.addEventListener('pointermove', (e) => {
      const p = this.press;
      if (!p || p.pointer !== e.pointerId || p.uid !== tile.uid) return;
      if (!this.drag) {
        // The press ended somewhere this part didn't hear about.
        if (e.buttons === 0) {
          this.press = null;
          return;
        }
        if (!isDrag(e.clientX - p.x, e.clientY - p.y)) return;
        this.startDrag(part, p);
      }
      this.moveDrag(e.clientX, e.clientY);
    });
    part.addEventListener('pointerup', (e) => {
      if (this.press?.pointer !== e.pointerId) return;
      this.press = null;
      if (this.drag) this.endDrag(zoneAt(e.clientX, e.clientY, this.zoneRects()));
    });
    part.addEventListener('pointercancel', (e) => {
      if (this.press?.pointer !== e.pointerId) return;
      this.press = null;
      if (this.drag) this.endDrag(null);
    });
    // The part lost the pointer without a pointerup or pointercancel (the browser took it back): the drag goes back.
    part.addEventListener('lostpointercapture', (e) => {
      if (this.press?.pointer === e.pointerId) this.press = null;
      if (this.drag?.pointer === e.pointerId && this.drag.part === part) this.endDrag(null);
    });
  }

  private zoneRects() {
    return this.zones.map((z, i) => ({ zone: LANES[i], rect: z.getBoundingClientRect() }));
  }

  private startDrag(part: HTMLElement, p: { uid: number; pointer: number; x: number; y: number }): void {
    if (this.held !== null) this.setHeld(null);
    const r = part.getBoundingClientRect();
    const copy = part.cloneNode(true) as HTMLElement;
    copy.className = 'part drag-copy';
    copy.removeAttribute('data-uid');
    copy.setAttribute('aria-hidden', 'true');
    copy.style.width = `${r.width}px`;
    copy.style.height = `${r.height}px`;
    document.body.append(copy);
    part.classList.add('dragging');
    this.el.classList.add('holding');
    this.drag = { uid: p.uid, pointer: p.pointer, part, copy, grab: { x: p.x - r.left, y: p.y - r.top }, over: null };
  }

  private moveDrag(x: number, y: number): void {
    const d = this.drag!;
    d.copy.style.transform = `translate(${x - d.grab.x}px, ${y - d.grab.y}px)`;
    const over = zoneAt(x, y, this.zoneRects());
    if (over === d.over) return;
    d.over = over;
    this.zones.forEach((z, i) => z.classList.toggle('over', LANES[i] === over));
  }

  /** Ends a drag: placed on the zone under the pointer, or back to the tray when there is none. */
  private endDrag(zone: Lane | null): void {
    const d = this.drag!;
    this.drag = null;
    // The press ends with the drag, so moving the still-held pointer can't start another.
    this.press = null;
    this.dragged = true;
    d.copy.remove();
    d.part.classList.remove('dragging');
    if (d.part.hasPointerCapture(d.pointer)) d.part.releasePointerCapture(d.pointer);
    for (const z of this.zones) z.classList.remove('over');
    this.el.classList.toggle('holding', this.held !== null);
    const end = dragEnd(zone);
    if (end.type !== 'place') return;
    const hadFocus = document.activeElement === d.part;
    this.handlers?.place(d.uid, end.zone);
    // As after a tap: focus stays in the tray rather than dropping to the page.
    if (hadFocus && !d.part.isConnected) this.focusPart(true);
  }

  private drawSoon(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => this.drawArrows());
  }

  /**
   * Measures the Users box, each placed part and each zone's label against the board, routes the arrows between the
   * boxes around every other box, and draws them.
   */
  private drawArrows(): void {
    this.frame = 0;
    if (!this.state) return;
    const box = this.board.getBoundingClientRect();
    const left = box.left + this.board.clientLeft;
    const top = box.top + this.board.clientTop;
    const rect = (el: Element | Range): Rect => {
      const r = el.getBoundingClientRect();
      return { x: r.left - left, y: r.top - top, w: r.width, h: r.height };
    };
    // A zone's label as drawn, its icon and words, not the whole width of its head.
    const label = (head: Element): Rect => {
      const range = document.createRange();
      range.selectNodeContents(head);
      return rect(range);
    };
    const boxes = new Map<string, Rect>([[USERS, rect(this.users)]]);
    for (const [id, el] of this.placedParts) boxes.set(id, rect(el));
    const labels = this.zones.map((z) => label(z.querySelector('.zone-head')!));
    const bounds = { x: 0, y: 0, w: this.board.clientWidth, h: this.board.clientHeight };
    const arrows = visibleArrows(this.scenario, placedConcepts(this.state));
    const routes = routeArrows(boxes, arrows, bounds, labels);
    const drawn = arrows.flatMap((a) => {
      const d = routes.get(arrowKey(a));
      return d === undefined ? [] : [{ key: arrowKey(a), d }];
    });
    this.halos.replaceChildren(...drawn.map(({ d }) => svg('path', { d })));
    this.arrows.replaceChildren(
      ...drawn.map(({ key, d }) => svg('path', { d, 'data-arrow': key, 'marker-end': `url(#${this.markerId})` })),
    );
  }
}
