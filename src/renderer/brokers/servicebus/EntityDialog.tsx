import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Link,
  Spinner,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  DocumentCopy20Regular,
  Info16Regular,
  LockClosed12Regular,
  TableSimple20Regular,
  TextNumberListLtr20Regular,
} from '@fluentui/react-icons';
import type { EntityNode, EntityParentRef, EntityRef, ServiceBusEntityConfig } from '../../../shared/types';
import type { AppError } from '../../../shared/errors';
import { durationWords } from '../../../shared/durations';
import { entityLabel, type BrokerState } from '../../hooks/useBroker';
import { useCapabilities } from '../../hooks/useBrokerInfo';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { EnvironmentBar } from '../../components/NameConfirmation';
import { EntityIcon } from '../../components/EntityIcon';
import { LoadError } from '../../components/LoadError';
import { Segmented } from '../../components/Segmented';
import { causeLine } from '../../errorText';
import { AllSettings } from './AllSettings';
import { EntityFlow } from './EntityFlow';
import { FilterEditor } from './FilterEditor';
import { PlainWords } from './PlainWords';
import { SubscriptionsSection, defaultSubscriptions, subscriptionsProblem, type SubscriptionDraft } from './SubscriptionsSection';
import {
  KIND_SETTINGS,
  NAME_MAX,
  checkName,
  copyName,
  creationConfig,
  creationSummary,
  editConfig,
  effective,
  tierBlocks,
  type SbKind,
  type TierBlocks,
} from './entitySettings';
import { emptyFilter, filterProblem, filterSummary, ruleToDraft, toRule, type FilterDraft } from './ruleDraft';

const useStyles = makeStyles({
  surface: { maxWidth: '960px', width: '100%' },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 300px',
    gap: '24px',
    alignItems: 'start',
    '@media (max-width: 900px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  form: { display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 },
  side: { position: 'sticky', top: 0, minWidth: 0 },
  preview: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px 12px 14px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  previewCap: {
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
  },
  facts: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px 12px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    '& b': { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  },
  titleText: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0 },
  sub: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  subName: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  content: { display: 'flex', flexDirection: 'column', gap: '18px', paddingTop: '4px' },
  envBar: { marginBottom: 0 },
  loading: { padding: '32px 0' },
  nameInput: { fontSize: tokens.fontSizeBase400 },
  count: { marginLeft: '8px', color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  sec: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    margin: '0 0 8px',
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
  },
  secAside: { marginLeft: 'auto', letterSpacing: 0, textTransform: 'none', fontWeight: tokens.fontWeightRegular },
  lockPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '20px',
    padding: '0 8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: 0,
    textTransform: 'none',
  },
  behs: { display: 'flex', flexDirection: 'column', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, overflow: 'hidden' },
  beh: {
    display: 'grid',
    gridTemplateColumns: '32px minmax(0, 1fr) auto',
    columnGap: '12px',
    alignItems: 'center',
    padding: '10px 6px 10px 14px',
    backgroundColor: tokens.colorNeutralBackground1,
    ':not(:first-child)': { borderTop: `1px solid ${tokens.colorNeutralStroke3}` },
  },
  behLocked: { backgroundColor: tokens.colorNeutralBackground2, paddingRight: '14px' },
  behIcon: {
    display: 'grid',
    placeItems: 'center',
    width: '32px',
    height: '32px',
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground3,
    transitionProperty: 'background-color, color',
    transitionDuration: '150ms',
  },
  behIconOn: { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2 },
  behText: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  behTitle: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  behTitleOff: { color: tokens.colorNeutralForeground3 },
  behTech: { marginLeft: '6px', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  behDesc: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  behState: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  note: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr)',
    gap: '8px',
    margin: 0,
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  noteIcon: { color: tokens.colorNeutralForeground3, marginTop: '1px' },
  actions: { alignItems: 'center' },
  keys: { marginRight: 'auto', display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  kbd: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '18px',
    padding: '0 5px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottomWidth: '2px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
  },
});

/**
 * What the dialog is opened for: a queue or topic of the namespace, or a
 * subscription of `parent`, perhaps copied `from` another entity (Duplicate…);
 * or an existing entity to edit.
 */
export type EntityDialogRequest =
  | { mode: 'create'; kind: SbKind; parent?: EntityParentRef; from?: EntityRef }
  | { mode: 'edit'; ref: EntityRef };

interface Props {
  request: EntityDialogRequest | null;
  broker: BrokerState;
  onClose: () => void;
  /** The entity was created: the tab opens it and says what's next (`summary`: what it is, in a line). */
  onCreated?: (node: EntityNode, summary: string) => void;
  /** "Open it" on a name already taken. */
  onOpenExisting?: (node: EntityNode) => void;
}

type BehaviourKey = 'requiresSession' | 'requiresDuplicateDetection' | 'enablePartitioning';

/** The behaviours fixed at creation, in plain words, with their technical name. */
const BEHAVIOURS: { key: BehaviourKey; title: string; tech: string; desc: string; icon: ReactElement; kinds: SbKind[] }[] = [
  {
    key: 'requiresSession',
    title: 'Keep related messages in order',
    tech: 'Sessions',
    desc: 'Messages with the same session ID are received in order, by one receiver at a time.',
    icon: <TextNumberListLtr20Regular />,
    kinds: ['queue', 'subscription'],
  },
  {
    key: 'requiresDuplicateDetection',
    title: 'Drop duplicates',
    tech: 'Duplicate detection',
    desc: 'A message whose ID already arrived within the window is dropped.',
    icon: <DocumentCopy20Regular />,
    kinds: ['queue', 'topic'],
  },
  {
    key: 'enablePartitioning',
    title: 'Spread over partitions',
    tech: 'Partitioning',
    desc: 'More throughput and availability; order holds only per partition key.',
    icon: <TableSimple20Regular />,
    kinds: ['queue', 'topic'],
  },
];

function freshConfig(kind: SbKind, parent: EntityParentRef | undefined, name = ''): ServiceBusEntityConfig {
  return { kind, name, topicName: kind === 'subscription' ? parent?.name : undefined };
}

/** Keeps only the settings `kind` has (a kind switch, a copy). */
function onlyKindSettings(config: ServiceBusEntityConfig, kind: SbKind, name: string, topicName?: string): ServiceBusEntityConfig {
  const kept: ServiceBusEntityConfig = { kind, name, topicName: kind === 'subscription' ? topicName : undefined };
  for (const key of KIND_SETTINGS[kind]) {
    if (KIND_SETTINGS[config.kind].includes(key)) (kept as unknown as Record<string, unknown>)[key] = config[key];
  }
  return kept;
}

/** The fixed behaviours the namespace's tier doesn't have: off, whatever a copy says. */
function withoutBlocked(config: ServiceBusEntityConfig, blocks: TierBlocks): ServiceBusEntityConfig {
  const out = { ...config };
  for (const b of BEHAVIOURS) if (blocks[b.key]) delete out[b.key];
  if (blocks.forwarding) {
    delete out.forwardTo;
    delete out.forwardDeadLetteredMessagesTo;
  }
  if (blocks.enableExpress) delete out.enableExpress;
  return out;
}

/**
 * Creates or edits a Service Bus queue, topic or subscription (design canvas
 * « Ridestack — créer une entité Service Bus », option A): the name checked as
 * it is typed, what is fixed at creation in plain words, the timings as a
 * sentence whose words open their values, a topic's subscriptions and a
 * subscription's first rule, every other setting folded with the service's
 * defaults written, and beside it all a diagram of what it will be. What the
 * namespace's tier lacks is greyed with the reason. Edit opens the same
 * dialog, what is fixed locked; Duplicate… opens a creation filled from another
 * entity. Enter creates (or saves).
 */
export function EntityDialog({ request, broker, onClose, onCreated, onOpenExisting }: Props) {
  const styles = useStyles();
  const nameId = useId();
  const behId = useId();
  const sayId = useId();
  const whichId = useId();
  const subsId = useId();
  const { environment, connectionLabel } = useTabEnvironment();
  const tier = useCapabilities().tier;
  const blocks = tierBlocks(tier);
  const notify = useNotify();
  const { report } = useErrors();
  const [config, setConfig] = useState<ServiceBusEntityConfig | null>(null);
  // Edit: the settings as read; Duplicate: the entity copied.
  const [loaded, setLoaded] = useState<ServiceBusEntityConfig | null>(null);
  const [loadFailure, setLoadFailure] = useState<AppError | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<AppError | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  // A topic's subscriptions, created with it; a subscription's first rule.
  const [subs, setSubs] = useState<SubscriptionDraft[]>(defaultSubscriptions);
  const [openSub, setOpenSub] = useState<number | null>(null);
  const [filter, setFilter] = useState<FilterDraft>(emptyFilter);
  // A refusal shows under the form: bring it into view.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (saveError) errorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [saveError]);

  const editing = request?.mode === 'edit';
  const from = request?.mode === 'create' ? request.from : undefined;
  const parent = request?.mode === 'create' ? request.parent : request?.ref.parent;

  // Queues and topics share their names; a topic's subscriptions theirs.
  const namespaceEntities = useMemo(() => [...(broker.roots.queue ?? []), ...(broker.roots.topic ?? [])], [broker.roots]);
  const listedFor = (kind: SbKind): EntityNode[] =>
    kind === 'subscription' && parent ? (broker.children[parent.id] ?? []) : namespaceEntities;

  // Each opening starts afresh: from the service's defaults, the entity edited, or the one copied.
  useEffect(() => {
    setLoaded(null);
    setLoadFailure(null);
    setCopyNote(null);
    setMore(request?.mode === 'edit');
    setSaving(false);
    setSaveError(null);
    setProblems({});
    setSubs(defaultSubscriptions());
    setOpenSub(null);
    setFilter(emptyFilter());
    if (!request) {
      setConfig(null);
      return;
    }
    // A new subscription is checked against its topic's: list them if they aren't yet.
    if (parent && broker.children[parent.id] === undefined) void broker.loadChildren(parent.id);
    if (request.mode === 'create' && !request.from) {
      setConfig(freshConfig(request.kind, request.parent));
      return;
    }
    setConfig(null);
    const source = request.mode === 'edit' ? request.ref : (request.from as EntityRef);
    let cancelled = false;
    void (async () => {
      try {
        const read = await broker.getEntityConfig(source.id);
        // This dialog knows Service Bus settings only.
        if ('broker' in read) throw new Error('These settings are edited elsewhere.');
        if (cancelled) return;
        if (request.mode === 'edit') {
          setLoaded(read);
          setConfig(read);
          return;
        }
        // Duplicate: everything but the name, and what the tier can't have.
        const kind = request.kind as SbKind;
        const name = copyName(kind, read.name, listedFor(kind));
        let note: string | null = null;
        if (read.kind === 'topic') {
          const routes = await broker.topicRoutes(source.id);
          if (cancelled) return;
          setSubs(routes.map((r, i) => ({ key: -1 - i, name: r.name, filter: ruleToDraft(r.rules[0]) })));
          if (routes.some((r) => r.rules.length > 1)) note = 'Only the first rule of each subscription is copied: add the others in its Rules tab.';
        } else if (read.kind === 'subscription') {
          const rules = await broker.listRules(source.id);
          if (cancelled) return;
          setFilter(ruleToDraft(rules[0]));
          if (rules.length > 1) note = `Only its first rule (${rules[0].name}) is copied: add the others in the new subscription’s Rules tab.`;
        }
        setLoaded(read);
        setCopyNote(note);
        setConfig(withoutBlocked(onlyKindSettings(read, kind, name, request.parent?.name ?? read.topicName), blocks));
      } catch (e) {
        if (!cancelled) {
          setLoadFailure(report(e, { source: 'broker', message: `Couldn’t read the settings of "${entityLabel(source)}"` }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Once per opening (and Retry); `broker` changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, loadAttempt]);

  const onProblem = useCallback((key: string, problem: string | null) => {
    setProblems((prev) => {
      if ((prev[key] ?? null) === problem) return prev;
      const next = { ...prev };
      if (problem) next[key] = problem;
      else delete next[key];
      return next;
    });
  }, []);

  const change = useCallback((patch: Partial<ServiceBusEntityConfig>) => {
    setSaveError(null);
    setConfig((c) => (c ? { ...c, ...patch } : c));
  }, []);

  const kind: SbKind = config?.kind ?? (request?.mode === 'create' ? (request.kind as SbKind) : (request?.ref.kind as SbKind)) ?? 'queue';
  const name = config?.name.trim() ?? '';
  const check = checkName(kind, name, listedFor(kind));

  const switchKind = (next: SbKind): void => {
    if (!config || next === config.kind) return;
    // Keep the name and what the other kind has too.
    setConfig(onlyKindSettings(config, next, config.name));
    setSaveError(null);
  };

  const topicBlocked = !editing && kind === 'topic' ? blocks.topic : undefined;
  const subsProblem = !editing && kind === 'topic' ? subscriptionsProblem(subs) : null;
  const ruleProblem = !editing && kind === 'subscription' ? filterProblem(filter) : null;
  const blocked =
    !config ||
    (!editing && check.state !== 'ok') ||
    Object.keys(problems).length > 0 ||
    !!subsProblem ||
    !!ruleProblem ||
    !!topicBlocked;

  const save = async (): Promise<void> => {
    if (!config || blocked || saving || !request) return;
    setSaving(true);
    setSaveError(null);
    if (request.mode === 'edit') {
      try {
        await broker.saveEntity(editConfig(loaded ?? config, config, tier), request.ref);
        onClose();
      } catch (e) {
        setSaveError(e as AppError);
      } finally {
        setSaving(false);
      }
      return;
    }
    const rule = kind === 'subscription' ? toRule(filter) : undefined;
    const toSend: ServiceBusEntityConfig = { ...creationConfig(config, tier), ...(rule ? { rule } : {}) };
    let node: EntityNode | null;
    try {
      node = await broker.saveEntity(toSend);
    } catch (e) {
      setSaveError(e as AppError);
      setSaving(false);
      return;
    }
    // A topic's subscriptions, each with its first rule in the same call. One
    // that fails doesn't stop the others; the toast says which are missing.
    const missing: string[] = [];
    if (kind === 'topic') {
      for (const s of subs) {
        const subRule = toRule(s.filter);
        try {
          await broker.saveEntity({ kind: 'subscription', name: s.name.trim(), topicName: toSend.name, ...(subRule ? { rule: subRule } : {}) });
        } catch (e) {
          missing.push(`${s.name.trim()}: ${causeLine(e as AppError)}`);
        }
      }
    }
    setSaving(false);
    onClose();
    if (missing.length > 0) {
      notify.partial(
        `${toSend.name} created, ${missing.length} of ${subs.length} subscription${subs.length === 1 ? '' : 's'} missing`,
        [...missing, 'Add them from the topic’s menu (New subscription…).'].join('\n'),
      );
    }
    if (!node) return;
    const made = subs.length - missing.length;
    const summary =
      creationSummary(toSend, tier) +
      (kind === 'topic' ? ` · ${made === 0 ? 'no subscription yet' : `${made} subscription${made === 1 ? '' : 's'}`}` : '') +
      (rule ? ` · takes ${filterSummary(filter)}` : '');
    onCreated?.(node, summary);
  };

  const kindWord = kind === 'subscription' ? 'subscription' : kind;
  const title = editing ? `Edit ${kindWord} ${loaded?.name ?? (request?.mode === 'edit' ? request.ref.name : '')}` : `New ${kindWord}`;
  const subtitle = [
    kind === 'subscription' && parent ? (
      <span key="topic">
        on topic <span className={styles.subName}>{parent.name}</span>
        {editing ? '' : ' · it gets a copy of each message its rules take'}
      </span>
    ) : null,
    from ? (
      <span key="from">
        Settings copied from <span className={styles.subName}>{entityLabel(from)}</span> · its messages are not copied
      </span>
    ) : null,
  ].filter(Boolean);

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(_, d) => {
        if (!d.open && !saving) onClose();
      }}
    >
      <DialogSurface className={styles.surface} aria-describedby={undefined}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogBody>
            <DialogTitle
              action={
                !editing && !from && kind !== 'subscription' ? (
                  <Segmented<'queue' | 'topic'>
                    label="Kind"
                    value={kind === 'topic' ? 'topic' : 'queue'}
                    options={[
                      { value: 'queue', label: 'Queue', icon: <EntityIcon kind="queue" /> },
                      { value: 'topic', label: 'Topic', icon: <EntityIcon kind="topic" />, disabled: !!blocks.topic, title: blocks.topic },
                    ]}
                    onChange={switchKind}
                  />
                ) : undefined
              }
            >
              <span className={styles.titleText}>
                {title}
                {subtitle.length > 0 && <span className={styles.sub}>{subtitle}</span>}
              </span>
            </DialogTitle>
            <DialogContent className={styles.content}>
              {environment && (
                <EnvironmentBar
                  className={styles.envBar}
                  environment={environment}
                  connectionLabel={connectionLabel}
                  title={`${editing ? 'Editing' : 'Creating'} on ${environment.name}`}
                />
              )}
              {loadFailure ? (
                <LoadError error={loadFailure} title="Couldn’t read the settings" onRetry={() => setLoadAttempt((n) => n + 1)} />
              ) : !config ? (
                <Spinner className={styles.loading} size="small" label="Reading the settings…" />
              ) : (
                <div className={styles.grid}>
                  <div className={styles.form}>
                    {topicBlocked && (
                      <p className={styles.note}>
                        <Info16Regular className={styles.noteIcon} />
                        <span>{topicBlocked} Upgrade the namespace to Standard in the Azure portal to use them.</span>
                      </p>
                    )}
                    {!editing && (
                      <Field
                        label={{ htmlFor: nameId, children: 'Name' }}
                        validationState={check.state === 'ok' ? 'success' : check.state === 'empty' ? 'none' : 'error'}
                        validationMessage={
                          check.state === 'empty' ? undefined : (
                            <span aria-live="polite">
                              {check.text}
                              {check.state === 'taken' && onOpenExisting && check.existing.browsable && (
                                <>
                                  {' '}
                                  <Link
                                    as="button"
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenExisting(check.existing);
                                    }}
                                  >
                                    Open it
                                  </Link>
                                </>
                              )}
                              {check.state === 'ok' && (
                                <span className={styles.count}>
                                  {name.length} / {NAME_MAX[kind]}
                                </span>
                              )}
                            </span>
                          )
                        }
                        hint={check.state === 'empty' ? check.text : undefined}
                      >
                        <Input
                          id={nameId}
                          className={styles.nameInput}
                          autoFocus
                          autoComplete="off"
                          spellCheck={false}
                          value={config.name}
                          onChange={(_, d) => change({ name: d.value })}
                        />
                      </Field>
                    )}

                    <div role="group" aria-labelledby={behId}>
                      <p className={styles.sec} id={behId}>
                        How it behaves
                        <span className={styles.lockPill}>
                          <LockClosed12Regular />
                          {editing ? 'Set at creation' : 'Fixed once created'}
                        </span>
                      </p>
                      <div className={styles.behs}>
                        {BEHAVIOURS.filter((b) => b.kinds.includes(kind)).map((b) => {
                          const on = config[b.key] === true;
                          const reason = editing ? undefined : blocks[b.key];
                          return (
                            <div key={b.key} className={mergeClasses(styles.beh, editing && styles.behLocked)}>
                              <span className={mergeClasses(styles.behIcon, on && styles.behIconOn)} aria-hidden>
                                {b.icon}
                              </span>
                              <span className={styles.behText}>
                                <span className={mergeClasses(styles.behTitle, !!reason && styles.behTitleOff)}>
                                  {editing ? b.title.replace(/^Keep /, 'Keeps ').replace(/^Drop /, 'Drops ').replace(/^Spread /, 'Spreads ') : b.title}
                                  <span className={styles.behTech}>{b.tech}</span>
                                </span>
                                <span className={styles.behDesc}>
                                  {reason ??
                                    (editing
                                      ? `${on ? 'On' : 'Off'} since its creation. To change it: Duplicate…, move the messages, then delete this one.`
                                      : b.desc)}
                                </span>
                              </span>
                              {editing ? (
                                <span className={styles.behState}>
                                  <LockClosed12Regular />
                                  {on ? 'On' : 'Off'}
                                </span>
                              ) : (
                                <Switch
                                  checked={on && !reason}
                                  disabled={!!reason}
                                  aria-label={`${b.title} (${b.tech})`}
                                  onChange={(_, d) => change({ [b.key]: d.checked || undefined })}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {!editing && kind === 'subscription' && (
                      <div role="group" aria-labelledby={whichId}>
                        <p className={styles.sec} id={whichId}>
                          Which messages
                          <span className={styles.secAside}>Its first rule, in place of the catch-all $Default</span>
                        </p>
                        <FilterEditor label={name || 'the subscription'} draft={filter} onChange={setFilter} />
                      </div>
                    )}

                    <div role="group" aria-labelledby={sayId}>
                      <p className={styles.sec} id={sayId}>
                        In plain words
                        <span className={styles.secAside}>Click a framed word to change it</span>
                      </p>
                      <PlainWords config={config} onChange={change} />
                    </div>

                    {!editing && kind === 'topic' && (
                      <div role="group" aria-labelledby={subsId}>
                        <p className={styles.sec} id={subsId}>
                          Subscriptions
                          <span className={styles.secAside}>Each keeps its own copy of what its filter takes</span>
                        </p>
                        <SubscriptionsSection topicName={name} subs={subs} onChange={setSubs} openKey={openSub} onOpenKey={setOpenSub} />
                      </div>
                    )}

                    {(copyNote || (editing && kind === 'subscription')) && (
                      <p className={styles.note}>
                        <Info16Regular className={styles.noteIcon} />
                        <span>{copyNote ?? 'Which messages it takes is set by its rules: its Rules tab edits them.'}</span>
                      </p>
                    )}

                    <AllSettings
                      config={config}
                      onChange={change}
                      open={more}
                      onToggle={() => setMore((m) => !m)}
                      targets={namespaceEntities}
                      onProblem={onProblem}
                    />

                    {saveError && (
                      <div ref={errorRef}>
                        <LoadError
                          error={saveError}
                          size="section"
                          title={editing ? `Couldn’t save ${loaded?.name ?? name}` : `Couldn’t create ${name}`}
                          autoRetry={false}
                        />
                      </div>
                    )}
                  </div>
                  <aside className={styles.side} aria-label="What you get">
                    <div className={styles.preview}>
                      <p className={styles.previewCap}>{editing ? 'What it is' : 'What you get'}</p>
                      <EntityFlow
                        config={config}
                        filter={!editing && kind === 'subscription' ? filterSummary(filter) : undefined}
                        subscriptions={
                          !editing && kind === 'topic' ? subs.map((s) => ({ name: s.name.trim(), filter: filterSummary(s.filter) })) : undefined
                        }
                      />
                      <p className={styles.facts}>
                        {kind !== 'subscription' && (
                          <span>
                            Max size <b>{effective(config, 'maxSizeInMegabytes', tier) / 1024} GB</b>
                          </span>
                        )}
                        <span>
                          Status <b>{effective(config, 'status', tier)}</b>
                        </span>
                        <span>
                          Auto-delete <b>{durationWords(effective(config, 'autoDeleteOnIdle', tier))}</b>
                        </span>
                      </p>
                    </div>
                  </aside>
                </div>
              )}
            </DialogContent>
            <DialogActions fluid className={styles.actions}>
              <span className={styles.keys} aria-hidden>
                <span className={styles.kbd}>Enter</span> {editing ? 'saves' : 'creates'} · <span className={styles.kbd}>Esc</span> cancels
              </span>
              <Button appearance="secondary" disabled={saving} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" appearance="primary" disabled={blocked || saving} icon={saving ? <Spinner size="tiny" /> : undefined}>
                {editing
                  ? 'Save'
                  : kind === 'topic' && subs.length > 0
                    ? `Create topic and ${subs.length} subscription${subs.length === 1 ? '' : 's'}`
                    : 'Create'}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
