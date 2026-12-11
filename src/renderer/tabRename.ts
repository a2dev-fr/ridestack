// Pure helpers for inline tab renaming (connection tabs in the title bar and SQL query tabs).
// Kept free of React/DOM/Node imports so `node --test` can import them directly.

/**
 * Resolves an inline tab rename: returns the trimmed new title when it is non-empty
 * and differs from `current`, or null when the rename should be ignored.
 */
export function resolveTabRename(draft: string, current: string): string | null {
  const trimmed = draft.trim();
  if (!trimmed || trimmed === current) return null;
  return trimmed;
}

/** Input `size` attribute sized to the current draft within sensible bounds. */
export function renameInputSize(draft: string, min = 8, max = 32): number {
  return Math.min(max, Math.max(min, draft.length + 1));
}

/**
 * What a principal connection tab is called: an explicit custom title if renamed,
 * otherwise "New tab" while idle, else the saved label, reached host/namespace, or "Connecting…".
 */
export function resolveConnectionTabName(
  tab: { customName?: string; connected: boolean; connecting: boolean; namespace: string | null },
  savedLabel: string | undefined,
): string {
  if (tab.customName) return tab.customName;
  if (!tab.connected && !tab.connecting) return 'New tab';
  return savedLabel ?? tab.namespace ?? 'Connecting…';
}
