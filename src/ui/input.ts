import type { Action } from '../engine/engine';
import { LANES, type Lane } from '../engine/types';

/** ←/→ or A/D move, ↓ falls a row, Space drops, ↑ or B bins, P or Esc pauses. */
export function keyAction(key: string): Action | 'pause' | null {
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case 'ArrowLeft':
    case 'a':
      return { type: 'left' };
    case 'ArrowRight':
    case 'd':
      return { type: 'right' };
    case 'ArrowDown':
      return { type: 'tick' };
    case ' ':
      return { type: 'drop' };
    case 'ArrowUp':
    case 'b':
      return { type: 'bin' };
    case 'p':
    case 'Escape':
      return 'pause';
    default:
      return null;
  }
}

const FIELDS = new Set(['SELECT', 'INPUT', 'TEXTAREA']);
const CONTROLS = new Set(['BUTTON', 'A', 'SUMMARY']);

export interface Focus {
  /** One of the in-play buttons: Left, Bin, Drop, Right or Pause. */
  gameControl: boolean;
  /** Reached with the keyboard, not clicked or tapped. */
  keyboardFocus: boolean;
}

/**
 * True when the focused element should handle this key itself: every key in a form field, and Space or Enter on a
 * control. A game control that was clicked keeps focus, so it only takes Space and Enter when it was reached with
 * the keyboard; otherwise Space still drops.
 */
export function ownsKey(tagName: string, key: string, focus: Focus): boolean {
  if (FIELDS.has(tagName)) return true;
  if (!CONTROLS.has(tagName) || (key !== ' ' && key !== 'Enter')) return false;
  return !focus.gameControl || focus.keyboardFocus;
}

const SWIPE_MIN_PX = 40;

/** A mostly vertical swipe of 40 px or more: down drops, up bins. */
export function swipeAction(dx: number, dy: number): 'drop' | 'bin' | null {
  if (Math.abs(dy) < SWIPE_MIN_PX || Math.abs(dy) < Math.abs(dx) * 1.5) return null;
  return dy > 0 ? 'drop' : 'bin';
}

/** Movement in px before a press on a part becomes a drag. */
export const DRAG_START_PX = 8;

export interface DOMRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= DRAG_START_PX;
}

/** The zone whose rect holds the point (edges count), or null. */
export function zoneAt(
  x: number,
  y: number,
  zones: readonly { zone: Lane; rect: DOMRectLike }[],
): Lane | null {
  const hit = zones.find(({ rect }) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
  return hit ? hit.zone : null;
}

export function dragEnd(zone: Lane | null): { type: 'place'; zone: Lane } | { type: 'cancel' } {
  return zone ? { type: 'place', zone } : { type: 'cancel' };
}

/** With a part picked up: arrows move between zones (clamped), Enter or Space places, Esc cancels. */
export function zoneKey(key: string, index: number): { move: number } | 'place' | 'cancel' | null {
  const last = LANES.length - 1;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return { move: Math.min(index + 1, last) };
    case 'ArrowLeft':
    case 'ArrowUp':
      return { move: Math.max(index - 1, 0) };
    case 'Enter':
    case ' ':
      return 'place';
    case 'Escape':
      return 'cancel';
    default:
      return null;
  }
}

/** P always pauses; Esc pauses only when nothing is picked up (otherwise it cancels the pick-up). */
export function roundKey(key: string, pickedUp: boolean): 'pause' | null {
  if (key === 'p' || key === 'P') return 'pause';
  return key === 'Escape' && !pickedUp ? 'pause' : null;
}
