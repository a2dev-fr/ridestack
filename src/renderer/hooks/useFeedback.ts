import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useUi } from './useSettings';
import type { FeedbackContext, FeedbackSendInput, FeedbackState, VersionRatingState } from '../../shared/types';
import { track } from '../telemetry';
import { useOptionalLogger } from './useLogger';
import { useErrors } from './useErrors';
import { errorText } from '../../shared/errors';
import { electronAPI } from '../electronApi';

export type FeedbackTab = 'vote' | 'feedback';

/** Where a rating was given (usage statistics): the card, the dialog, or the card while it asked. */
export type RatingSource = 'card' | 'dialog' | 'ask';

/** This installation's rating of the current release (one per release, changed at will). */
export interface RatingApi {
  /** Read from the computer when the hook mounts (nothing is sent); null until then. */
  state: VersionRatingState | null;
  /** Stars to show: the ones just picked while they are sent (or failed to be), else the saved ones; 0 for none. */
  stars: number;
  status: 'idle' | 'saving' | 'saved' | 'error';
  /** Why the last rating could not be saved. */
  error: string | null;
  /** A star was picked since this start page opened: the card then offers the note. */
  justRated: boolean;
  /** Picks the stars; they are sent once the choice settles (the arrow keys go through them). */
  rate: (stars: number, source: RatingSource) => void;
  /** Saves the note with the current stars ('' removes it); resolves with whether it was saved. */
  saveNote: (note: string, source: RatingSource) => Promise<boolean>;
  /** Sends the rating that could not be saved again. */
  retry: () => void;
  /** The ask answered with Not now: not again for this release. */
  dismissAsk: () => void;
  /** Opens the Microsoft Store's review page; the link is then gone for this release. */
  openStore: () => void;
  /** Closes the Store link for this release. */
  hideStore: () => void;
}

/**
 * Whether the window is quiet enough for the start page to ask for a rating: nothing
 * running in any tab (a purge, a bulk action, a connection or a local broker's setup)
 * and no required update. Provided by App.
 */
export const RatingAskQuietContext = createContext(true);

/** Whether the start page's card asks for a rating now (once per release, after 3 days of use). */
export function useRatingAsk(rating: RatingApi): boolean {
  const quiet = useContext(RatingAskQuietContext);
  const ui = useUi();
  return Boolean(rating.state?.ask) && ui.features.askToRate && quiet && !rating.justRated;
}

/** Time a choice of stars must stay before it is sent. */
const RATING_SETTLE_MS = 400;

// One rating for the window: every start page and the dialog show the same.
let sharedRating: VersionRatingState | null = null;
const ratingListeners = new Set<(state: VersionRatingState) => void>();

function publishRating(state: VersionRatingState): void {
  sharedRating = state;
  for (const listener of ratingListeners) listener(state);
}

export interface FeedbackApi {
  open: boolean;
  tab: FeedbackTab;
  /** Opens the dialog on a tab (and counts it in the usage statistics). */
  show: (tab: FeedbackTab) => void;
  close: () => void;
  setTab: (tab: FeedbackTab) => void;
  loading: boolean;
  /** Set when the state could not be loaded. */
  error: string | null;
  state: FeedbackState | null;
  context: FeedbackContext | null;
  reload: () => void;
  /** Rejects with a user-facing message (already voted, closed…). */
  vote: (pollId: string, option: string) => Promise<void>;
  /** Rejects with a user-facing message (limits, connection string…). */
  send: (input: FeedbackSendInput) => Promise<void>;
  /** Opens ridestack.dev/legal/privacy in the browser. */
  openPrivacyPolicy: () => void;
  rating: RatingApi;
}

/** The text to show for a failed call of the Ridestack service. */
export function feedbackErrorMessage(error: unknown): string {
  return errorText(error) || 'Something went wrong. Try again.';
}

/** "Feedback & roadmap": the main process talks to the Ridestack service (src/main/feedback.ts). */
export function useFeedback(): FeedbackApi {
  const { log } = useOptionalLogger();
  const { report } = useErrors();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<FeedbackTab>('vote');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<FeedbackState | null>(null);
  const [context, setContext] = useState<FeedbackContext | null>(null);
  const [attempt, setAttempt] = useState(0);

  const show = useCallback((next: FeedbackTab) => {
    track('feedback_opened', { tab: next });
    setTab(next);
    setOpen(true);
    setAttempt((n) => n + 1);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  // Fresh state each time the dialog opens (or on "Try again").
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    electronAPI.getFeedbackState().then(
      (result) => {
        if (cancelled) return;
        setState(result.state);
        setContext(result.context);
        setLoading(false);
      },
      (e: unknown) => {
        if (cancelled) return;
        const message = feedbackErrorMessage(e);
        setError(message);
        setLoading(false);
        log({ level: 'warn', source: 'app', message: 'Could not load Feedback & roadmap', detail: message });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, attempt, log]);

  const vote = useCallback(async (pollId: string, option: string) => {
    try {
      setState(await electronAPI.voteFeature(pollId, option));
    } catch (e) {
      throw new Error(feedbackErrorMessage(e));
    }
  }, []);

  const send = useCallback(
    async (input: FeedbackSendInput) => {
      try {
        await electronAPI.sendFeedback(input);
        log({ level: 'success', source: 'app', message: 'Feedback sent' });
      } catch (e) {
        throw new Error(feedbackErrorMessage(e));
      }
    },
    [log],
  );

  const openPrivacyPolicy = useCallback(() => {
    electronAPI.openWebsite('/legal/privacy').catch((e: unknown) => {
      report(e, { source: 'app', message: 'Could not open the privacy policy', toast: { title: 'Couldn’t open the privacy policy' } });
    });
  }, [report]);

  const rating = useVersionRating();

  return { open, tab, show, close, setTab, loading, error, state, context, reload, vote, send, openPrivacyPolicy, rating };
}

interface RatingAttempt {
  stars: number;
  note: string | null;
  source: RatingSource;
}

/** The rating of the current release: read from the computer, sent only when given. */
function useVersionRating(): RatingApi {
  const { report } = useErrors();
  const [state, setState] = useState<VersionRatingState | null>(sharedRating);
  const [picked, setPicked] = useState<number | null>(null);
  const [status, setStatus] = useState<RatingApi['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [justRated, setJustRated] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const lastAttempt = useRef<RatingAttempt | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    ratingListeners.add(setState);
    // Read once per window; if it fails, the card simply shows no rating.
    if (!sharedRating) electronAPI.getRating().then(publishRating, () => undefined);
    return () => {
      // The timer stays: a choice still waiting goes out even if the start page closes meanwhile.
      ratingListeners.delete(setState);
    };
  }, []);

  const sendRating = useCallback(
    async (attempt: RatingAttempt): Promise<boolean> => {
      lastAttempt.current = attempt;
      const current = ++sequence.current;
      setStatus('saving');
      setError(null);
      try {
        const next = await electronAPI.rateVersion(attempt.stars, attempt.note);
        // A later choice is on its way: it has the last word.
        if (current !== sequence.current) return true;
        publishRating(next);
        setPicked(null);
        setStatus('saved');
        track('rating_saved', { source: attempt.source, part: attempt.note === null ? 'stars' : 'note' });
        return true;
      } catch (e) {
        if (current !== sequence.current) return false;
        setStatus('error');
        setError(feedbackErrorMessage(e));
        report(e, { source: 'app', message: 'Could not save your rating' });
        return false;
      }
    },
    [report],
  );

  const rate = useCallback(
    (stars: number, source: RatingSource) => {
      setPicked(stars);
      setJustRated(true);
      setStatus('saving');
      setError(null);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void sendRating({ stars, note: null, source }), RATING_SETTLE_MS);
    },
    [sendRating],
  );

  const saveNote = useCallback(
    (note: string, source: RatingSource): Promise<boolean> => {
      window.clearTimeout(timer.current);
      const stars = picked ?? state?.mine?.stars;
      if (!stars) return Promise.resolve(false);
      return sendRating({ stars, note, source });
    },
    [picked, state, sendRating],
  );

  const retry = useCallback(() => {
    if (lastAttempt.current) void sendRating(lastAttempt.current);
  }, [sendRating]);

  const dismissAsk = useCallback(() => {
    track('rating_ask_dismissed');
    electronAPI.ratingDone('ask').then(publishRating, (e: unknown) => {
      report(e, { source: 'app', message: 'Could not save the answer to the rating ask' });
    });
  }, [report]);

  const hideStore = useCallback(() => {
    electronAPI.ratingDone('store').then(publishRating, (e: unknown) => {
      report(e, { source: 'app', message: 'Could not hide the Microsoft Store link' });
    });
  }, [report]);

  const openStore = useCallback(() => {
    track('rating_store_opened');
    electronAPI.openStoreReview().then(publishRating, (e: unknown) => {
      report(e, {
        source: 'app',
        message: 'Could not open the Microsoft Store',
        toast: { title: 'Couldn’t open the Microsoft Store' },
      });
    });
  }, [report]);

  const stars = picked ?? state?.mine?.stars ?? 0;
  return { state, stars, status, error, justRated, rate, saveNote, retry, dismissAsk, openStore, hideStore };
}
