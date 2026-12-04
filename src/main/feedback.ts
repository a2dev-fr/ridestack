// "Feedback & roadmap": vote for the next feature, rate this version and send feedback,
// from a native screen of the app (src/renderer/components/FeedbackDialog.tsx) and the
// start page's card (src/renderer/components/VersionRating.tsx).
//
// The renderer talks to this process over IPC; main calls the SQL functions of the
// Ridestack Supabase project (supabase/migrations at the root of this repository):
// app_get_state, app_vote, app_rate and app_send_feedback. Each installation has a
// random id and secret, created on first use and kept encrypted with safeStorage like
// the connection strings; the database stores only a hash of the secret. That is what
// limits votes and ratings to one per installation and keeps anyone outside the app
// from posting. The secret never leaves this process, and the app loads no remote page.
//
// The rating of each release is also kept here, in feedback.json: the start page shows
// it from there, so showing it never calls the service (nor registers the installation).
// Only a rating the user gives is sent. feedback.json also counts the days each release
// is used, so the start page asks for a rating once, on the third: that stays here too.
import { app, shell } from 'electron';
import { handle } from './ipc/handle';
import Store from 'electron-store';
import { randomBytes, randomUUID } from 'node:crypto';
import { appFlavor } from './flavor';
import { rpc } from './supabase';
import { decryptText, encryptText, initSecretBox } from './services/secretBox';
import { STORE_ID } from '../shared/features';
import type {
  FeedbackContext,
  FeedbackKind,
  FeedbackSendInput,
  FeedbackState,
  VersionRatingState,
  VersionRating,
  WebsitePath,
} from '../shared/types';

/** The only website pages the app may open in the browser. */
const WEBSITE = 'https://ridestack.dev';
const WEBSITE_PATHS: ReadonlySet<string> = new Set<WebsitePath>(['/legal/privacy']);

/** Same limits as the database (app_send_feedback, app_rate). */
const LIMITS = { summary: 120, details: 4000, email: 254, pollId: 64, option: 40, note: 280 } as const;
const KINDS: readonly FeedbackKind[] = ['bug', 'idea', 'other'];

interface IdentitySchema {
  installId?: string;
  /** safeStorage-encrypted secret (base64), or the plain secret when the OS offers no encryption. */
  secret?: string;
  encrypted?: boolean;
  /** This installation's ratings by release ("1.1"), as the service last accepted them. */
  ratings?: Record<string, VersionRating>;
  /** The days the current release was used (YYYY-MM-DD, this computer's time). Never sent. */
  usage?: { release: string; days: string[] };
  /** Releases whose ask got its answer (a rating or Not now), and whose Store link was used or closed. */
  ratingDone?: Partial<Record<RatingDone, string[]>>;
}

type RatingDone = 'ask' | 'store';

const identityStore = new Store<IdentitySchema>({ name: 'feedback' });

/** The start page asks for a rating on the third day a release is used. */
const ASK_AFTER_DAYS = 3;
/**
 * Development builds never ask and have no Store link; RIDESTACK_RATING_TEST=ask,store
 * shows them (the ask still ends once answered, as in a packaged build). The Store link
 * also needs a Store ID (features.config.ts, or RIDESTACK_STORE_ID).
 */
const RATING_TEST = new Set(app.isPackaged ? [] : (process.env.RIDESTACK_RATING_TEST ?? '').split(','));

let identity: Promise<{ installId: string; secret: string }> | null = null;

/** This installation's id and secret, created on first use (one at a time: two calls share it). */
function installIdentity(): Promise<{ installId: string; secret: string }> {
  identity ??= readOrCreateIdentity().catch((err: unknown) => {
    identity = null;
    throw err;
  });
  return identity;
}

async function readOrCreateIdentity(): Promise<{ installId: string; secret: string }> {
  const installId = identityStore.get('installId');
  const stored = identityStore.get('secret');
  if (installId && stored) {
    try {
      const secret = identityStore.get('encrypted') ? (await decryptText(stored)).text : stored;
      return { installId, secret };
    } catch {
      // The OS key changed (new Windows profile…): start over as a new installation.
    }
  }
  const created = { installId: randomUUID(), secret: randomBytes(32).toString('base64url') };
  const encrypted = await initSecretBox();
  const sealed = encrypted ? await encryptText(created.secret) : created.secret;
  identityStore.set({ installId: created.installId, secret: sealed, encrypted });
  return created;
}

/** "Windows 11", shown to the user before sending and only sent if they agree. */
export function systemLabel(): string {
  if (process.platform === 'win32') {
    const build = Number(process.getSystemVersion().split('.')[2] ?? 0);
    return build >= 22000 ? 'Windows 11' : 'Windows 10';
  }
  if (process.platform === 'darwin') return `macOS ${process.getSystemVersion()}`;
  return 'Linux';
}

function feedbackContext(): FeedbackContext {
  return { appVersion: app.getVersion(), os: systemLabel(), channel: appFlavor };
}


/**
 * The release of a version: "1.1" for 1.1.0 and 1.1.2, "1.2" for 1.2.0-beta.1. The
 * patches of a release share its rating. Same rule as app_rate, which works it out itself.
 */
function releaseOf(version: string): string {
  const match = /^(\d{1,4}\.\d{1,4})(?:[.+-]|$)/.exec(version);
  return match ? match[1] : version;
}

function isRating(value: unknown): value is VersionRating {
  const rating = value as Partial<VersionRating> | null;
  return (
    typeof rating === 'object' &&
    rating !== null &&
    Number.isInteger(rating.stars) &&
    (rating.stars as number) >= 1 &&
    (rating.stars as number) <= 5 &&
    typeof rating.note === 'string' &&
    typeof rating.updatedAt === 'string'
  );
}

/** The ratings kept on this computer, without any entry a hand edit broke. */
function storedRatings(): Record<string, VersionRating> {
  const stored = identityStore.get('ratings');
  const ratings: Record<string, VersionRating> = {};
  if (stored && typeof stored === 'object') {
    for (const [release, rating] of Object.entries(stored)) {
      if (isRating(rating)) ratings[release] = { stars: rating.stars, note: rating.note, updatedAt: rating.updatedAt };
    }
  }
  return ratings;
}

/** This computer's date, YYYY-MM-DD. */
function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Counts today as a day this release was used (once a day, however many starts). */
function recordUse(): void {
  const release = releaseOf(app.getVersion());
  const usage = identityStore.get('usage');
  const days = usage?.release === release && Array.isArray(usage.days) ? usage.days : [];
  const today = localDay();
  if (days.includes(today)) return;
  identityStore.set('usage', { release, days: [...days, today].slice(-ASK_AFTER_DAYS) });
}

function isDone(kind: RatingDone, release: string): boolean {
  const list = identityStore.get('ratingDone')?.[kind];
  return Array.isArray(list) && list.includes(release);
}

function markDone(kind: RatingDone): void {
  const release = releaseOf(app.getVersion());
  if (isDone(kind, release)) return;
  const done = identityStore.get('ratingDone') ?? {};
  const list = Array.isArray(done[kind]) ? done[kind] : [];
  identityStore.set('ratingDone', { ...done, [kind]: [...list, release].slice(-20) });
}

/**
 * The Store build opens its review page once the build has Ridestack's Store ID (none in 1.0);
 * a development build only with RIDESTACK_RATING_TEST=store as well.
 */
function storeReviewAvailable(): boolean {
  return STORE_ID !== '' && (appFlavor === 'store' || RATING_TEST.has('store'));
}

/** This build's release, its rating, the one given to the release rated last before it, the ask and the Store link. */
function ratingState(): VersionRatingState {
  const release = releaseOf(app.getVersion());
  const ratings = storedRatings();
  let previous: (VersionRating & { release: string }) | null = null;
  for (const [other, rating] of Object.entries(ratings)) {
    if (other !== release && (!previous || rating.updatedAt > previous.updatedAt)) previous = { ...rating, release: other };
  }
  const mine = ratings[release] ?? null;
  const usage = identityStore.get('usage');
  const daysUsed = usage?.release === release && Array.isArray(usage.days) ? usage.days.length : 0;
  const due = RATING_TEST.has('ask') || (appFlavor !== 'dev' && daysUsed >= ASK_AFTER_DAYS);
  return {
    release,
    mine,
    previous: previous && { release: previous.release, stars: previous.stars },
    ask: !mine && due && !isDone('ask', release),
    storeLink: storeReviewAvailable() && !isDone('store', release),
  };
}

async function credentials(): Promise<{ p_install_id: string; p_secret: string }> {
  const { installId, secret } = await installIdentity();
  return { p_install_id: installId, p_secret: secret };
}

function text(value: unknown, max: number, field: string): string {
  if (typeof value !== 'string') throw new Error(`Invalid ${field}.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new Error(`The ${field} is too long.`);
  return trimmed;
}

function parseSendInput(value: unknown): FeedbackSendInput {
  const input = (value ?? {}) as Partial<Record<keyof FeedbackSendInput, unknown>>;
  if (!KINDS.includes(input.kind as FeedbackKind)) throw new Error('Choose a type: bug, idea or other.');
  const summary = text(input.summary, LIMITS.summary, 'summary');
  if (!summary) throw new Error('Write a one-line summary.');
  return {
    kind: input.kind as FeedbackKind,
    summary,
    details: input.details == null ? '' : text(input.details, LIMITS.details, 'details'),
    email: input.email == null ? null : text(input.email, LIMITS.email, 'email') || null,
    includeSystem: input.includeSystem === true,
  };
}

export function registerFeedbackIpc(): void {
  handle('feedback:state', async () => {
    const context = feedbackContext();
    const state = await rpc<FeedbackState>('app_get_state', {
      ...(await credentials()),
      p_app_version: context.appVersion,
      p_channel: context.channel,
    });
    return { state, context };
  });

  handle('feedback:vote', async (_event, pollId: unknown, option: unknown) => {
    const context = feedbackContext();
    return rpc<FeedbackState>('app_vote', {
      ...(await credentials()),
      p_poll_id: text(pollId, LIMITS.pollId, 'poll'),
      p_option: text(option, LIMITS.option, 'option'),
      p_app_version: context.appVersion,
      p_channel: context.channel,
    });
  });

  recordUse();

  // Read from feedback.json only: the start page shows the rating without calling the service.
  handle('feedback:rating', () => ratingState());

  // The ask answered with Not now, or the Store link closed: not again for this release.
  handle('feedback:ratingDone', (_event, kind: unknown) => {
    if (kind !== 'ask' && kind !== 'store') throw new Error('Invalid choice.');
    markDone(kind);
    return ratingState();
  });

  // Without a Store ID the link is off: nothing to register.
  if (STORE_ID) {
    handle('feedback:openStoreReview', async () => {
      if (!storeReviewAvailable()) throw new Error('Ridestack was not installed from the Microsoft Store.');
      markDone('store');
      await shell.openExternal(`ms-windows-store://review/?ProductId=${encodeURIComponent(STORE_ID)}`);
      return ratingState();
    });
  }

  handle('feedback:rate', async (_event, stars: unknown, note: unknown) => {
    if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
      throw new Error('Choose from 1 to 5 stars.');
    }
    const noteText = note == null ? null : text(note, LIMITS.note, 'note');
    const context = feedbackContext();
    const saved = await rpc<VersionRating & { release: string }>('app_rate', {
      ...(await credentials()),
      p_stars: stars,
      p_note: noteText,
      p_app_version: context.appVersion,
      p_channel: context.channel,
    });
    if (!isRating(saved) || typeof saved.release !== 'string') throw new Error('The service sent an unexpected answer.');
    identityStore.set('ratings', {
      ...storedRatings(),
      [saved.release]: { stars: saved.stars, note: saved.note, updatedAt: saved.updatedAt },
    });
    return ratingState();
  });

  handle('feedback:send', async (_event, value: unknown) => {
    const input = parseSendInput(value);
    const context = input.includeSystem ? feedbackContext() : null;
    return rpc<string>('app_send_feedback', {
      ...(await credentials()),
      p_kind: input.kind,
      p_summary: input.summary,
      p_details: input.details,
      p_email: input.email,
      p_app_version: context?.appVersion ?? null,
      p_os: context?.os ?? null,
      p_channel: context?.channel ?? null,
    });
  });

  // Website pages linked from the app (privacy policy): allowlisted, opened in the browser.
  handle('app:openWebsite', (_event, path: unknown) => {
    if (typeof path !== 'string' || !WEBSITE_PATHS.has(path)) throw new Error('Not allowed.');
    return shell.openExternal(`${WEBSITE}${path}`);
  });
}
