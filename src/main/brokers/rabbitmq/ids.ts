// RabbitMQ entities as EntityIds: "rq:<queue>" and "rx:<exchange>".
import type { EntityId } from '../../../shared/types';

export type RabbitRef = { kind: 'queue'; name: string } | { kind: 'exchange'; name: string };

export function queueId(name: string): EntityId {
  return `rq:${name}`;
}

export function exchangeId(name: string): EntityId {
  return `rx:${name}`;
}

export function parseRabbitId(id: EntityId): RabbitRef {
  if (typeof id === 'string' && id.startsWith('rq:')) return { kind: 'queue', name: id.slice(3) };
  if (typeof id === 'string' && id.startsWith('rx:')) return { kind: 'exchange', name: id.slice(3) };
  throw new Error(`Not a RabbitMQ entity: ${String(id)}`);
}

export function queueNameOf(id: EntityId): string {
  const ref = parseRabbitId(id);
  if (ref.kind !== 'queue') throw new Error('Messages are read from a queue.');
  return ref.name;
}
