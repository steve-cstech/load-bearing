/** Small line icons, drawn for this game. 16 × 16, stroked in the current colour. */
const svg = (body: string) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  /** Edge: traffic arriving through a door. */
  edge: svg('<path d="M2 8h7"/><path d="M6.5 5.5 9 8l-2.5 2.5"/><path d="M11 2.5h2.5v11H11"/>'),
  /** Services: a box of code. */
  services: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m6 6.5-1.5 1.5L6 9.5"/><path d="m10 6.5 1.5 1.5L10 9.5"/>'),
  /** Data: a cylinder. */
  data: svg('<ellipse cx="8" cy="3.8" rx="5" ry="1.8"/><path d="M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8"/><path d="M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8"/>'),
  /** Async: messages waiting in line. */
  async: svg('<rect x="1.5" y="5" width="3.5" height="6" rx="0.8"/><rect x="6.25" y="5" width="3.5" height="6" rx="0.8"/><path d="M11.5 8H15"/><path d="m13.5 6.5 1.5 1.5-1.5 1.5"/>'),
  check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
  debt: svg('<path d="M8 3.5v5.5"/><path d="M8 12h.01"/>'),
  bin: svg('<path d="M3 4.5h10"/><path d="M6.5 4.5V3h3v1.5"/><path d="M4.5 4.5 5.3 13h5.4l.8-8.5"/>'),
  drop: svg('<path d="M8 2.5v9"/><path d="m4.5 8 3.5 3.5L11.5 8"/><path d="M3.5 13.5h9"/>'),
  pause: svg('<path d="M6 3.5v9"/><path d="M10 3.5v9"/>'),
  left: svg('<path d="m9.5 3.5-4.5 4.5 4.5 4.5"/>'),
  right: svg('<path d="m6.5 3.5 4.5 4.5-4.5 4.5"/>'),
} as const;

export type IconName = keyof typeof ICONS;

/** One of the icons above, inline. Takes a name, never markup, so only these fixed strings are ever parsed. */
export function icon(name: IconName, className = 'icon'): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = ICONS[name];
  return span;
}
