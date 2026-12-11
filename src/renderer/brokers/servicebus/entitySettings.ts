// What the Service Bus create dialog knows about the service: its defaults,
// its naming rules, the values offered as chips, and how a creation reads in
// words. No React here.
import type { BrokerCapabilities, EntityNode, ServiceBusEntityConfig } from '../../../shared/types';
import {
  NEVER_ISO,
  SERVICE_BUS_DURATION_LIMITS,
  durationWords,
  isNever,
  isoToMs,
  limitsWords,
  type DurationLimits,
  type DurationSetting,
} from '../../../shared/durations';

export type SbKind = ServiceBusEntityConfig['kind'];
export type Tier = BrokerCapabilities['tier'];

/** What the service sets when a creation leaves a setting out (Standard namespaces; serviceDefaults has the others). */
export const SERVICE_DEFAULTS = {
  lockDuration: 'PT1M',
  maxDeliveryCount: 10,
  defaultMessageTimeToLive: NEVER_ISO,
  autoDeleteOnIdle: NEVER_ISO,
  duplicateDetectionHistoryTimeWindow: 'PT10M',
  maxSizeInMegabytes: 1024,
  maxMessageSizeInKilobytes: 256,
  deadLetteringOnMessageExpiration: false,
  deadLetteringOnFilterEvaluationExceptions: true,
  enableBatchedOperations: true,
  enableExpress: false,
  // What the service gave a topic created without it; sent anyway (creationConfig), docs disagree.
  supportOrdering: true,
  requiresSession: false,
  requiresDuplicateDetection: false,
  enablePartitioning: false,
  status: 'Active',
};

type Defaults = typeof SERVICE_DEFAULTS;
type Defaulted = keyof Defaults;

/** The defaults of a namespace's tier: Basic keeps a message 14 days at most, Premium takes 1 MB messages. */
export function serviceDefaults(tier?: Tier): Defaults {
  if (tier === 'Basic') return { ...SERVICE_DEFAULTS, defaultMessageTimeToLive: 'P14D' };
  if (tier === 'Premium') return { ...SERVICE_DEFAULTS, maxMessageSizeInKilobytes: 1024 };
  return SERVICE_DEFAULTS;
}

/** A setting as it will be: what the dialog set, else the service's default. */
export function effective<K extends Defaulted>(config: ServiceBusEntityConfig, key: K, tier?: Tier): NonNullable<ServiceBusEntityConfig[K]> {
  return (config[key] ?? serviceDefaults(tier)[key]) as NonNullable<ServiceBusEntityConfig[K]>;
}

/** A duration setting's range on a tier: Basic can't keep a message longer than 14 days. */
export function durationLimits(key: DurationSetting, tier?: Tier): DurationLimits {
  const limits: DurationLimits = SERVICE_BUS_DURATION_LIMITS[key];
  return tier === 'Basic' && key === 'defaultMessageTimeToLive' ? { ...limits, max: 14 * 24 * 3600 * 1000, never: false } : limits;
}

/** Why the namespace's tier doesn't have something; nothing when it does, or its tier is unknown. */
export interface TierBlocks {
  topic?: string;
  requiresSession?: string;
  requiresDuplicateDetection?: string;
  enablePartitioning?: string;
  forwarding?: string;
  enableExpress?: string;
}

export function tierBlocks(tier?: Tier): TierBlocks {
  if (tier === 'Basic') {
    return {
      topic: 'Basic namespaces have no topics.',
      requiresSession: 'Basic namespaces have no sessions.',
      requiresDuplicateDetection: 'Basic namespaces have no duplicate detection.',
      forwarding: 'Basic namespaces don’t forward.',
    };
  }
  if (tier === 'Premium') {
    return {
      enablePartitioning: 'Premium namespaces are partitioned as a whole, when created, not per entity.',
      enableExpress: 'Premium namespaces have no express entities.',
    };
  }
  return {};
}

/** The settings each kind has (the others are absent from its config). */
export const KIND_SETTINGS: Record<SbKind, (keyof ServiceBusEntityConfig)[]> = {
  queue: [
    'requiresSession', 'requiresDuplicateDetection', 'enablePartitioning',
    'defaultMessageTimeToLive', 'deadLetteringOnMessageExpiration', 'lockDuration', 'maxDeliveryCount',
    'duplicateDetectionHistoryTimeWindow', 'autoDeleteOnIdle', 'forwardTo', 'forwardDeadLetteredMessagesTo',
    'maxSizeInMegabytes', 'maxMessageSizeInKilobytes', 'status', 'enableBatchedOperations', 'enableExpress', 'userMetadata',
  ],
  topic: [
    'requiresDuplicateDetection', 'enablePartitioning',
    'defaultMessageTimeToLive', 'duplicateDetectionHistoryTimeWindow', 'autoDeleteOnIdle',
    'maxSizeInMegabytes', 'maxMessageSizeInKilobytes', 'status', 'enableBatchedOperations', 'enableExpress', 'supportOrdering', 'userMetadata',
  ],
  subscription: [
    'requiresSession',
    'defaultMessageTimeToLive', 'deadLetteringOnMessageExpiration', 'lockDuration', 'maxDeliveryCount',
    'deadLetteringOnFilterEvaluationExceptions', 'autoDeleteOnIdle', 'forwardTo', 'forwardDeadLetteredMessagesTo',
    'status', 'enableBatchedOperations', 'userMetadata',
  ],
};

/** The settings fixed once the entity is created. */
export const FIXED_SETTINGS: (keyof ServiceBusEntityConfig)[] = ['requiresSession', 'requiresDuplicateDetection', 'enablePartitioning'];

/** True when a set value differs from the service's default (durations compared as durations). */
function differs(key: keyof ServiceBusEntityConfig, value: unknown, tier?: Tier): boolean {
  if (value === undefined || value === '') return false;
  const defaults = serviceDefaults(tier);
  if (key in defaults) {
    const def = defaults[key as Defaulted];
    if (typeof def === 'string' && typeof value === 'string' && def.startsWith('P')) {
      if (isNever(def)) return !isNever(value);
      return isoToMs(value) !== isoToMs(def);
    }
    return value !== def;
  }
  // No default: forwarding and the description count once set.
  return true;
}

/** How many of a kind's settings (the creation-only ones excepted) differ from the defaults. */
export function changedCount(config: ServiceBusEntityConfig, tier?: Tier): number {
  return KIND_SETTINGS[config.kind].filter(
    (k) =>
      !FIXED_SETTINGS.includes(k) &&
      // The window only counts with duplicate detection.
      !(k === 'duplicateDetectionHistoryTimeWindow' && !config.requiresDuplicateDetection) &&
      differs(k, config[k], tier),
  ).length;
}

/** Drops the settings a kind doesn't have, and the ones left at the service's default, from a config to send. */
export function creationConfig(config: ServiceBusEntityConfig, tier?: Tier): ServiceBusEntityConfig {
  const out: ServiceBusEntityConfig = { kind: config.kind, name: config.name.trim() };
  if (config.kind === 'subscription') out.topicName = config.topicName;
  for (const key of KIND_SETTINGS[config.kind]) {
    const value = config[key];
    if (!differs(key, value, tier)) continue;
    // The window only counts with duplicate detection.
    if (key === 'duplicateDetectionHistoryTimeWindow' && !config.requiresDuplicateDetection) continue;
    (out as unknown as Record<string, unknown>)[key] = typeof value === 'string' ? value.trim() : value;
  }
  // Its default isn't the same everywhere: say it, so the topic is as shown.
  if (config.kind === 'topic') out.supportOrdering = effective(config, 'supportOrdering', tier);
  return out;
}

/**
 * What an edit sends: every editable setting as it now is. A field emptied
 * goes back to the service's default (an update can't leave a setting out);
 * an emptied description or forward is cleared.
 */
export function editConfig(loaded: ServiceBusEntityConfig, config: ServiceBusEntityConfig, tier?: Tier): ServiceBusEntityConfig {
  const out: ServiceBusEntityConfig = { ...config, name: loaded.name, topicName: loaded.topicName };
  const defaults = serviceDefaults(tier);
  for (const key of KIND_SETTINGS[config.kind]) {
    if (FIXED_SETTINGS.includes(key) || out[key] !== undefined) continue;
    if (key === 'userMetadata' || key === 'forwardTo' || key === 'forwardDeadLetteredMessagesTo') {
      if (loaded[key]) (out as unknown as Record<string, unknown>)[key] = '';
    } else if (key in defaults && loaded[key] !== undefined) {
      (out as unknown as Record<string, unknown>)[key] = defaults[key as Defaulted];
    }
  }
  return out;
}

// --- Names -----------------------------------------------------------------

export const NAME_MAX: Record<SbKind, number> = { queue: 260, topic: 260, subscription: 50 };

export type NameCheck =
  | { state: 'empty'; text: string }
  | { state: 'ok'; text: string }
  | { state: 'invalid'; text: string }
  | { state: 'taken'; text: string; existing: EntityNode };

/**
 * Checks a new entity's name as it is typed, against what the sidebar has
 * listed: queues and topics share their names in a namespace, a topic's
 * subscriptions theirs; names don't depend on case.
 */
export function checkName(kind: SbKind, name: string, listed: EntityNode[]): NameCheck {
  const sub = kind === 'subscription';
  const allowed = sub ? 'letters, digits and . - _' : 'letters, digits and . - _ /';
  if (!name) return { state: 'empty', text: `Use ${allowed}, starting and ending with a letter or a digit.` };
  const bad = (sub ? /[^A-Za-z0-9._-]/ : /[^A-Za-z0-9._\-/]/).exec(name);
  if (bad) {
    const shown = bad[0] === ' ' ? 'A space' : `“${bad[0]}”`;
    return { state: 'invalid', text: `${shown} isn’t allowed: use ${allowed}.` };
  }
  if (!/^[A-Za-z0-9]/.test(name) || !/[A-Za-z0-9_]$/.test(name)) {
    return { state: 'invalid', text: 'Start and end with a letter or a digit.' };
  }
  if (name.length > NAME_MAX[kind]) return { state: 'invalid', text: `At most ${NAME_MAX[kind]} characters.` };
  const lower = name.toLowerCase();
  const existing = listed.find((n) => n.name.toLowerCase() === lower);
  if (existing) return { state: 'taken', text: `A ${existing.kind} named ${existing.name} already exists.`, existing };
  return { state: 'ok', text: 'Available' };
}

// --- Choices offered as chips --------------------------------------------------

export interface Choice<T> {
  value: T;
  label: string;
}

export const DURATION_CHOICES: Record<DurationSetting, Choice<string>[]> = {
  defaultMessageTimeToLive: [
    { value: 'PT1H', label: '1 hour' },
    { value: 'P1D', label: '1 day' },
    { value: 'P7D', label: '7 days' },
    { value: 'P14D', label: '14 days' },
    { value: NEVER_ISO, label: 'Never' },
  ],
  lockDuration: [
    { value: 'PT30S', label: '30 s' },
    { value: 'PT1M', label: '1 min' },
    { value: 'PT2M', label: '2 min' },
    { value: 'PT5M', label: '5 min' },
  ],
  autoDeleteOnIdle: [
    { value: 'PT1H', label: '1 hour' },
    { value: 'P1D', label: '1 day' },
    { value: 'P7D', label: '7 days' },
    { value: NEVER_ISO, label: 'Never' },
  ],
  duplicateDetectionHistoryTimeWindow: [
    { value: 'PT1M', label: '1 min' },
    { value: 'PT10M', label: '10 min' },
    { value: 'PT1H', label: '1 hour' },
    { value: 'P1D', label: '1 day' },
  ],
};

export const MAX_DELIVERY_CHOICES = [1, 3, 5, 10, 20];
export const MAX_DELIVERY_RANGE: [number, number] = [1, 2000];

/** Max sizes offered (MB): 1 to 5 GB, and on Premium up to 80 GB. */
export function maxSizeChoices(tier?: Tier): Choice<number>[] {
  const gb = tier === 'Premium' ? [1, 2, 3, 4, 5, 10, 20, 40, 80] : [1, 2, 3, 4, 5];
  return gb.map((n) => ({ value: n * 1024, label: `${n} GB` }));
}

/** Largest message sizes offered on Premium (KB): 1 to 100 MB. */
export const MESSAGE_SIZE_CHOICES: Choice<number>[] = [1, 5, 10, 25, 50, 100].map((n) => ({ value: n * 1024, label: `${n} MB` }));

/** The description's limit, in UTF-8 bytes. */
export const DESCRIPTION_MAX_BYTES = 1024;

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The setting's range and default in words: "5 s to 5 min · default 1 min". */
export function durationHint(key: DurationSetting, tier?: Tier): string {
  return `${limitsWords(durationLimits(key, tier))} · default ${durationWords(serviceDefaults(tier)[key])}`;
}

// --- In words ------------------------------------------------------------------

export function deliveries(n: number): string {
  return `${n} ${n === 1 ? 'delivery' : 'deliveries'}`;
}

/** One line about a new entity, for the banner that follows its creation. */
export function creationSummary(config: ServiceBusEntityConfig, tier?: Tier): string {
  const parts: string[] = [];
  if (config.kind !== 'topic') parts.push(`${deliveries(effective(config, 'maxDeliveryCount', tier))} before dead-letter`);
  const ttl = effective(config, 'defaultMessageTimeToLive', tier);
  parts.push(isNever(ttl) ? 'messages never expire' : `messages expire after ${durationWords(ttl)}`);
  if (config.requiresSession) parts.push('sessions on');
  if (config.requiresDuplicateDetection) parts.push('duplicates dropped');
  if (config.enablePartitioning) parts.push('partitioned');
  if (config.forwardTo) parts.push(`forwards to ${config.forwardTo}`);
  return parts.join(' · ');
}


/** A free name for a copy: "orders-copy", then "orders-copy-2"…, short enough for its kind. */
export function copyName(kind: SbKind, name: string, listed: EntityNode[]): string {
  const taken = new Set(listed.map((n) => n.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '-copy' : `-copy-${i}`;
    const candidate = `${name.slice(0, NAME_MAX[kind] - suffix.length)}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
