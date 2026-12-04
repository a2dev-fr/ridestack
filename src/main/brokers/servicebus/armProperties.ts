// An entity's Properties tab read through Azure Resource Manager (Entra ID accounts that Service
// Bus's admin API refuses: Reader, the data roles). The same groups and labels as the admin
// API's (ServiceBusProvider), from ARM's names, which are the same as the SDK's but for the
// forwarding targets (entity names here) and the dates (createdAt, updatedAt, accessedAt).
import type { EntityKind, EntityProperty } from '../../../shared/types';
import type { ArmEntity } from '../../azure/arm';

const GENERAL = 'General';
const HANDLING = 'Message handling';
const FORWARDING = 'Forwarding';
const COUNTS = 'Message counts';

function words(value: string): string {
  const s = value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Properties of a queue (kind 'queue'), topic or subscription as ARM gives them. */
export function armEntityProperties(kind: EntityKind, entity: ArmEntity): EntityProperty[] {
  const p = entity.properties;
  const str = (key: string): string | undefined => (typeof p[key] === 'string' ? (p[key] as string) : undefined);
  const num = (key: string): number | undefined => (typeof p[key] === 'number' ? (p[key] as number) : undefined);
  const bool = (key: string): boolean | undefined => (typeof p[key] === 'boolean' ? (p[key] as boolean) : undefined);
  const list: EntityProperty[] = [];
  const add = (label: string, value: string | number | boolean | undefined, category: string, format?: EntityProperty['format']): void => {
    if (value === undefined || value === '') return;
    list.push({ label, value: String(value), category, ...(format ? { format } : {}) });
  };

  add('Status', words(str('status') ?? 'Unknown'), GENERAL);
  add('Created', str('createdAt'), GENERAL, 'date');
  add('Updated', str('updatedAt'), GENERAL, 'date');
  add('Last accessed', str('accessedAt'), GENERAL, 'date');
  if (kind !== 'subscription') {
    add('Size', num('sizeInBytes'), GENERAL, 'bytes');
    const maxMb = num('maxSizeInMegabytes');
    add('Max size', maxMb === undefined ? undefined : maxMb * 1024 * 1024, GENERAL, 'bytes');
    add('Partitioning', bool('enablePartitioning'), GENERAL, 'bool');
  }
  if (kind === 'topic') add('Subscriptions', num('subscriptionCount'), GENERAL, 'count');

  if (kind !== 'topic') {
    add('Max delivery count', num('maxDeliveryCount'), HANDLING, 'count');
    add('Lock duration', str('lockDuration'), HANDLING, 'duration');
  }
  add('Default time to live', str('defaultMessageTimeToLive'), HANDLING, 'duration');
  if (kind !== 'topic') add('Dead-letter on expiration', bool('deadLetteringOnMessageExpiration'), HANDLING, 'bool');
  if (kind === 'subscription') add('Dead-letter on filter errors', bool('deadLetteringOnFilterEvaluationExceptions'), HANDLING, 'bool');
  add('Requires session', bool('requiresSession'), HANDLING, 'bool');
  if (kind !== 'subscription') {
    const dup = bool('requiresDuplicateDetection');
    if (dup !== undefined) add('Duplicate detection', dup ? (str('duplicateDetectionHistoryTimeWindow') ?? 'On') : 'Off', HANDLING, dup && str('duplicateDetectionHistoryTimeWindow') ? 'duration' : undefined);
  }
  add('Delete when idle for', str('autoDeleteOnIdle'), HANDLING, 'duration');
  const maxKb = num('maxMessageSizeInKilobytes');
  add('Max message size', maxKb === undefined ? undefined : maxKb * 1024, HANDLING, 'bytes');
  add('Batched operations', bool('enableBatchedOperations'), HANDLING, 'bool');
  if (kind === 'topic') add('Support ordering', bool('supportOrdering'), HANDLING, 'bool');

  if (kind !== 'topic') {
    list.push(
      { label: 'Forward messages to', value: str('forwardTo') || 'None', category: FORWARDING },
      { label: 'Forward dead-letters to', value: str('forwardDeadLetteredMessagesTo') || 'None', category: FORWARDING },
    );
  }

  const c = entity.counts;
  if (c) {
    if (kind !== 'topic') {
      add('Active', c.active, COUNTS, 'count');
      add('Dead-letter', c.deadLetter, COUNTS, 'count');
    }
    add('Scheduled', c.scheduled, COUNTS, 'count');
    if (kind !== 'topic') add('Transfer dead-letter', c.transferDeadLetter, COUNTS, 'count');
  }
  list.push({ label: 'Read through', value: 'Azure Resource Manager', category: GENERAL });
  return list;
}
