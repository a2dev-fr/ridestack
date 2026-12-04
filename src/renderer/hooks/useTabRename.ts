import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { renameInputSize, resolveTabRename } from '../tabRename';

interface EditingState {
  id: string;
  original: string;
  draft: string;
}

export interface TabRenameOptions {
  /** Called when the user commits a non-empty, changed title. */
  onCommit: (id: string, title: string) => void;
  /** Returns focus to the tab element after Enter or Escape. */
  onDone?: (id: string) => void;
  /** Whether inline renaming is currently enabled (default: true). */
  enabled?: boolean;
}

export interface TabRenameInputProps {
  ref: React.RefObject<HTMLInputElement | null>;
  'data-tab-rename': string;
  type: 'text';
  value: string;
  size: number;
  'aria-label': string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  onClick: (e: React.MouseEvent<HTMLInputElement>) => void;
  onDoubleClick: (e: React.MouseEvent<HTMLInputElement>) => void;
}

export interface TabRename {
  /** The id of the tab currently being renamed, if any. */
  editingId: string | null;
  /** Begins inline renaming of `id`, prefilled with `currentTitle`. */
  start: (id: string, currentTitle: string) => void;
  /** Cancels any active rename without committing. */
  cancel: () => void;
  /** Props to spread onto the inline `<input>` element. */
  inputProps: (id: string, ariaLabel?: string) => TabRenameInputProps;
}

/**
 * Inline double-click rename state for a tab strip: auto-focuses and selects the input on open,
 * commits on Enter or blur (ignoring empty/unchanged values), and reverts on Escape.
 */
export function useTabRename(options: TabRenameOptions): TabRename {
  const enabled = options.enabled ?? true;
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (enabled !== prevEnabled) {
    setPrevEnabled(enabled);
    if (!enabled) setEditing(null);
  }

  const inputRef = useRef<HTMLInputElement | null>(null);
  const finishingRef = useRef(false);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const editingId = enabled ? (editing?.id ?? null) : null;

  useEffect(() => {
    if (!editingId) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editingId]);

  const start = useCallback(
    (id: string, currentTitle: string): void => {
      if (!enabled) return;
      finishingRef.current = false;
      setEditing({ id, original: currentTitle, draft: currentTitle });
    },
    [enabled],
  );

  const cancel = useCallback((): void => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setEditing(null);
  }, []);

  const commit = useCallback((current: EditingState): void => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setEditing(null);
    const next = resolveTabRename(current.draft, current.original);
    if (next !== null) optionsRef.current.onCommit(current.id, next);
  }, []);

  const inputProps = (id: string, ariaLabel = 'Tab name'): TabRenameInputProps => {
    const current = editing && editing.id === id ? editing : null;
    const value = current?.draft ?? '';
    return {
      ref: inputRef,
      'data-tab-rename': '',
      type: 'text',
      value,
      size: renameInputSize(value),
      'aria-label': ariaLabel,
      onChange: (e) => {
        const next = e.target.value;
        setEditing((prev) => (prev && prev.id === id ? { ...prev, draft: next } : prev));
      },
      onKeyDown: (e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (current) commit(current);
          optionsRef.current.onDone?.(id);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancel();
          optionsRef.current.onDone?.(id);
        } else {
          e.stopPropagation();
        }
      },
      onBlur: () => {
        if (current) commit(current);
      },
      onClick: (e) => e.stopPropagation(),
      onDoubleClick: (e) => e.stopPropagation(),
    };
  };

  return { editingId, start, cancel, inputProps };
}
