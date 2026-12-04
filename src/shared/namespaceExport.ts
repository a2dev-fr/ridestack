// Shape check for namespace export files, shared by the renderer (before the
// import dialog renders the file) and main (before anything is created).
// Keep this file free of Node/Electron imports.
import type { BrokerKind, RabbitMqDefinitions } from './types';

function isNamed(entry: unknown): entry is { name: string } {
  return (
    !!entry &&
    typeof entry === 'object' &&
    typeof (entry as { name?: unknown }).name === 'string' &&
    (entry as { name: string }).name.trim() !== ''
  );
}

/** What is wrong with a parsed namespace export, or null when it can be imported. */
export function namespaceExportProblem(data: unknown): string | null {
  if (!data || typeof data !== 'object') return 'The file does not hold a JSON object.';
  const d = data as { version?: unknown; queues?: unknown; topics?: unknown; exportedAt?: unknown };
  if (d.version !== 1) return 'This file is not a Ridestack namespace export (version 1).';
  if (!Array.isArray(d.queues) || !Array.isArray(d.topics)) return 'The "queues" and "topics" lists are missing.';
  if (d.exportedAt !== undefined && typeof d.exportedAt !== 'string') return '"exportedAt" must be a date string.';
  if (!d.queues.every(isNamed)) return 'Every queue needs a name.';
  for (const topic of d.topics as unknown[]) {
    if (!isNamed(topic)) return 'Every topic needs a name.';
    const subs = (topic as { subscriptions?: unknown }).subscriptions;
    if (subs === undefined) continue;
    if (!Array.isArray(subs)) return `Topic "${topic.name}": "subscriptions" must be a list.`;
    for (const sub of subs as unknown[]) {
      if (!isNamed(sub)) return `Topic "${topic.name}": every subscription needs a name.`;
      const rules = (sub as { rules?: unknown }).rules;
      if (rules === undefined) continue;
      if (!Array.isArray(rules)) return `Subscription "${topic.name}/${sub.name}": "rules" must be a list.`;
      for (const rule of rules as unknown[]) {
        const filter = (rule as { filter?: { type?: unknown } } | null)?.filter;
        if (!isNamed(rule) || !filter || (filter.type !== 'sql' && filter.type !== 'correlation')) {
          return `Subscription "${topic.name}/${sub.name}": every rule needs a name and a SQL or correlation filter.`;
        }
      }
    }
  }
  return null;
}

/** Whether a parsed configuration file holds RabbitMQ definitions rather than a Service Bus export. */
export function isRabbitMqDefinitions(data: unknown): data is RabbitMqDefinitions {
  if (!data || typeof data !== 'object') return false;
  const d = data as { version?: unknown; exchanges?: unknown; bindings?: unknown };
  return d.version === undefined && (Array.isArray(d.exchanges) || Array.isArray(d.bindings));
}

/** What is wrong with parsed RabbitMQ definitions, or null when they can be imported. */
export function rabbitMqDefinitionsProblem(data: unknown): string | null {
  if (!data || typeof data !== 'object') return 'The file does not hold a JSON object.';
  const d = data as Partial<Record<'queues' | 'exchanges' | 'bindings' | 'policies', unknown>>;
  for (const key of ['queues', 'exchanges', 'bindings'] as const) {
    if (d[key] !== undefined && !Array.isArray(d[key])) return `"${key}" must be a list.`;
  }
  if (d.queues === undefined && d.exchanges === undefined && d.bindings === undefined) {
    return 'This file is not RabbitMQ definitions: it has no "queues", "exchanges" or "bindings".';
  }
  if (!((d.queues as unknown[] | undefined) ?? []).every(isNamed)) return 'Every queue needs a name.';
  for (const e of (d.exchanges as unknown[] | undefined) ?? []) {
    if (!isNamed(e) || typeof (e as { type?: unknown }).type !== 'string') return 'Every exchange needs a name and a type.';
  }
  for (const b of (d.bindings as unknown[] | undefined) ?? []) {
    const x = (b ?? {}) as Record<string, unknown>;
    if (typeof x.source !== 'string' || typeof x.destination !== 'string' || !x.destination || (x.destination_type !== 'queue' && x.destination_type !== 'exchange')) {
      return 'Every binding needs a source, a destination and its type (queue or exchange).';
    }
    if (x.routing_key !== undefined && typeof x.routing_key !== 'string') return 'A binding’s routing key must be text.';
  }
  if (d.policies !== undefined) {
    if (!Array.isArray(d.policies)) return '"policies" must be a list.';
    for (const p of d.policies as unknown[]) {
      const x = (p ?? {}) as Record<string, unknown>;
      if (!isNamed(p) || typeof x.pattern !== 'string' || !x.definition || typeof x.definition !== 'object') {
        return 'Every policy needs a name, a pattern and a definition.';
      }
    }
  }
  return null;
}

/** What is wrong with a configuration file for this broker, or null. */
export function configExportProblem(data: unknown, broker: BrokerKind): string | null {
  if (broker === 'rabbitmq') {
    if (data && typeof data === 'object' && (data as { version?: unknown }).version === 1) {
      return 'This file is a Service Bus namespace export: import it into a Service Bus connection.';
    }
    return rabbitMqDefinitionsProblem(data);
  }
  if (isRabbitMqDefinitions(data)) return 'These are RabbitMQ definitions: import them into a RabbitMQ connection.';
  return namespaceExportProblem(data);
}
