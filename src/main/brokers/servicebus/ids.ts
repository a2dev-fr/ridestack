// Service Bus entities as EntityIds and EntityNodes. Queue and topic names
// may contain "/", subscription names can't: a subscription id splits on its
// last "/".
import type { EntityId, EntityKind, EntityNode, EntityParentRef } from '../../../shared/types';

export type SbEntityRef =
  | { kind: 'queue'; name: string }
  | { kind: 'topic'; name: string }
  | { kind: 'subscription'; topic: string; name: string };

/** Where messages are read: a queue, or a subscription of a topic. */
export type PeekTarget = { queue: string } | { topic: string; subscription: string };

export function sbEntityId(ref: SbEntityRef): EntityId {
  switch (ref.kind) {
    case 'queue':
      return `q:${ref.name}`;
    case 'topic':
      return `t:${ref.name}`;
    case 'subscription':
      return `s:${ref.topic}/${ref.name}`;
  }
}

export function parseSbEntityId(id: EntityId): SbEntityRef {
  if (typeof id === 'string' && id.length > 2 && id[1] === ':') {
    const rest = id.slice(2);
    if (id[0] === 'q') return { kind: 'queue', name: rest };
    if (id[0] === 't') return { kind: 'topic', name: rest };
    const slash = rest.lastIndexOf('/');
    if (id[0] === 's' && slash > 0 && slash < rest.length - 1) {
      return { kind: 'subscription', topic: rest.slice(0, slash), name: rest.slice(slash + 1) };
    }
  }
  throw new Error(`Not a Service Bus entity: ${String(id)}`);
}

/** A queue or subscription id as the target messages are read from. */
export function peekTargetOf(id: EntityId): PeekTarget {
  const ref = parseSbEntityId(id);
  if (ref.kind === 'queue') return { queue: ref.name };
  if (ref.kind === 'subscription') return { topic: ref.topic, subscription: ref.name };
  throw new Error('Messages are read from a queue or a subscription, not a topic.');
}

/** The queue or topic a message sent to `id` goes to. */
export function sendTargetOf(id: EntityId): string {
  const ref = parseSbEntityId(id);
  if (ref.kind === 'subscription') throw new Error('Messages are sent to a queue or a topic, not a subscription.');
  return ref.name;
}

export function sbEntityIdOf(kind: EntityKind, name: string): EntityId {
  if (kind === 'queue' || kind === 'topic') return sbEntityId({ kind, name });
  throw new Error(`A ${kind} can't be found by its name alone.`);
}

export function queueNode(name: string, counts?: EntityNode['counts']): EntityNode {
  return { id: sbEntityId({ kind: 'queue', name }), kind: 'queue', name, browsable: true, sendable: true, counts };
}

export function topicNode(name: string): EntityNode {
  return {
    id: sbEntityId({ kind: 'topic', name }),
    kind: 'topic',
    name,
    browsable: false,
    sendable: true,
    childKind: 'subscription',
  };
}

export function subscriptionNode(topic: string, name: string, counts?: EntityNode['counts']): EntityNode {
  const parent: EntityParentRef = { id: sbEntityId({ kind: 'topic', name: topic }), kind: 'topic', name: topic };
  return {
    id: sbEntityId({ kind: 'subscription', topic, name }),
    kind: 'subscription',
    name,
    parent,
    browsable: true,
    sendable: false,
    counts,
  };
}

/** A node for a ref (no counts). */
export function sbNode(ref: SbEntityRef): EntityNode {
  if (ref.kind === 'queue') return queueNode(ref.name);
  if (ref.kind === 'topic') return topicNode(ref.name);
  return subscriptionNode(ref.topic, ref.name);
}
