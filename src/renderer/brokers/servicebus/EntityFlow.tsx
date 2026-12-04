import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowForward16Regular, Desktop16Regular, Warning16Regular } from '@fluentui/react-icons';
import type { ServiceBusEntityConfig } from '../../../shared/types';
import { durationWords, isNever } from '../../../shared/durations';
import { appTokens } from '../../theme/appTokens';
import { deliveries, effective } from './entitySettings';
import { useCapabilities } from '../../hooks/useBrokerInfo';

const LINE = tokens.colorNeutralStroke1;

/** A message going down a line; stopped (spread along it) when Windows asks for less motion. */
const travel = {
  animationName: {
    '0%': { top: '-4px', opacity: 0 },
    '15%': { opacity: 1 },
    '85%': { opacity: 1 },
    '100%': { top: 'calc(100% - 4px)', opacity: 0 },
  },
  animationDuration: '2.4s',
  animationTimingFunction: 'linear',
  animationIterationCount: 'infinite',
  '@media (prefers-reduced-motion: reduce)': { animationPlayState: 'paused' },
};

const useStyles = makeStyles({
  flow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 112px',
    gridTemplateRows: 'auto 36px auto 36px auto',
    justifyItems: 'center',
  },
  flowTopic: { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'auto 30px auto 20px auto' },
  start: { gridColumn: 1, gridRow: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', maxWidth: '100%' },
  v1: { gridColumn: 1, gridRow: 2 },
  ent: { gridColumn: 1, gridRow: 3 },
  branch: { gridColumn: 2, gridRow: 3, alignSelf: 'center', justifySelf: 'stretch', display: 'flex', alignItems: 'center' },
  v2: { gridColumn: 1, gridRow: 4 },
  end: { gridColumn: 1, gridRow: 5, maxWidth: '100%' },
  node: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    maxWidth: '100%',
    height: '26px',
    padding: '0 10px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    '& svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  nodeFwd: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold, '& svg': { color: tokens.colorBrandForeground1 } },
  filter: {
    display: 'inline-flex',
    alignItems: 'center',
    maxWidth: '100%',
    height: '20px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  box: {
    justifySelf: 'stretch',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    minWidth: 0,
    padding: '9px 11px',
    border: `2px solid ${tokens.colorCompoundBrandStroke}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorBrandBackground2,
  },
  kind: { fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightSemibold, letterSpacing: '0.04em', textTransform: 'uppercase', color: tokens.colorBrandForeground2 },
  name: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  noName: { fontWeight: tokens.fontWeightRegular, fontStyle: 'italic', color: tokens.colorNeutralForeground3 },
  badges: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '18px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  lanes: { display: 'grid', gridTemplateRows: 'repeat(4, 3px)', gap: '3px' },
  lane: { borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorCompoundBrandStroke, opacity: 0.45 },
  vline: { position: 'relative', width: '2px', height: '100%', backgroundColor: LINE },
  dashed: { backgroundColor: 'transparent', backgroundImage: `repeating-linear-gradient(to bottom, ${LINE} 0 4px, transparent 4px 8px)` },
  dot: { position: 'absolute', left: '-3px', top: '0', width: '8px', height: '8px', borderRadius: '50%', backgroundColor: tokens.colorBrandForeground1, ...travel },
  s2: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  s3: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  // A duplicate: it fades out where it reaches the entity.
  dup: {
    backgroundColor: 'transparent',
    border: `1.5px dashed ${tokens.colorNeutralForeground2}`,
    boxSizing: 'border-box',
    animationName: {
      '0%': { top: '-4px', opacity: 0, transform: 'scale(1)' },
      '15%': { opacity: 1 },
      '70%': { top: 'calc(100% - 10px)', opacity: 1, transform: 'scale(1)' },
      '85%': { top: 'calc(100% - 10px)', opacity: 0, transform: 'scale(1.8)' },
      '100%': { top: 'calc(100% - 10px)', opacity: 0 },
    },
  },
  hline: { flex: '0 0 12px', height: '2px', backgroundColor: LINE },
  dlq: {
    flex: '1 1 auto',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    padding: '5px 7px',
    border: `1px solid ${appTokens.attnBorder}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: appTokens.attnBackground,
    color: appTokens.attnForeground,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '14px',
  },
  dlqSub: { fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground2 },
  fan: { gridColumn: 1, gridRow: 5, justifySelf: 'stretch', position: 'relative', display: 'grid', gap: '6px', paddingTop: '20px' },
  bar: { position: 'absolute', top: 0, height: '2px', backgroundColor: LINE },
  col: { position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 0 },
  colLink: { position: 'absolute', top: '-20px', left: 'calc(50% - 1px)', width: '2px', height: '20px', backgroundColor: LINE },
  sub: {
    alignSelf: 'stretch',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
    padding: '5px 7px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  subName: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  subFilter: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  shortLine: { height: '18px' },
  small: { height: '22px', padding: '0 6px', fontSize: tokens.fontSizeBase100 },
  more: { gridColumn: '1 / -1', textAlign: 'center', fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3 },
  dropped: {
    gridColumn: 1,
    gridRow: 5,
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 10px',
    border: `1px dashed ${tokens.colorPaletteDarkOrangeBorder1}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    color: tokens.colorPaletteDarkOrangeForeground1,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
  },
});

/** A subscription of a new topic, as the diagram shows it. */
export interface FlowSubscription {
  name: string;
  filter: string;
}

interface Props {
  config: ServiceBusEntityConfig;
  /** A subscription: the filter it starts with. */
  filter?: string;
  /** A topic: the subscriptions created with it. */
  subscriptions?: FlowSubscription[];
}

function Dots({ sessions, dedup, count = 3 }: { sessions: boolean; dedup?: boolean; count?: number }) {
  const styles = useStyles();
  const shades = [undefined, styles.s2, styles.s3];
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <i
          key={i}
          className={mergeClasses(styles.dot, sessions && shades[i % 3])}
          style={{ animationDelay: `${(-2.4 * i) / count}s` }}
        />
      ))}
      {dedup && <i className={mergeClasses(styles.dot, styles.dup)} style={{ animationDelay: '-1.2s' }} />}
    </>
  );
}

/**
 * What the new entity will be, drawn: where messages come from, the entity
 * with what is fixed at creation, where they go (receivers, a forward, the
 * dead-letter queue), and a topic's subscriptions. Each movement says
 * something: one colour per session, a duplicate fades at the door, a topic
 * without subscriptions loses its messages. Decorative: the sentence says the same in words.
 */
export function EntityFlow({ config, filter, subscriptions = [] }: Props) {
  const styles = useStyles();
  const tier = useCapabilities().tier;
  const kind = config.kind;
  const name = config.name.trim();
  const sessions = config.requiresSession === true;
  const dedup = config.requiresDuplicateDetection === true;
  const partitioned = config.enablePartitioning === true;
  const ttl = effective(config, 'defaultMessageTimeToLive', tier);
  const badges: string[] = [];
  if (sessions) badges.push('Sessions');
  if (dedup) badges.push(`No duplicates · ${durationWords(effective(config, 'duplicateDetectionHistoryTimeWindow', tier))}`);
  if (partitioned) badges.push('Partitioned');
  if (!isNever(ttl)) badges.push(`Expires · ${durationWords(ttl)}`);

  const box = (
    <div className={mergeClasses(styles.box, styles.ent)}>
      <span className={styles.kind}>{kind}</span>
      <span className={mergeClasses(styles.name, !name && styles.noName)}>{name || 'Name it'}</span>
      {partitioned && (
        <span className={styles.lanes}>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={styles.lane} />
          ))}
        </span>
      )}
      {badges.length > 0 && (
        <span className={styles.badges}>
          {badges.map((b) => (
            <span key={b} className={styles.badge}>
              {b}
            </span>
          ))}
        </span>
      )}
    </div>
  );

  if (kind === 'topic') {
    const shown = subscriptions.slice(0, 3);
    const n = shown.length;
    return (
      <div className={mergeClasses(styles.flow, styles.flowTopic)} aria-hidden>
        <div className={styles.start}>
          <span className={styles.node}>
            <Desktop16Regular />
            Publishers
          </span>
        </div>
        <span className={mergeClasses(styles.vline, styles.v1)}>
          <Dots sessions={false} dedup={dedup} />
        </span>
        {box}
        <span className={mergeClasses(styles.vline, styles.v2, n === 0 && styles.dashed)} />
        {n === 0 ? (
          <span className={styles.dropped}>
            <Warning16Regular />
            No subscription: messages dropped
          </span>
        ) : (
          <div className={styles.fan} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {n > 1 && <span className={styles.bar} style={{ left: `${50 / n}%`, right: `${50 / n}%` }} />}
            {shown.map((s, i) => (
              <div key={`${s.name}-${i}`} className={styles.col}>
                <span className={styles.colLink} />
                <span className={styles.sub}>
                  <span className={styles.subName}>{s.name || '…'}</span>
                  <span className={styles.subFilter}>{s.filter}</span>
                </span>
                <span className={mergeClasses(styles.vline, styles.shortLine)}>
                  <Dots sessions={false} count={s.filter === 'All messages' ? 2 : 1} />
                </span>
                <span className={mergeClasses(styles.node, styles.small)}>Receivers</span>
              </div>
            ))}
            {subscriptions.length > 3 && <span className={styles.more}>+ {subscriptions.length - 3} more</span>}
          </div>
        )}
      </div>
    );
  }

  const forward = config.forwardTo?.trim();
  const dlForward = config.forwardDeadLetteredMessagesTo?.trim();
  const deadLetterExpired = effective(config, 'deadLetteringOnMessageExpiration', tier) && !isNever(ttl);
  return (
    <div className={styles.flow} aria-hidden>
      <div className={styles.start}>
        {kind === 'subscription' ? (
          <>
            <span className={styles.node}>{config.topicName ?? 'Topic'}</span>
            {filter && <span className={styles.filter}>{filter}</span>}
          </>
        ) : (
          <span className={styles.node}>
            <Desktop16Regular />
            Senders
          </span>
        )}
      </div>
      <span className={mergeClasses(styles.vline, styles.v1)}>
        <Dots sessions={sessions} dedup={dedup} />
      </span>
      {box}
      <div className={styles.branch}>
        <span className={styles.hline} />
        <span className={styles.dlq}>
          {dlForward ? `Dead letters → ${dlForward}` : 'Dead-letter'}
          <span className={styles.dlqSub}>
            after {deliveries(effective(config, 'maxDeliveryCount', tier))}
            {deadLetterExpired ? ', or expired' : ''}
          </span>
        </span>
      </div>
      <span className={mergeClasses(styles.vline, styles.v2)}>
        <Dots sessions={sessions} />
      </span>
      {forward ? (
        <span className={mergeClasses(styles.node, styles.nodeFwd, styles.end)}>
          <ArrowForward16Regular />
          Forwarded to {forward}
        </span>
      ) : (
        <span className={mergeClasses(styles.node, styles.end)}>
          <Desktop16Regular />
          {sessions ? 'Receivers · a session each' : 'Receivers'}
        </span>
      )}
    </div>
  );
}
