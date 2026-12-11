// The one right-click menu of the window (decision 1A), kept outside React state so a
// right-click never renders the window: the document listener (useCopyMenuListener, App)
// puts what was clicked here, and the outlet of the theme scope it belongs to draws it
// (CopyMenuOutlet: each connection tab's EnvironmentThemeScope has one, App the last).

import { useSyncExternalStore } from 'react';
import type { ResolvedTarget } from './copyTargets';

export interface OpenMenu {
  target: ResolvedTarget;
  x: number;
  y: number;
  /** The theme scope the click fell in; null: the window's own. */
  scope: Element | null;
  /** Changes at each right-click, so the menu opens anew. */
  at: number;
}

export interface Bubble {
  x: number;
  y: number;
  said: string;
  at: number;
}

let menu: OpenMenu | null = null;
let bubble: Bubble | null = null;
let point = { x: 0, y: 0 };
const listeners = new Set<() => void>();
const scopes = new Set<Element>();

const emit = (): void => listeners.forEach((l) => l());
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useOpenMenu(): OpenMenu | null {
  return useSyncExternalStore(subscribe, () => menu);
}

export function useBubble(): Bubble | null {
  return useSyncExternalStore(subscribe, () => bubble);
}

/** Where the last right-click was: the bubble of a copy made from another menu (Sidebar, tabs) goes there. */
export function notePoint(x: number, y: number): void {
  point = { x, y };
}

export function lastPoint(): { x: number; y: number } {
  return point;
}

export function addScope(el: Element): () => void {
  scopes.add(el);
  return () => {
    scopes.delete(el);
  };
}

/** The innermost theme scope holding the element. */
function scopeOf(el: Element): Element | null {
  let best: Element | null = null;
  for (const s of scopes) {
    if (s.contains(el) && (!best || best.contains(s))) best = s;
  }
  return best;
}

export function openCopyMenu(target: ResolvedTarget, x: number, y: number, from: Element): void {
  menu = { target, x, y, scope: scopeOf(from), at: Date.now() };
  emit();
}

export function closeCopyMenu(): void {
  if (!menu) return;
  menu = null;
  emit();
}

let bubbleTimer: number | undefined;

/** "Copied as UPPERCASE" at the pointer, for 1.4 s (decision 9A, as the JSON body's). */
export function showBubble(said: string, at?: { x: number; y: number }): void {
  const p = at ?? point;
  window.clearTimeout(bubbleTimer);
  bubble = { x: p.x, y: p.y, said, at: Date.now() };
  emit();
  bubbleTimer = window.setTimeout(() => {
    bubble = null;
    emit();
  }, 1400);
}

const LAST_KEY = 'ridestack.copyAs.last';

/** The conversion used last, promoted beside Copy (decision 3A). */
export function lastFormat(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

export function rememberFormat(id: string): void {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    // Without storage, Copy as simply offers nothing beside Copy.
  }
}
