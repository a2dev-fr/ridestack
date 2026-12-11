// Entity and rule administration (create / update / delete, namespace export
// and import) on top of ServiceBusAdministrationClient. Only plain DTOs from
// shared/types cross the IPC boundary.
import type {
  CorrelationRuleFilter,
  QueueProperties,
  RuleProperties,
  ServiceBusAdministrationClient,
  SqlRuleAction,
  SqlRuleFilter,
  SubscriptionProperties,
  TopicProperties,
} from '@azure/service-bus';
import type {
  ServiceBusEntityConfig as EntityConfig,
  EntityStatus,
  ImportReport,
  NamespaceExport,
  RuleFilter,
  RuleInfo,
} from '../../../shared/types';
import { namespaceExportProblem } from '../../../shared/namespaceExport';
import { CORRELATION_FIELDS } from '../../../shared/ruleFilters';
import type { SbEntityRef as EntityRef } from './ids';

const EDITABLE_STATUSES: EntityStatus[] = ['Active', 'Disabled', 'SendDisabled', 'ReceiveDisabled'];

function toStatus(status: string | undefined): EntityStatus | undefined {
  return EDITABLE_STATUSES.includes(status as EntityStatus) ? (status as EntityStatus) : undefined;
}

/**
 * Forwarding target as an entity name. The admin API returns it as an
 * absolute URL of this namespace ("https://ns.servicebus.windows.net/orders"):
 * kept as is, an export imported into another namespace would point back here.
 * The SDK prefixes a bare name with the connected namespace when writing.
 */
export function forwardTarget(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const name = decodeURIComponent(new URL(value).pathname.replace(/^\/+/, ''));
    return name || undefined;
  } catch {
    // Not a URL: already a name.
    return value;
  }
}

/** Drops undefined values so an update never blanks a property by accident. */
function defined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function queueConfig(q: QueueProperties): EntityConfig {
  return {
    kind: 'queue',
    name: q.name,
    status: toStatus(q.status),
    lockDuration: q.lockDuration,
    maxDeliveryCount: q.maxDeliveryCount,
    defaultMessageTimeToLive: q.defaultMessageTimeToLive,
    autoDeleteOnIdle: q.autoDeleteOnIdle,
    deadLetteringOnMessageExpiration: q.deadLetteringOnMessageExpiration,
    requiresSession: q.requiresSession,
    enablePartitioning: q.enablePartitioning,
    requiresDuplicateDetection: q.requiresDuplicateDetection,
    duplicateDetectionHistoryTimeWindow: q.duplicateDetectionHistoryTimeWindow,
    maxSizeInMegabytes: q.maxSizeInMegabytes,
    enableBatchedOperations: q.enableBatchedOperations,
    forwardTo: forwardTarget(q.forwardTo),
    forwardDeadLetteredMessagesTo: forwardTarget(q.forwardDeadLetteredMessagesTo),
    userMetadata: q.userMetadata || undefined,
    enableExpress: q.enableExpress || undefined,
  };
}

function topicConfig(t: TopicProperties): EntityConfig {
  return {
    kind: 'topic',
    name: t.name,
    status: toStatus(t.status),
    defaultMessageTimeToLive: t.defaultMessageTimeToLive,
    autoDeleteOnIdle: t.autoDeleteOnIdle,
    enablePartitioning: t.enablePartitioning,
    requiresDuplicateDetection: t.requiresDuplicateDetection,
    duplicateDetectionHistoryTimeWindow: t.duplicateDetectionHistoryTimeWindow,
    maxSizeInMegabytes: t.maxSizeInMegabytes,
    supportOrdering: t.supportOrdering,
    enableBatchedOperations: t.enableBatchedOperations,
    userMetadata: t.userMetadata || undefined,
    enableExpress: t.enableExpress || undefined,
  };
}

function subscriptionConfig(s: SubscriptionProperties): EntityConfig {
  return {
    kind: 'subscription',
    name: s.subscriptionName,
    topicName: s.topicName,
    status: toStatus(s.status),
    lockDuration: s.lockDuration,
    maxDeliveryCount: s.maxDeliveryCount,
    defaultMessageTimeToLive: s.defaultMessageTimeToLive,
    autoDeleteOnIdle: s.autoDeleteOnIdle,
    deadLetteringOnMessageExpiration: s.deadLetteringOnMessageExpiration,
    deadLetteringOnFilterEvaluationExceptions: s.deadLetteringOnFilterEvaluationExceptions,
    requiresSession: s.requiresSession,
    enableBatchedOperations: s.enableBatchedOperations,
    forwardTo: forwardTarget(s.forwardTo),
    forwardDeadLetteredMessagesTo: forwardTarget(s.forwardDeadLetteredMessagesTo),
    userMetadata: s.userMetadata || undefined,
  };
}

export async function getEntityConfig(
  admin: ServiceBusAdministrationClient,
  ref: EntityRef,
): Promise<EntityConfig> {
  // The largest message the entity takes: shown and edited, but left out of exports
  // (only Premium takes it, and an import may go to another tier).
  if (ref.kind === 'queue') {
    const q = await admin.getQueue(ref.name);
    return { ...queueConfig(q), maxMessageSizeInKilobytes: q.maxMessageSizeInKilobytes };
  }
  if (ref.kind === 'topic') {
    const t = await admin.getTopic(ref.name);
    return { ...topicConfig(t), maxMessageSizeInKilobytes: t.maxMessageSizeInKilobytes };
  }
  return subscriptionConfig(await admin.getSubscription(ref.topic, ref.name));
}

export async function createEntity(
  admin: ServiceBusAdministrationClient,
  c: EntityConfig,
): Promise<void> {
  if (c.kind === 'queue') {
    await admin.createQueue(
      c.name,
      defined({
        status: c.status,
        lockDuration: c.lockDuration,
        maxDeliveryCount: c.maxDeliveryCount,
        defaultMessageTimeToLive: c.defaultMessageTimeToLive,
        autoDeleteOnIdle: c.autoDeleteOnIdle,
        deadLetteringOnMessageExpiration: c.deadLetteringOnMessageExpiration,
        requiresSession: c.requiresSession,
        enablePartitioning: c.enablePartitioning,
        requiresDuplicateDetection: c.requiresDuplicateDetection,
        duplicateDetectionHistoryTimeWindow: c.duplicateDetectionHistoryTimeWindow,
        maxSizeInMegabytes: c.maxSizeInMegabytes,
        enableBatchedOperations: c.enableBatchedOperations,
        forwardTo: c.forwardTo,
        forwardDeadLetteredMessagesTo: c.forwardDeadLetteredMessagesTo,
        userMetadata: c.userMetadata,
        maxMessageSizeInKilobytes: c.maxMessageSizeInKilobytes,
        enableExpress: c.enableExpress,
      }),
    );
    return;
  }
  if (c.kind === 'topic') {
    await admin.createTopic(
      c.name,
      defined({
        status: c.status,
        defaultMessageTimeToLive: c.defaultMessageTimeToLive,
        autoDeleteOnIdle: c.autoDeleteOnIdle,
        enablePartitioning: c.enablePartitioning,
        requiresDuplicateDetection: c.requiresDuplicateDetection,
        duplicateDetectionHistoryTimeWindow: c.duplicateDetectionHistoryTimeWindow,
        maxSizeInMegabytes: c.maxSizeInMegabytes,
        supportOrdering: c.supportOrdering,
        enableBatchedOperations: c.enableBatchedOperations,
        userMetadata: c.userMetadata,
        maxMessageSizeInKilobytes: c.maxMessageSizeInKilobytes,
        enableExpress: c.enableExpress,
      }),
    );
    return;
  }
  if (!c.topicName) throw new Error('A subscription needs its topic name');
  await admin.createSubscription(
    c.topicName,
    c.name,
    defined({
      status: c.status,
      lockDuration: c.lockDuration,
      maxDeliveryCount: c.maxDeliveryCount,
      defaultMessageTimeToLive: c.defaultMessageTimeToLive,
      autoDeleteOnIdle: c.autoDeleteOnIdle,
      deadLetteringOnMessageExpiration: c.deadLetteringOnMessageExpiration,
      deadLetteringOnFilterEvaluationExceptions: c.deadLetteringOnFilterEvaluationExceptions,
      requiresSession: c.requiresSession,
      enableBatchedOperations: c.enableBatchedOperations,
      forwardTo: c.forwardTo,
      forwardDeadLetteredMessagesTo: c.forwardDeadLetteredMessagesTo,
      userMetadata: c.userMetadata,
      // Its first rule in the same call: it never takes every message, even for a moment.
      defaultRuleOptions: c.rule
        ? { name: c.rule.name, filter: toSdkFilter(c.rule.filter), ...defined({ action: toSdkAction(c.rule) }) }
        : undefined,
    }),
  );
  if (c.rule) await ensureFirstRule(admin, c.topicName, c.name, c.rule);
}

/** A rule as one string: its name, filter and action, spacing and key order aside. */
function canonicalRule(r: RuleInfo): string {
  const entries = (m: Record<string, unknown> | undefined): [string, unknown][] =>
    Object.entries(m ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const words = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const f = r.filter;
  const filter =
    f.type === 'sql'
      ? ['sql', words(f.sqlExpression), entries(f.sqlParameters)]
      : ['correlation', CORRELATION_FIELDS.map(([k]) => f[k] ?? ''), entries(f.applicationProperties)];
  return JSON.stringify([r.name, filter, words(r.action), entries(r.actionParameters)]);
}

function sameRule(a: RuleInfo, b: RuleInfo): boolean {
  return canonicalRule(a) === canonicalRule(b);
}

/**
 * Emulators ignore the rule given with a new subscription and add the
 * catch-all $Default instead: put the asked rule in its place, so the
 * subscription doesn't take every message.
 */
async function ensureFirstRule(
  admin: ServiceBusAdministrationClient,
  topic: string,
  subscription: string,
  rule: RuleInfo,
): Promise<void> {
  const rules = await listRules(admin, topic, subscription).catch(() => null);
  if (rules && rules.length === 1 && sameRule(rules[0], rule)) return;
  for (const r of rules ?? [{ name: '$Default' } as RuleInfo]) {
    if (r.name === '$Default' || r.name === rule.name) await deleteRule(admin, topic, subscription, r.name).catch(() => undefined);
  }
  try {
    await createRule(admin, topic, subscription, rule);
  } catch (err) {
    throw new Error(`The subscription ${subscription} was created, but not its rule ${rule.name}: ${(err as Error)?.message ?? String(err)}`, { cause: err });
  }
}

/**
 * Applies the editable fields onto the entity's current properties (the
 * update API takes the whole object). Creation-only flags are left alone.
 */
export async function updateEntity(
  admin: ServiceBusAdministrationClient,
  c: EntityConfig,
): Promise<void> {
  if (c.kind === 'queue') {
    const q = await admin.getQueue(c.name);
    Object.assign(
      q,
      defined({
        status: c.status,
        lockDuration: c.lockDuration,
        maxDeliveryCount: c.maxDeliveryCount,
        defaultMessageTimeToLive: c.defaultMessageTimeToLive,
        autoDeleteOnIdle: c.autoDeleteOnIdle,
        deadLetteringOnMessageExpiration: c.deadLetteringOnMessageExpiration,
        duplicateDetectionHistoryTimeWindow: c.duplicateDetectionHistoryTimeWindow,
        maxSizeInMegabytes: c.maxSizeInMegabytes,
        enableBatchedOperations: c.enableBatchedOperations,
        userMetadata: c.userMetadata,
        maxMessageSizeInKilobytes: c.maxMessageSizeInKilobytes,
        enableExpress: c.enableExpress,
      }),
      // Empty string clears forwarding.
      { forwardTo: c.forwardTo || undefined, forwardDeadLetteredMessagesTo: c.forwardDeadLetteredMessagesTo || undefined },
    );
    await admin.updateQueue(q);
    return;
  }
  if (c.kind === 'topic') {
    const t = await admin.getTopic(c.name);
    Object.assign(
      t,
      defined({
        status: c.status,
        defaultMessageTimeToLive: c.defaultMessageTimeToLive,
        autoDeleteOnIdle: c.autoDeleteOnIdle,
        duplicateDetectionHistoryTimeWindow: c.duplicateDetectionHistoryTimeWindow,
        maxSizeInMegabytes: c.maxSizeInMegabytes,
        supportOrdering: c.supportOrdering,
        enableBatchedOperations: c.enableBatchedOperations,
        userMetadata: c.userMetadata,
        maxMessageSizeInKilobytes: c.maxMessageSizeInKilobytes,
        enableExpress: c.enableExpress,
      }),
    );
    await admin.updateTopic(t);
    return;
  }
  if (!c.topicName) throw new Error('A subscription needs its topic name');
  const s = await admin.getSubscription(c.topicName, c.name);
  Object.assign(
    s,
    defined({
      status: c.status,
      lockDuration: c.lockDuration,
      maxDeliveryCount: c.maxDeliveryCount,
      defaultMessageTimeToLive: c.defaultMessageTimeToLive,
      autoDeleteOnIdle: c.autoDeleteOnIdle,
      deadLetteringOnMessageExpiration: c.deadLetteringOnMessageExpiration,
      deadLetteringOnFilterEvaluationExceptions: c.deadLetteringOnFilterEvaluationExceptions,
      enableBatchedOperations: c.enableBatchedOperations,
      userMetadata: c.userMetadata,
    }),
    { forwardTo: c.forwardTo || undefined, forwardDeadLetteredMessagesTo: c.forwardDeadLetteredMessagesTo || undefined },
  );
  await admin.updateSubscription(s);
}

export async function deleteEntity(
  admin: ServiceBusAdministrationClient,
  ref: EntityRef,
): Promise<void> {
  if (ref.kind === 'queue') await admin.deleteQueue(ref.name);
  else if (ref.kind === 'topic') await admin.deleteTopic(ref.name);
  else await admin.deleteSubscription(ref.topic, ref.name);
}

// --- Rules -------------------------------------------------------------------

function toRuleInfo(r: RuleProperties): RuleInfo {
  const f = r.filter;
  const filter: RuleFilter =
    'sqlExpression' in f
      ? {
          type: 'sql',
          sqlExpression: (f as SqlRuleFilter).sqlExpression,
          ...defined({ sqlParameters: nonEmpty((f as SqlRuleFilter).sqlParameters) }),
        }
      : {
          type: 'correlation',
          ...defined({
            correlationId: (f as CorrelationRuleFilter).correlationId,
            messageId: (f as CorrelationRuleFilter).messageId,
            to: (f as CorrelationRuleFilter).to,
            replyTo: (f as CorrelationRuleFilter).replyTo,
            subject: (f as CorrelationRuleFilter).subject,
            sessionId: (f as CorrelationRuleFilter).sessionId,
            replyToSessionId: (f as CorrelationRuleFilter).replyToSessionId,
            contentType: (f as CorrelationRuleFilter).contentType,
          }),
          applicationProperties: (f as CorrelationRuleFilter).applicationProperties as
            | Record<string, string | number | boolean>
            | undefined,
        };
  const action = r.action?.sqlExpression?.trim();
  return defined({
    name: r.name,
    filter,
    action: action || undefined,
    actionParameters: action ? nonEmpty(r.action?.sqlParameters) : undefined,
  }) as RuleInfo;
}

/** A parameter map, or undefined when it has none. */
function nonEmpty<T extends object>(map: T | undefined): T | undefined {
  return map && Object.keys(map).length > 0 ? map : undefined;
}

function toSdkFilter(filter: RuleFilter): SqlRuleFilter | CorrelationRuleFilter {
  if (filter.type === 'sql') return defined({ sqlExpression: filter.sqlExpression, sqlParameters: filter.sqlParameters }) as SqlRuleFilter;
  const rest: Partial<RuleFilter> = { ...filter };
  delete rest.type;
  return defined(rest) as CorrelationRuleFilter;
}

/** The rule's SQL action with its parameters, or undefined when it has none. */
function toSdkAction(rule: RuleInfo): SqlRuleAction | undefined {
  const expression = rule.action?.trim();
  return expression ? (defined({ sqlExpression: expression, sqlParameters: rule.actionParameters }) as SqlRuleAction) : undefined;
}

export async function listRules(
  admin: ServiceBusAdministrationClient,
  topic: string,
  subscription: string,
): Promise<RuleInfo[]> {
  const rules: RuleInfo[] = [];
  for await (const r of admin.listRules(topic, subscription)) rules.push(toRuleInfo(r));
  return rules;
}

export async function createRule(
  admin: ServiceBusAdministrationClient,
  topic: string,
  subscription: string,
  rule: RuleInfo,
): Promise<void> {
  const filter = toSdkFilter(rule.filter);
  const action = toSdkAction(rule);
  if (action) {
    await admin.createRule(topic, subscription, rule.name, filter, action);
  } else {
    await admin.createRule(topic, subscription, rule.name, filter);
  }
}

/** Replaces the filter and action of an existing rule (its name stays). */
export async function updateRule(
  admin: ServiceBusAdministrationClient,
  topic: string,
  subscription: string,
  rule: RuleInfo,
): Promise<void> {
  const current = await admin.getRule(topic, subscription, rule.name);
  current.filter = toSdkFilter(rule.filter);
  // No SQL expression: the SDK sends an empty action, which removes the old one.
  current.action = toSdkAction(rule) ?? { sqlExpression: undefined };
  await admin.updateRule(topic, subscription, current);
}

export async function deleteRule(
  admin: ServiceBusAdministrationClient,
  topic: string,
  subscription: string,
  ruleName: string,
): Promise<void> {
  await admin.deleteRule(topic, subscription, ruleName);
}

// --- Namespace export / import --------------------------------------------------

export async function exportNamespace(
  admin: ServiceBusAdministrationClient,
  namespace: string | undefined,
): Promise<NamespaceExport> {
  const queues: EntityConfig[] = [];
  for await (const q of admin.listQueues()) queues.push(queueConfig(q));
  const topics: NamespaceExport['topics'] = [];
  for await (const t of admin.listTopics()) {
    const subscriptions: NamespaceExport['topics'][number]['subscriptions'] = [];
    for await (const s of admin.listSubscriptions(t.name)) {
      subscriptions.push({
        ...subscriptionConfig(s),
        rules: await listRules(admin, t.name, s.subscriptionName),
      });
    }
    topics.push({ ...topicConfig(t), subscriptions });
  }
  return { version: 1, exportedAt: new Date().toISOString(), namespace, queues, topics };
}

/**
 * Creates what's missing; existing entities are left untouched (reported as
 * skipped). Forwarding is set in a second pass, once every entity exists: a
 * queue forwarding to a topic (created after the queues) would otherwise fail.
 */
export async function importNamespace(
  admin: ServiceBusAdministrationClient,
  data: NamespaceExport,
  onProgress?: ImportProgress,
): Promise<ImportReport> {
  const problem = namespaceExportProblem(data);
  if (problem) throw new Error(problem);
  const report: ImportReport = { created: [], skipped: [], failed: [] };
  const fail = (label: string, err: unknown): void => {
    report.failed.push({ name: label, error: (err as Error)?.message ?? String(err) });
  };
  const total =
    data.queues.length + data.topics.reduce((n, t) => n + 1 + (t.subscriptions?.length ?? 0), 0);
  let done = 0;
  const attempt = async (label: string, fn: () => Promise<boolean>): Promise<boolean> => {
    onProgress?.(done++, total, label);
    try {
      const created = await fn();
      (created ? report.created : report.skipped).push(label);
      return created;
    } catch (err) {
      fail(label, err);
      return false;
    }
  };
  const forwarding: { label: string; config: EntityConfig }[] = [];
  const withoutForwarding = (c: EntityConfig): EntityConfig => ({
    ...c,
    forwardTo: undefined,
    forwardDeadLetteredMessagesTo: undefined,
  });
  const queueForwarding = (label: string, config: EntityConfig): void => {
    if (config.forwardTo || config.forwardDeadLetteredMessagesTo) {
      forwarding.push({
        label,
        config: {
          ...config,
          forwardTo: forwardTarget(config.forwardTo),
          forwardDeadLetteredMessagesTo: forwardTarget(config.forwardDeadLetteredMessagesTo),
        },
      });
    }
  };

  for (const q of data.queues) {
    const config: EntityConfig = { ...q, kind: 'queue' };
    const created = await attempt(`queue ${q.name}`, async () => {
      if (await admin.queueExists(q.name)) return false;
      await createEntity(admin, withoutForwarding(config));
      return true;
    });
    if (created) queueForwarding(`queue ${q.name}`, config);
  }
  for (const t of data.topics) {
    await attempt(`topic ${t.name}`, async () => {
      if (await admin.topicExists(t.name)) return false;
      await createEntity(admin, { ...t, kind: 'topic' });
      return true;
    });
    for (const s of t.subscriptions ?? []) {
      const label = `subscription ${t.name}/${s.name}`;
      const config: EntityConfig = { ...s, kind: 'subscription', topicName: t.name };
      const created = await attempt(label, async () => {
        if (await admin.subscriptionExists(t.name, s.name)) return false;
        await createEntity(admin, withoutForwarding(config));
        return true;
      });
      if (!created) continue;
      queueForwarding(label, config);
      // The service adds a catch-all "$Default" rule; the exported rules
      // (which include "$Default" when it existed) replace it as a set, even
      // an empty one. Without a "rules" list (hand-written file) it stays.
      if (Array.isArray(s.rules)) {
        try {
          await admin.deleteRule(t.name, s.name, '$Default').catch(() => undefined);
          for (const r of s.rules) await createRule(admin, t.name, s.name, r);
        } catch (err) {
          fail(`rules of ${label} (the subscription was created)`, err);
        }
      }
    }
  }
  for (const { label, config } of forwarding) {
    try {
      await updateEntity(admin, config);
    } catch (err) {
      fail(`forwarding of ${label} (the entity was created)`, err);
    }
  }
  onProgress?.(total, total, '');
  return report;
}

/** How an import goes: entities done of total, and the one being created ("topic events"). */
export type ImportProgress = (done: number, total: number, label: string) => void;
