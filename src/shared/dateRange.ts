// Pure date-range helpers shared by main (filtered purge) and renderer
// (message list filter), so both sides agree on what "in range" means.
import type { DateRange } from './types';

export interface DateBounds {
  from: number;
  to: number;
}

export type MessageTimeZone = 'utc' | 'local';

export const timeZoneLabel = (zone: MessageTimeZone): string => zone === 'local' ? 'Local time' : 'UTC';

export function hasDateRange(range: DateRange | null | undefined): range is DateRange {
  return !!range && (!!range.from || !!range.to);
}

/** Epoch-ms bounds; a missing or unparsable end is open (±Infinity). */
export function dateRangeBounds(range: DateRange | null | undefined): DateBounds {
  const from = range?.from ? Date.parse(range.from) : NaN;
  const to = range?.to ? Date.parse(range.to) : NaN;
  return {
    from: Number.isNaN(from) ? -Infinity : from,
    to: Number.isNaN(to) ? Infinity : to,
  };
}

/** Inclusive on both ends. A message without an enqueued time never matches. */
export function isWithinBounds(ms: number, bounds: DateBounds): boolean {
  return !Number.isNaN(ms) && ms >= bounds.from && ms <= bounds.to;
}

export function isInvertedRange(range: DateRange | null | undefined): boolean {
  const b = dateRangeBounds(range);
  return b.from > b.to;
}

/** "2026-10-26T10:00:00.000Z" → "2026-10-26 10:00:00" (milliseconds kept only when non-zero). */
export function formatUtc(iso: string): string {
  return iso.replace('T', ' ').replace(/\.000Z$|Z$/, '');
}

/** Local wall time, in the same ISO shape as the UTC representation. */
function wallTime(ms: number, zone: MessageTimeZone): string {
  const date = new Date(ms);
  return (zone === 'utc' ? date : new Date(ms - date.getTimezoneOffset() * 60_000)).toISOString();
}

export function dateTimeInput(iso: string | undefined, zone: MessageTimeZone): string {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? '' : wallTime(ms, zone).slice(0, 19);
}

function formatWallTime(iso: string, zone: MessageTimeZone): string {
  const ms = Date.parse(iso);
  return formatUtc(Number.isNaN(ms) ? iso : wallTime(ms, zone));
}

export function formatMessageTime(iso: string, zone: MessageTimeZone): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  if (zone === 'utc') return `${formatUtc(wallTime(ms, zone))} UTC`;
  const offset = -new Date(ms).getTimezoneOffset();
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return `${formatUtc(wallTime(ms, zone))} UTC${offset >= 0 ? '+' : '−'}${hours}:${minutes}`;
}

/**
 * A bound typed to the second in the selected time zone, stored as an ISO time. Bounds are
 * included and messages are dated to the millisecond: an end bound covers its whole second
 * (….999), or the messages of that very second would be left out.
 */
export function boundFromInput(value: string, which: 'from' | 'to', zone: MessageTimeZone = 'utc'): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(zone === 'utc' ? `${value}Z` : value);
  if (Number.isNaN(ms)) return undefined;
  // A time skipped at a daylight-saving transition is invalid, not a different hour.
  if (zone === 'local' && !wallTime(ms, zone).startsWith(value)) return undefined;
  return new Date(which === 'to' ? Math.floor(ms / 1000) * 1000 + 999 : ms).toISOString();
}

const DAY_MS = 86_400_000;

/**
 * "Today 14:02:11", "Yesterday 09:15:00" or "2026-10-20 14:02:11", in UTC like
 * the date filter. Without `seconds`: "Today 14:02".
 */
export function friendlyUtc(value: string | number, seconds = true, now: number = Date.now()): string {
  return friendlyMessageTime(value, 'utc', seconds, now);
}

export function friendlyMessageTime(value: string | number, zone: MessageTimeZone, seconds = true, now = Date.now()): string {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (Number.isNaN(ms)) return typeof value === 'string' ? value : '';
  const iso = wallTime(ms, zone);
  const calendarDay = (value: string): number => Date.parse(value.slice(0, 10)) / DAY_MS;
  const day = calendarDay(iso);
  const today = calendarDay(wallTime(now, zone));
  const date = day === today ? 'Today' : day === today - 1 ? 'Yesterday' : iso.slice(0, 10);
  return `${date} ${iso.slice(11, seconds ? 19 : 16)}`;
}

/** Human summary such as "between A and B (UTC)", or '' when there is no range. */
export function describeDateRange(range: DateRange | null | undefined, zone: MessageTimeZone = 'utc'): string {
  if (!hasDateRange(range)) return '';
  const format = (iso: string): string => formatWallTime(iso, zone);
  const end = (iso: string): string => format(iso.replace(/[.]999Z$/, 'Z'));
  const label = zone === 'utc' ? 'UTC' : 'local time';
  if (range.from && range.to)
    return `enqueued between ${format(range.from)} and ${end(range.to)} (${label})`;
  if (range.from) return `enqueued from ${format(range.from)} (${label}) onwards`;
  return `enqueued up to ${end(range.to as string)} (${label})`;
}

export interface DateRangePreset {
  id: 'lastHour' | 'today' | 'beforeToday';
  label: string;
  range: DateRange;
}

/** Quick periods use the same calendar day as the message list. */
export function dateRangePresets(now: number = Date.now(), zone: MessageTimeZone = 'utc'): DateRangePreset[] {
  const midnight = new Date(now);
  if (zone === 'utc') midnight.setUTCHours(0, 0, 0, 0);
  else midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const iso = (ms: number): string => new Date(ms).toISOString();
  return [
    { id: 'lastHour', label: 'Last hour', range: { from: iso(now - 3_600_000) } },
    { id: 'today', label: 'Today', range: { from: iso(today) } },
    { id: 'beforeToday', label: 'Before today', range: { to: iso(today - 1) } },
  ];
}

/** Short label of a range for a button: "Today", "≥ 2026-10-26 10:00", "Any time"… */
export function shortDateRangeLabel(range: DateRange | null | undefined, now: number = Date.now(), zone: MessageTimeZone = 'utc'): string {
  if (!hasDateRange(range)) return 'Any time';
  const preset = dateRangePresets(now, zone).find(
    (p) => p.id !== 'lastHour' && p.range.from === range.from && p.range.to === range.to,
  );
  if (preset) return preset.label;
  const short = (iso: string): string => formatWallTime(iso, zone).replace(/:00$/, '');
  const shortEnd = (iso: string): string => short(iso.replace(/[.]999Z$/, 'Z'));
  if (range.from && range.to) {
    const from = short(range.from);
    const to = shortEnd(range.to);
    // Same day: don't repeat the date on the right-hand side.
    return from.slice(0, 10) === to.slice(0, 10) ? `${from} → ${to.slice(11)}` : `${from} → ${to}`;
  }
  if (range.from) return `≥ ${short(range.from)}`;
  return `≤ ${shortEnd(range.to as string)}`;
}
