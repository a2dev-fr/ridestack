import { createElement, useCallback, useMemo, useSyncExternalStore } from 'react';
import { useToastController } from '@fluentui/react-components';
import { errorFingerprint, type AppError } from '../../shared/errors';
import { useToastWrap } from '../theme/EnvironmentThemeScope';
import { APP_TOASTER, DoneToast, ErrorToast, PartialToast, type DoneToastProps } from '../components/ErrorToast';
import { ReceiptToast, type ReceiptToastProps } from '../components/ReceiptToast';
import { useUi } from './useSettings';

// The error toasts on screen, by group (the same error for the same action):
// another one of a group counts in its toast instead of stacking a new one.
// Forgotten when the toast is closed (its own buttons, or Fluent's "dismissed"):
// Fluent's "unmounted" also fires while a toast stays (React's development
// double effects), so it can't tell.
const shown = new Map<string, { toastId: string; count: number }>();

// Who wants to know whether an error toast is open (they stay until closed, over the bottom right).
const watchers = new Set<() => void>();
const changed = (): void => {
  for (const watcher of watchers) watcher();
};
const watch = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};

/**
 * Whether an error toast is open. What sits at the bottom right of a tab (a list's footer
 * actions, Read the rest…) then keeps clear of it (TOAST_RESERVE), instead of lying under it.
 */
export function useErrorToastOpen(): boolean {
  return useSyncExternalStore(watch, () => shown.size > 0);
}

/** Right padding that keeps a bar's content clear of the toasts, as far as its width allows. */
export const TOAST_RESERVE = 'max(16px, min(372px, calc(100% - 420px)))';
let sequence = 0;

/** What a receipt says (components/ReceiptToast.tsx). */
export interface ReceiptInput extends Omit<ReceiptToastProps, 'onClose' | 'times' | 'title'> {
  /** The same action on the same entity: a receipt still shown under it is updated (×2). */
  key: string;
  /** How many this time; added up when merged. */
  done: number;
  /** The title for the total done. */
  title: (done: number) => string;
}

export interface ReceiptHandle {
  /** The counts read again, in the order given; null when they couldn't be read. */
  settle: (after: (number | null)[] | null, readAt: number) => void;
}

const NO_RECEIPT: ReceiptHandle = { settle: () => undefined };

// The receipts on screen, by merge key (a stopped action's is never merged).
interface ShownReceipt {
  toastId: string;
  done: number;
  /** Bumped by a merge: the card starts again (its key), and a late read of the earlier one is dropped. */
  generation: number;
  props: Omit<ReceiptToastProps, 'onClose'>;
}
const receipts = new Map<string, ShownReceipt>();

export interface NotifyApi {
  /** An action that failed with no dialog to say so; stays until closed. */
  error: (error: AppError, title: string, retry?: () => void) => void;
  /** The action of an error toast worked after all (done again from elsewhere): its toast goes. */
  resolved: (title: string) => void;
  /** An action that did only part of its work; stays until closed. */
  partial: (title: string, text?: string) => void;
  /** Something done the window doesn't show by itself, with what to do next; goes after a while. */
  done: (title: string, text?: string, actions?: DoneToastProps['actions']) => void;
  /**
   * Something the user is asked to do, that stays until closed or acted on (one per `key`: a
   * new one replaces it). An action closes it.
   */
  notice: (key: string, title: string, text?: string, actions?: DoneToastProps['actions']) => void;
  /** The matter of a `notice` is settled (what it warned of went right after all): its toast goes, if still there. */
  withdraw: (key: string) => void;
  /**
   * An action that ended with its dialog closed (a purge, a bulk action, Resend…, the editor):
   * what was done, where, and the counts once read again (`settle`). While Settings › What's
   * shown › Confirm finished actions is off, a done or stopped one shows nothing, and a partial
   * or failed one the plain partial or error toast.
   */
  receipt: (input: ReceiptInput) => ReceiptHandle;
}

/** Toasts at the bottom right (components/ErrorToast.tsx, components/ReceiptToast.tsx). */
export function useNotify(): NotifyApi {
  const { dispatchToast, updateToast, dismissToast } = useToastController(APP_TOASTER);
  const receiptsOn = useUi().features.actionReceipts;
  // From an environment's themed tab: the toast takes its theme (theme/EnvironmentThemeScope.tsx).
  const wrap = useToastWrap();

  const error = useCallback(
    (err: AppError, title: string, retry?: () => void): void => {
      const group = `${errorFingerprint(err)}:${title}`;
      const known = shown.get(group);
      const toastId = known?.toastId ?? `error-${++sequence}`;
      const count = (known?.count ?? 0) + 1;
      shown.set(group, { toastId, count });
      changed();
      const close = (): void => {
        shown.delete(group);
        changed();
        dismissToast(toastId);
      };
      const content = wrap(createElement(ErrorToast, {
        error: err,
        title,
        count,
        onClose: close,
        onRetry: retry
          ? () => {
              close();
              retry();
            }
          : undefined,
      }));
      if (known) {
        updateToast({ toastId, content });
        return;
      }
      dispatchToast(content, {
        toastId,
        intent: 'error',
        timeout: -1,
        onStatusChange: (_e, data) => {
          if (data.status === 'dismissed') {
            shown.delete(group);
            changed();
          }
        },
      });
    },
    [dispatchToast, updateToast, dismissToast, wrap],
  );

  const resolved = useCallback(
    (title: string): void => {
      for (const [group, { toastId }] of [...shown]) {
        if (!group.endsWith(`:${title}`)) continue;
        shown.delete(group);
        changed();
        dismissToast(toastId);
      }
    },
    [dismissToast],
  );

  const partial = useCallback(
    (title: string, text?: string): void => {
      const toastId = `partial-${++sequence}`;
      dispatchToast(wrap(createElement(PartialToast, { title, text, onClose: () => dismissToast(toastId) })), {
        toastId,
        intent: 'warning',
        timeout: -1,
      });
    },
    [dispatchToast, dismissToast, wrap],
  );

  const notice = useCallback(
    (key: string, title: string, text?: string, actions?: DoneToastProps['actions']): void => {
      const toastId = `notice-${key}`;
      dismissToast(toastId);
      const close = (): void => dismissToast(toastId);
      const wrapped = actions?.map((a) => ({ label: a.label, onClick: () => (close(), a.onClick()) }));
      dispatchToast(wrap(createElement(DoneToast, { title, text, actions: wrapped, onClose: close })), {
        toastId,
        intent: 'warning',
        timeout: -1,
      });
    },
    [dispatchToast, dismissToast, wrap],
  );

  const withdraw = useCallback((key: string): void => dismissToast(`notice-${key}`), [dismissToast]);

  const done = useCallback(
    (title: string, text?: string, actions?: DoneToastProps['actions']): void => {
      const toastId = `done-${++sequence}`;
      dispatchToast(wrap(createElement(DoneToast, { title, text, actions, onClose: () => dismissToast(toastId) })), {
        toastId,
        intent: 'success',
        timeout: 10000,
      });
    },
    [dispatchToast, dismissToast, wrap],
  );

  const receipt = useCallback(
    (input: ReceiptInput): ReceiptHandle => {
      if (!receiptsOn) {
        // What went wrong is always said.
        if (input.tone === 'error' && input.error) error(input.error, input.title(input.done));
        if (input.tone === 'partial') partial(`${input.title(input.done)} · ${input.where}`, input.note);
        return NO_RECEIPT;
      }
      const { key, done: count, title, ...rest } = input;
      const mapKey = input.tone === 'done' ? key : `${key}#${++sequence}`;
      const known = receipts.get(mapKey);
      let entry: ShownReceipt;
      if (known) {
        // Merged: the counts keep the first "before" and roll on from where the board stopped.
        const total = known.done + count;
        const counts =
          rest.counts?.map((c) => {
            const old = known.props.counts?.find((o) => o.label === c.label);
            return old ? { ...c, before: old.before, from: typeof old.after === 'number' ? old.after : (old.from ?? old.before) } : c;
          }) ?? null;
        // Every message's id while they are three at most; past that, none (one of them would mislead).
        const ids = [...(known.props.ids ?? []), ...(rest.ids ?? [])];
        entry = {
          toastId: known.toastId,
          done: total,
          generation: known.generation + 1,
          props: { ...rest, counts, ids: total <= 3 && ids.length === total ? ids : undefined, title: title(total), times: known.props.times + 1 },
        };
      } else {
        entry = { toastId: `receipt-${++sequence}`, done: count, generation: 0, props: { ...rest, title: title(count), times: 1 } };
      }
      receipts.set(mapKey, entry);
      const forget = (): void => {
        if (receipts.get(mapKey)?.toastId === entry.toastId) receipts.delete(mapKey);
      };
      const close = (): void => {
        forget();
        dismissToast(entry.toastId);
      };
      // Keyed by toast and generation: a merge starts the card again (its timer, its board).
      const render = (e: ShownReceipt) =>
        wrap(createElement(ReceiptToast, { key: `${e.toastId}:${e.generation}`, ...e.props, onClose: close }));
      if (known) {
        updateToast({ toastId: entry.toastId, content: render(entry) });
      } else {
        dispatchToast(render(entry), {
          toastId: entry.toastId,
          intent: input.tone === 'done' ? 'success' : input.tone === 'error' ? 'error' : input.tone === 'partial' ? 'warning' : 'info',
          // Its own timer (ReceiptToast), paused on hover and focus; partial and failed stay.
          timeout: -1,
          onStatusChange: (_e, data) => {
            if (data.status === 'dismissed') forget();
          },
        });
      }
      const generation = entry.generation;
      return {
        settle: (after, readAt) => {
          const current = receipts.get(mapKey);
          if (!current || current.toastId !== entry.toastId || current.generation !== generation) return;
          const counts = current.props.counts?.map((c, i) => ({ ...c, after: after ? (after[i] ?? null) : null })) ?? null;
          current.props = { ...current.props, counts, readAt };
          updateToast({ toastId: current.toastId, content: render(current) });
        },
      };
    },
    [receiptsOn, error, partial, dispatchToast, updateToast, dismissToast, wrap],
  );

  return useMemo(() => ({ error, resolved, partial, done, notice, withdraw, receipt }), [error, resolved, partial, done, notice, withdraw, receipt]);
}
