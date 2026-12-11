import type { Action } from '../engine/engine';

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

/** True when the focused element should handle this key itself: every key in a form field, Space and Enter on a control. */
export function ownsKey(tagName: string, key: string): boolean {
  if (FIELDS.has(tagName)) return true;
  return CONTROLS.has(tagName) && (key === ' ' || key === 'Enter');
}

const SWIPE_MIN_PX = 40;

/** A mostly vertical swipe of 40 px or more: down drops, up bins. */
export function swipeAction(dx: number, dy: number): 'drop' | 'bin' | null {
  if (Math.abs(dy) < SWIPE_MIN_PX || Math.abs(dy) < Math.abs(dx) * 1.5) return null;
  return dy > 0 ? 'drop' : 'bin';
}
