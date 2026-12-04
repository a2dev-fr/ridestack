// What the Composer (writing and sending one message) says about a destination,
// and the small conversions it needs. Pure: no Node, Electron or DOM imports,
// so it is tested directly (tests/composer.test.mjs).
import type { EntityStatus, ServiceBusEntityConfig } from './types';

/** The largest message a Service Bus Basic or Standard entity takes; Premium says its own. */
export const SERVICE_BUS_MAX_MESSAGE_KB = 256;

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/;

/** An ISO-8601 duration in milliseconds; undefined when unreadable or "no limit" (TimeSpan.MaxValue). */
export function isoDurationMs(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const m = DURATION.exec(iso);
  if (!m) return undefined;
  const [days, hours, minutes] = [m[1], m[2], m[3]].map((v) => Number(v ?? 0));
  if (days >= 10_675_199) return undefined;
  const seconds = Number(m[4] ?? 0);
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

/** "14 days", "10 min", "1 h 30 min", "45 s". */
export function durationText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s >= 86400 && s % 86400 === 0) return s === 86400 ? '1 day' : `${s / 86400} days`;
  if (s >= 3600 && s % 60 === 0) {
    const h = Math.floor(s / 3600);
    const min = (s % 3600) / 60;
    return min ? `${h} h ${min} min` : `${h} h`;
  }
  if (s >= 60 && s % 60 === 0) return `${s / 60} min`;
  return `${s} s`;
}

export type TtlUnit = 'seconds' | 'minutes' | 'hours' | 'days';

const UNIT_MS: Record<TtlUnit, number> = { seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

/** A time to live typed as a number and a unit: empty is the destination's default. */
export function ttlMs(value: string, unit: TtlUnit): { ms?: number; error?: string } {
  const text = value.trim();
  if (text === '') return {};
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return { error: 'Expires after: a positive number, or empty for the destination’s default.' };
  return { ms: Math.round(n * UNIT_MS[unit]) };
}

/** A time to live in milliseconds, in the largest unit it is a whole number of. */
export function ttlFromMs(ms: number): { value: string; unit: TtlUnit } {
  for (const unit of ['days', 'hours', 'minutes'] as TtlUnit[]) {
    if (ms >= UNIT_MS[unit] && ms % UNIT_MS[unit] === 0) return { value: String(ms / UNIT_MS[unit]), unit };
  }
  return { value: String(ms / 1000), unit: 'seconds' };
}

/** What a Service Bus queue or topic asks of a message sent to it, read from its configuration. */
export interface DestinationFacts {
  /** Every message needs a session ID. */
  sessions: boolean;
  /** Duplicate detection: a message ID seen within this window is accepted, then dropped. */
  duplicateWindowMs?: number;
  /** The entity's default time to live; undefined: no limit. */
  defaultTtlMs?: number;
  /** The largest message it takes, in bytes. */
  maxBytes: number;
  /** It refuses sends: disabled, or SendDisabled. */
  refusesSends?: EntityStatus;
}

export function serviceBusFacts(config: Pick<ServiceBusEntityConfig, 'requiresSession' | 'requiresDuplicateDetection' | 'duplicateDetectionHistoryTimeWindow' | 'defaultMessageTimeToLive' | 'maxMessageSizeInKilobytes' | 'status'>): DestinationFacts {
  return {
    sessions: !!config.requiresSession,
    duplicateWindowMs: config.requiresDuplicateDetection ? isoDurationMs(config.duplicateDetectionHistoryTimeWindow) ?? 10 * 60_000 : undefined,
    defaultTtlMs: isoDurationMs(config.defaultMessageTimeToLive),
    maxBytes: (config.maxMessageSizeInKilobytes || SERVICE_BUS_MAX_MESSAGE_KB) * 1024,
    refusesSends: config.status === 'Disabled' || config.status === 'SendDisabled' ? config.status : undefined,
  };
}

/** "214 bytes", "1.2 KB", "3.4 MB". */
export function bytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte${bytes === 1 ? '' : 's'}`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KB`;
  return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}
