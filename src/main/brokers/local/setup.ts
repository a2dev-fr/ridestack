// Filling local brokers: a new one from a saved connection or a definition
// file, and the operations that rebuild one (empty it, copy its source again).
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { connectionsStore } from '../../services/ConnectionsStore';
import { ServiceBusProvider } from '../servicebus/ServiceBusProvider';
import { connectSession } from '../session';
import { toMainError } from '../engine/errors';
import { localBrokers } from './LocalBrokers';
import { namespaceExportProblem } from '../../../shared/namespaceExport';
import {
  LOCAL_COPY_MESSAGES,
  PROD_ENVIRONMENT_ID,
  type ConnectResult,
  type LocalBrokerCreateInput,
  type LocalSetupProgress,
  type LocalSetupStep,
  type NamespaceExport,
  type SavedConnection,
} from '../../../shared/types';

/** What a new local broker is filled with, kept from its creation until it is set up. */
interface Plan {
  source: 'empty' | 'copy' | 'file';
  copyFrom?: string;
  copyMessages: boolean;
  definition?: NamespaceExport;
}

const plans = new Map<string, Plan>();
/** Setups being run: deleting the broker meanwhile stops them between steps. */
const cancelled = new Set<string>();

let emit: (progress: LocalSetupProgress) => void = () => undefined;

export function onSetupProgress(listener: (progress: LocalSetupProgress) => void): void {
  emit = listener;
}

function isProd(connectionId: string): boolean {
  return connectionsStore.list().find((c) => c.id === connectionId)?.environment === PROD_ENVIRONMENT_ID;
}

/** A Service Bus connection to copy, checked: saved and Service Bus (another local broker too). */
function copySource(id: string | undefined): SavedConnection {
  const c = connectionsStore.list().find((x) => x.id === id);
  if (!c || c.broker !== 'servicebus' || c.unreadable) throw new Error('Pick a saved Service Bus connection to copy.');
  return c;
}

/** The secret to read a copied connection with; a local broker copied starts first. */
async function sourceSecret(id: string | undefined): ReturnType<typeof connectionsStore.secretFor> {
  const c = copySource(id);
  if (c.local) await localBrokers.start(c.id);
  return connectionsStore.secretFor(c.id);
}

/** Saves the new local broker; setUp then starts and fills it. Free, as starting one. */
export async function createLocalBroker(input: LocalBrokerCreateInput): Promise<SavedConnection> {
  const kind = input?.source;
  if (kind !== 'empty' && kind !== 'copy' && kind !== 'file') throw new Error('Pick what to start from.');
  let definition: NamespaceExport | undefined;
  let source: Parameters<typeof connectionsStore.createLocal>[0]['source'] = { kind: 'empty' };
  if (kind === 'copy') {
    const from = copySource(input.copyFrom);
    source = { kind: 'copy', connectionId: from.id, label: from.label, at: Date.now() };
  } else if (kind === 'file') {
    const problem = namespaceExportProblem(input.definition);
    if (problem) throw new Error(problem);
    definition = input.definition;
    source = { kind: 'file', fileName: String(input.fileName ?? 'definition.json').slice(0, 260), at: Date.now() };
  }
  const saved = await connectionsStore.createLocal({
    label: String(input.label ?? ''),
    port: input.port,
    onQuit: input.onQuit,
    autoCreate: input.autoCreate === true,
    source,
  });
  plans.set(saved.id, {
    source: kind,
    copyFrom: kind === 'copy' ? input.copyFrom : undefined,
    // Never the messages of a production connection.
    copyMessages: kind === 'copy' && input.copyMessages === true && !isProd(input.copyFrom ?? ''),
    definition,
  });
  return saved;
}

export function cancelSetup(id: string): void {
  if (plans.has(id)) cancelled.add(id);
}

/** A temporary connection, closed once `work` is done. */
async function withProvider<T>(secret: Parameters<ServiceBusProvider['connect']>[0], work: (p: ServiceBusProvider) => Promise<T>): Promise<T> {
  const provider = new ServiceBusProvider();
  try {
    await provider.connect(secret);
    return await work(provider);
  } finally {
    await provider.dispose().catch(() => undefined);
  }
}

function counts(data: NamespaceExport): NonNullable<LocalSetupProgress['read']> {
  const subscriptions = data.topics.flatMap((t) => t.subscriptions ?? []);
  return {
    queues: data.queues.length,
    topics: data.topics.length,
    subscriptions: subscriptions.length,
    rules: subscriptions.reduce((n, s) => n + (s.rules?.length ?? 0), 0),
  };
}

/** Setups running, with their last progress (an assistant asks how one goes). */
const running = new Map<string, LocalSetupProgress>();

/** How the setup of a new local broker goes, while it runs. */
export function setupProgress(id: string): LocalSetupProgress | undefined {
  return running.get(id);
}

/** A setup's progress, sent to the window as it goes. */
function tracker(id: string) {
  const progress: LocalSetupProgress = { id, step: 'start', finished: {} };
  let stepStarted = Date.now();
  const report = (extra: Partial<LocalSetupProgress> = {}): void => {
    const now = { ...progress, ...extra };
    running.set(id, now);
    emit(now);
  };
  const step = (next: LocalSetupStep): void => {
    if (cancelled.has(id)) throw new Error('Cancelled');
    progress.finished = { ...progress.finished, [progress.step]: Date.now() - stepStarted };
    progress.step = next;
    progress.done = undefined;
    progress.total = undefined;
    progress.detail = undefined;
    stepStarted = Date.now();
    report();
  };
  return { progress, report, step };
}

/** Starts a new local broker and fills it as planned (structure, messages). */
async function fill(id: string, t: ReturnType<typeof tracker>): Promise<void> {
  const plan = plans.get(id) ?? { source: 'empty', copyMessages: false };
  const { progress, report, step } = t;
  report();
  await localBrokers.start(id);
  const local = await connectionsStore.secretFor(id);
  let data: NamespaceExport | undefined = plan.definition;
  if (plan.source === 'copy') {
    step('read');
    data = await withProvider(await sourceSecret(plan.copyFrom), (p) => p.exportNamespace());
  }
  if (data) {
    progress.read = counts(data);
    step('create');
    const structure = data;
    await withProvider(local, (p) =>
      p.importNamespace(structure, (done, total, label) => {
        report({ done, total, detail: label });
      }),
    );
  }
  if (plan.copyMessages && data && data.queues.length > 0) {
    step('messages');
    const queues = data.queues.map((q) => q.name);
    await withProvider(await sourceSecret(plan.copyFrom), (source) =>
      withProvider(local, (target) =>
        source.copyQueueMessagesTo(target, queues, LOCAL_COPY_MESSAGES, (done, queue) => {
          report({ done, total: queues.length, detail: queue ? `queue ${queue}` : undefined });
        }),
      ),
    );
  }
  plans.delete(id);
}

/** Starts a new local broker, fills it as planned and connects the tab. */
export async function setUpLocalBroker(id: string, sessionId: string): Promise<ConnectResult> {
  const t = tracker(id);
  try {
    await fill(id, t);
    t.step('connect');
    const provider = await connectSession(sessionId, await connectionsStore.secretFor(id), id);
    try {
      connectionsStore.markUsed(id);
    } catch {
      // Deleted meanwhile.
    }
    t.step('connect');
    return { ok: true, namespace: provider.displayName(), info: provider.info() };
  } catch (err) {
    if (cancelled.has(id)) {
      t.report({ error: 'Cancelled' });
      return { ok: false, error: 'Cancelled' };
    }
    const failure = toMainError(err, 'local:setUp', 'servicebus').toDto();
    t.report({ error: failure.message });
    return { ok: false, error: failure.message, failure };
  } finally {
    cancelled.delete(id);
    running.delete(id);
  }
}

/** Fills a new local broker no tab waits for (an assistant created it); throws when it fails. */
export async function fillLocalBroker(id: string): Promise<NonNullable<LocalSetupProgress['read']> | undefined> {
  const t = tracker(id);
  try {
    await fill(id, t);
    return t.progress.read;
  } catch (err) {
    const error = cancelled.has(id) ? 'Cancelled' : (err as Error).message;
    t.report({ error });
    throw new Error(error);
  } finally {
    cancelled.delete(id);
    running.delete(id);
  }
}

/** The structure of a running local broker (queues, topics, subscriptions, rules). */
export async function exportLocalBroker(id: string): Promise<NamespaceExport> {
  await localBrokers.start(id);
  return withProvider(await connectionsStore.secretFor(id), (p) => p.exportNamespace());
}

/** Stops it, forgets its state and starts it again with `data` as its structure. */
async function rebuild(id: string, data: NamespaceExport): Promise<void> {
  const broker = connectionsStore.localBroker(id);
  if (!broker) throw new Error('This local broker no longer exists.');
  // Kept next to the state, in case the import fails half way.
  writeFileSync(path.join(broker.dataDir, 'structure-before-rebuild.json'), JSON.stringify(data, null, 2));
  await localBrokers.stop(id);
  localBrokers.wipe(id);
  await localBrokers.start(id);
  const report = await withProvider(await connectionsStore.secretFor(id), (p) => p.importNamespace(data));
  if (report.failed.length > 0) {
    throw new Error(`${report.failed.length} could not be created again, first: ${report.failed[0].name} (${report.failed[0].error})`);
  }
}

/** Deletes every message, keeps queues, topics, subscriptions and rules. */
export async function emptyLocalBroker(id: string): Promise<void> {
  await rebuild(id, await exportLocalBroker(id));
}

/** Replaces the structure with the copied connection's current one; messages are deleted. */
export async function recopyLocalBroker(id: string): Promise<void> {
  const broker = connectionsStore.localBroker(id);
  if (broker?.source.kind !== 'copy') throw new Error('This local broker wasn’t copied from a connection.');
  const from = copySource(broker.source.connectionId);
  const data = await withProvider(await sourceSecret(from.id), (p) => p.exportNamespace());
  await rebuild(id, data);
  connectionsStore.updateLocalSource(id, { kind: 'copy', connectionId: from.id, label: from.label, at: Date.now() });
}
