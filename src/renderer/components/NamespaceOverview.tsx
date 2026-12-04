import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ErrorCircle20Regular, TextBulletListLtr20Regular } from '@fluentui/react-icons';
import { toEntityRef, type BrokerState } from '../hooks/useBroker';
import { useBrokerInfo, useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { BrokerPassport } from './BrokerPassport';
import { BROKER_NAMES } from '../../shared/connections';
import type { Selection } from '../App';
import type { ConnectionEnvironment, EntityKind, EntityNode } from '../../shared/types';
import { EnvironmentBadge } from './EnvironmentBadge';
import { EntityIcon } from './EntityIcon';
import { appTokens } from '../theme/appTokens';
import { countOf, fullCount, kindPlural, timeAgo } from '../format';
import { LoadErrorBanner } from './LoadError';

/** "1 entity", "12 entities". */
const entities = (n: number): string => `${fullCount(n)} ${n === 1 ? 'entity' : 'entities'}`;

const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    backgroundColor: tokens.colorNeutralBackground1,
  },
  page: {
    maxWidth: '1080px',
    margin: '0 auto',
    padding: '28px 32px 40px',
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
  },
  kicker: {
    margin: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
  titleRow: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase600,
    lineHeight: tokens.lineHeightBase600,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  muted: { margin: 0, color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  summary: { margin: '4px 0 0', color: tokens.colorNeutralForeground3 },
  cards: { display: 'flex', flexWrap: 'wrap', gap: '12px' },
  card: {
    flex: '1 1 200px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '16px 20px',
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: tokens.shadow4,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  num: {
    margin: '2px 0 0',
    fontSize: tokens.fontSizeHero700,
    lineHeight: tokens.lineHeightHero700,
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
  numAttn: { color: appTokens.attnForeground },
  sections: { display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' },
  section: {
    flex: '1 1 420px',
    minWidth: 0,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: tokens.shadow4,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '14px 16px',
    color: tokens.colorNeutralForeground2,
  },
  sectionTitle: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  listRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    minHeight: '48px',
    boxSizing: 'border-box',
    padding: '8px 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  rowName: { fontWeight: tokens.fontWeightSemibold },
  rowIcon: { color: tokens.colorNeutralForeground3, flexShrink: 0 },
  rowText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  attn: {
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    height: '18px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${appTokens.attnBorder}`,
    backgroundColor: appTokens.attnBackground,
    color: appTokens.attnForeground,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
  link: { minWidth: 0, padding: '0 4px', flexShrink: 0 },
  busyTop: { display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: 0 },
  busyName: {
    minWidth: 0,
    padding: 0,
    justifyContent: 'flex-start',
    overflow: 'hidden',
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
  },
  busyWhere: { flex: '1 1 0' },
  count: {
    flexShrink: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    fontVariantNumeric: 'tabular-nums',
  },
  barTrack: {
    height: '6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    overflow: 'hidden',
  },
  bar: { height: '100%', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorCompoundBrandBackground },
  busyRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    minHeight: '48px',
    boxSizing: 'border-box',
    justifyContent: 'center',
    padding: '8px 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  none: {
    margin: 0,
    padding: '12px 16px 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
});

interface EntityStat {
  selection: NonNullable<Selection>;
  kind: EntityKind;
  name: string;
  /** "Queue" or "Subscription of orders". */
  where: string;
  active: number;
  dead: number;
  scheduled: number;
  /** A queue that holds other entities' dead letters (its messages are the dead letters). */
  deadLetterQueue: boolean;
  /** The broker gave its counts (not ActiveMQ without its console). */
  counted: boolean;
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

interface Props {
  broker: BrokerState;
  /** The connection's name (its saved name, else the namespace or host). */
  title: string | null;
  environment?: ConnectionEnvironment;
  /** Opens an entity, on its Dead-letter tab when asked. */
  onOpen: (selection: NonNullable<Selection>, deadLetter?: boolean) => void;
  /** Opens "Same idea, different words". */
  onGlossary: () => void;
  /** Shown under the title (a local broker's emulator card). */
  extra?: ReactNode;
}

/** Overview of a connection, shown when no entity is selected: totals and what needs attention. */
export function NamespaceOverview({ broker, title, environment, onOpen, onGlossary, extra }: Props) {
  const styles = useStyles();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const info = useBrokerInfo();

  // Totals need the entities listed under parents (a topic's subscriptions)
  // when they are listed nowhere else; useBroker lists them in the background.
  // Children that are top-level entities too (the queues an exchange routes
  // to) are counted once, from their section.
  const sectionKinds = useMemo(() => new Set(broker.sections.map((s) => s.kind)), [broker.sections]);
  const parents = useMemo(
    () =>
      Object.values(broker.roots).flatMap((list) =>
        list.filter((n) => n.childKind && !sectionKinds.has(n.childKind)),
      ),
    [broker.roots, sectionKinds],
  );
  const listing = Object.values(broker.loadingRoots).some(Boolean);

  const stats = useMemo<EntityStat[]>(() => {
    // A dead-letter queue (RabbitMQ's dead-letter exchange target, ActiveMQ.DLQ,
    // Artemis's DLQ): its messages are dead letters, not messages waiting.
    const stat = (n: EntityNode): EntityStat => {
      const dlq = n.role === 'dead-letter';
      return {
        selection: toEntityRef(n),
        kind: n.kind,
        name: n.name,
        where: dlq ? 'Dead-letter queue' : n.parent ? `${capitalize(n.kind)} of ${n.parent.name}` : capitalize(n.kind),
        active: dlq ? 0 : (n.counts?.active ?? 0),
        dead: (n.counts?.deadLetter ?? 0) + (dlq ? (n.counts?.active ?? 0) : 0),
        scheduled: n.counts?.scheduled ?? 0,
        deadLetterQueue: dlq,
        counted: n.counts !== undefined,
      };
    };
    const out: EntityStat[] = [];
    for (const list of Object.values(broker.roots)) for (const n of list) if (n.browsable) out.push(stat(n));
    for (const p of parents) for (const n of broker.children[p.id] ?? []) if (n.browsable) out.push(stat(n));
    return out;
  }, [broker.roots, broker.children, parents]);

  const sum = (pick: (s: EntityStat) => number): number => stats.reduce((n, s) => n + pick(s), 0);
  const totalActive = sum((s) => s.active);
  const totalDead = sum((s) => s.dead);
  const totalScheduled = sum((s) => s.scheduled);
  const withActive = stats.filter((s) => s.active > 0).length;
  const attention = stats.filter((s) => s.dead > 0).sort((a, b) => b.dead - a.dead);
  const withScheduled = stats.filter((s) => s.scheduled > 0).length;
  const busy = stats.filter((s) => s.active > 0).sort((a, b) => b.active - a.active).slice(0, 6);
  const busiest = busy[0]?.active ?? 0;
  // "counts updated 12 s ago", kept current.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [broker.countsUpdatedAt]);
  const loading =
    listing || parents.some((p) => broker.children[p.id] === undefined && !broker.childErrors[p.id]);
  const hasDeadLetters = caps.deadLetter !== 'none' || stats.some((s) => s.deadLetterQueue);
  // What couldn't be listed: the totals leave it out, and say so.
  const failedSections = broker.sections.filter((s) => broker.sectionErrors[s.kind]);
  const failedParents = parents.filter((p) => broker.childErrors[p.id]);
  const incomplete = [
    failedSections.length > 0 && `Couldn’t list ${failedSections.map((s) => s.label.toLowerCase()).join(' and ')}.`,
    failedParents.length > 0 &&
      `${countOf(failedParents.length, failedParents[0].kind)} of ${fullCount(parents.length)} couldn’t list their ${kindPlural(failedParents[0].childKind ?? 'entity')}.`,
  ]
    .filter(Boolean)
    .join(' ');
  // Nothing counted (ActiveMQ without its console): "—", not 0.
  const uncounted = stats.length > 0 && stats.every((s) => !s.counted);

  return (
    <div className={styles.root}>
      <div className={styles.page}>
        <div>
          <p className={styles.kicker}>
            {info ? (
              <>
                <BrokerLogo broker={info.broker} />
                {BROKER_NAMES[info.broker]}
                {info.about?.version && ` ${info.about.version}`}
                <BetaBadge broker={info.broker} size="small" />
              </>
            ) : (
              brokerUi.container
            )}
          </p>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{title ?? brokerUi.container}</h1>
            {environment && <EnvironmentBadge environment={environment} />}
            {loading && <Spinner size="extra-tiny" />}
          </div>
          <p className={styles.summary}>
            {broker.sections.map((s) => countOf(broker.roots[s.kind]?.length ?? 0, s.kind)).join(' · ')}
            {loading
              ? ' · counting…'
              : broker.countsUpdatedAt !== null
                ? ` · counts updated ${timeAgo(now - broker.countsUpdatedAt)}`
                : ''}
          </p>
        </div>

        {extra}

        {!listing && incomplete && (
          <LoadErrorBanner text={incomplete} detail="The totals below leave them out." onRetry={() => void broker.refresh()} />
        )}

        <div className={styles.cards}>
          <div className={styles.card}>
            <p className={styles.muted}>Active messages</p>
            <p className={styles.num}>{uncounted ? '—' : fullCount(totalActive)}</p>
            <p className={styles.muted}>
              {uncounted ? 'Counts need the console (Jolokia)' : `in ${entities(withActive)}`}
            </p>
          </div>
          {hasDeadLetters && (
            <div className={styles.card}>
              <p className={styles.muted}>Dead-letter messages</p>
              <p className={mergeClasses(styles.num, totalDead > 0 && styles.numAttn)}>{fullCount(totalDead)}</p>
              <p className={styles.muted}>in {entities(attention.length)}</p>
            </div>
          )}
          {caps.scheduledMessages && (
            <div className={styles.card}>
              <p className={styles.muted}>Scheduled messages</p>
              <p className={styles.num}>{fullCount(totalScheduled)}</p>
              <p className={styles.muted}>
                {withScheduled > 0 ? `in ${entities(withScheduled)}` : 'none waiting'}
              </p>
            </div>
          )}
        </div>

        {info && <BrokerPassport broker={info.broker} caps={info.capabilities} onGlossary={onGlossary} />}

        <div className={styles.sections}>
          {hasDeadLetters && (
          <section className={styles.section} aria-labelledby="ov-attn">
            <div className={styles.sectionHead}>
              <ErrorCircle20Regular />
              <h2 id="ov-attn" className={styles.sectionTitle}>
                Needs attention
              </h2>
            </div>
            {attention.length === 0 ? (
              <p className={styles.none}>No dead-letter messages{loading ? ' so far' : ''}.</p>
            ) : (
              attention.slice(0, 6).map((s) => (
                <div key={s.selection.id} className={styles.listRow}>
                  <EntityIcon kind={s.kind} className={styles.rowIcon} />
                  <div className={styles.rowText}>
                    <span className={mergeClasses(styles.ellipsis, styles.rowName)} title={s.name}>
                      {s.name}
                    </span>
                    <span className={mergeClasses(styles.muted, styles.ellipsis)}>{s.where}</span>
                  </div>
                  <span className={styles.attn}>{fullCount(s.dead)} dead-letter</span>
                  <Button
                    className={styles.link}
                    appearance="transparent"
                    onClick={() => onOpen(s.selection, !s.deadLetterQueue)}
                  >
                    {s.deadLetterQueue ? 'Open' : 'Open dead-letters'}
                  </Button>
                </div>
              ))
            )}
          </section>
          )}

          <section className={styles.section} aria-labelledby="ov-busy">
            <div className={styles.sectionHead}>
              <TextBulletListLtr20Regular />
              <h2 id="ov-busy" className={styles.sectionTitle}>
                Most messages waiting
              </h2>
            </div>
            {busy.length === 0 ? (
              <p className={styles.none}>No messages waiting{loading ? ' so far' : ''}.</p>
            ) : (
              busy.map((s) => (
                <div key={s.selection.id} className={styles.busyRow}>
                  <div className={styles.busyTop}>
                    <Button className={styles.busyName} appearance="transparent" onClick={() => onOpen(s.selection)}>
                      <span className={styles.ellipsis}>{s.name}</span>
                    </Button>
                    <span className={mergeClasses(styles.muted, styles.ellipsis, styles.busyWhere)}>
                      {s.selection.parent?.name ?? s.where}
                    </span>
                    <span className={styles.count}>{fullCount(s.active)}</span>
                  </div>
                  <div className={styles.barTrack}>
                    <div className={styles.bar} style={{ width: `${Math.max(2, (s.active / busiest) * 100)}%` }} />
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
