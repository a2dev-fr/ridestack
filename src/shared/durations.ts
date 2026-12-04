// Durations of Service Bus entity settings: ISO-8601 as the admin API takes them,
// read from what people type ("90s", "2h", "14d", "1 day 12 h", "PT30S", "never")
// and said back in words ("1 min 30 s"). Pure, so npm test covers it.

/** What the service stores for "never" (TimeSpan.MaxValue): no expiry, no auto-delete. */
export const NEVER_ISO = 'P10675199DT2H48M5.4775807S';

/** From this long on, a duration reads "never": the service's maximum is about 29,000 years. */
const NEVER_FROM_MS = 3650 * 24 * 3600 * 1000;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const UNITS: Record<string, number> = {
  s: SECOND, sec: SECOND, secs: SECOND, second: SECOND, seconds: SECOND,
  m: MINUTE, min: MINUTE, mins: MINUTE, minute: MINUTE, minutes: MINUTE,
  h: HOUR, hr: HOUR, hrs: HOUR, hour: HOUR, hours: HOUR,
  d: DAY, day: DAY, days: DAY,
  w: WEEK, wk: WEEK, wks: WEEK, week: WEEK, weeks: WEEK,
};

const NEVER_WORDS = new Set(['never', 'unlimited', 'infinite', 'forever', 'none']);

const ISO_RE = /^P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

/** Milliseconds of an ISO-8601 duration (weeks, days, hours, minutes, seconds), or null. */
export function isoToMs(iso: string | undefined): number | null {
  if (!iso) return null;
  const text = iso.trim();
  const m = ISO_RE.exec(text);
  // "P" alone, or "PT" with nothing after it, isn't a duration.
  if (!m || /^P(T)?$/i.test(text) || /T$/i.test(text)) return null;
  const [, w, d, h, min, s] = m;
  const n = (v: string | undefined): number => (v ? Number(v) : 0);
  return Math.round(n(w) * WEEK + n(d) * DAY + n(h) * HOUR + n(min) * MINUTE + n(s) * SECOND);
}

/** True for the service's "never" (or anything as long). */
export function isNever(iso: string | undefined): boolean {
  const ms = isoToMs(iso);
  return ms !== null && ms >= NEVER_FROM_MS;
}

/** The ISO-8601 the admin API takes: days, then hours, minutes and seconds ("P1DT12H", "PT1M30S", "PT0.5S"). */
export function msToIso(ms: number): string {
  if (ms >= NEVER_FROM_MS) return NEVER_ISO;
  let rest = Math.max(0, Math.round(ms));
  const days = Math.floor(rest / DAY);
  rest -= days * DAY;
  const hours = Math.floor(rest / HOUR);
  rest -= hours * HOUR;
  const minutes = Math.floor(rest / MINUTE);
  rest -= minutes * MINUTE;
  const seconds = rest / SECOND;
  let time = '';
  if (hours) time += `${hours}H`;
  if (minutes) time += `${minutes}M`;
  if (seconds) time += `${Number(seconds.toFixed(3))}S`;
  if (!days && !time) return 'PT0S';
  return `P${days ? `${days}D` : ''}${time ? `T${time}` : ''}`;
}

/** A duration in words: "never", "14 days", "1 day 12 h", "1 min 30 s", "0.5 s". */
export function durationWords(value: string | number | undefined): string {
  const ms = typeof value === 'number' ? value : isoToMs(value);
  if (ms === null) return '';
  if (ms >= NEVER_FROM_MS) return 'never';
  if (ms === 0) return '0 s';
  const parts: string[] = [];
  let rest = ms;
  const days = Math.floor(rest / DAY);
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  rest -= days * DAY;
  const hours = Math.floor(rest / HOUR);
  if (hours) parts.push(`${hours} h`);
  rest -= hours * HOUR;
  const minutes = Math.floor(rest / MINUTE);
  if (minutes) parts.push(`${minutes} min`);
  rest -= minutes * MINUTE;
  if (rest) parts.push(`${Number((rest / SECOND).toFixed(3))} s`);
  return parts.join(' ');
}

export type ParsedDuration =
  | { iso: string; ms: number; never: boolean }
  | { error: string };

/**
 * Reads a duration as people type it: "90s", "2h", "14 days", "1d 12h", "1.5h",
 * "1 day, 12 hours", "never", or ISO-8601 ("PT30S"). Null for an empty text.
 */
export function parseDuration(text: string): ParsedDuration | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (NEVER_WORDS.has(t)) return { iso: NEVER_ISO, ms: Infinity, never: true };
  if (/^p/i.test(t)) {
    const ms = isoToMs(t.toUpperCase());
    if (ms === null) return { error: 'Not an ISO-8601 duration. Try 90s, 2h, 14d or PT30S.' };
    return ms >= NEVER_FROM_MS ? { iso: NEVER_ISO, ms: Infinity, never: true } : { iso: msToIso(ms), ms, never: false };
  }
  const words = t.replace(/,|\band\b/g, ' ');
  const re = /(\d+(?:\.\d+)?)\s*([a-z]+)?/g;
  let total = 0;
  let consumed = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(words)) !== null) {
    const [whole, num, unit] = m;
    if (!unit) return { error: `Add a unit to ${num}: s, min, h, d or w.` };
    const size = UNITS[unit];
    if (!size) return { error: `“${unit}” isn’t a unit: use s, min, h, d or w.` };
    total += Number(num) * size;
    consumed += whole;
  }
  // Anything left over that isn't a number with its unit.
  if (consumed.replace(/\s+/g, '') !== words.replace(/\s+/g, '')) {
    return { error: 'Write it as 90s, 2h, 14d, 1d 12h or PT30S.' };
  }
  const ms = Math.round(total);
  return ms >= NEVER_FROM_MS ? { iso: NEVER_ISO, ms: Infinity, never: true } : { iso: msToIso(ms), ms, never: false };
}

/** Allowed range of a duration setting. */
export interface DurationLimits {
  min: number;
  max?: number;
  /** "never" is allowed (no expiry, no auto-delete). */
  never: boolean;
}

/** Service Bus limits of each duration setting. */
export const SERVICE_BUS_DURATION_LIMITS = {
  lockDuration: { min: 5 * SECOND, max: 5 * MINUTE, never: false },
  defaultMessageTimeToLive: { min: SECOND, never: true },
  autoDeleteOnIdle: { min: 5 * MINUTE, never: true },
  duplicateDetectionHistoryTimeWindow: { min: 20 * SECOND, max: 7 * DAY, never: false },
} satisfies Record<string, DurationLimits>;

export type DurationSetting = keyof typeof SERVICE_BUS_DURATION_LIMITS;

/** The range in words: "5 s to 5 min", "at least 5 min, or never". */
export function limitsWords(limits: DurationLimits): string {
  if (limits.max !== undefined) return `${durationWords(limits.min)} to ${durationWords(limits.max)}`;
  return `at least ${durationWords(limits.min)}${limits.never ? ', or never' : ''}`;
}

/** Why a duration can't be used for a setting, or null. */
export function durationProblem(limits: DurationLimits, parsed: ParsedDuration): string | null {
  if ('error' in parsed) return parsed.error;
  if (parsed.never) return limits.never ? null : `Can’t be never: ${limitsWords(limits)}.`;
  if (parsed.ms < limits.min || (limits.max !== undefined && parsed.ms > limits.max)) {
    const range = limitsWords(limits);
    return `${range.charAt(0).toUpperCase()}${range.slice(1)}.`;
  }
  return null;
}
