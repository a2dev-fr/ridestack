// Where a message being written goes (design D11): on RabbitMQ, the queues an
// exchange hands it to for the routing key typed; on Artemis, the queues of
// an address for the routing type picked.
import { Fragment } from 'react';
import { Spinner, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import {
  ArrowSplit16Regular,
  CheckmarkCircle16Regular,
  Location16Regular,
  TextBulletListLtr16Regular,
} from '@fluentui/react-icons';
import type { BindingInfo, EntityId, EntityNode } from '../../shared/types';
import { bindingTakes, type ExchangeType } from '../brokers/rabbitmq/routing';

const useStyles = makeStyles({
  result: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase300,
    '& > svg': { flexShrink: 0, marginTop: '2px', color: tokens.colorCompoundBrandForeground1 },
  },
  resultNone: {
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    ...shorthands.border('1px', 'solid', tokens.colorPaletteDarkOrangeBorder1),
    '& > svg': { color: tokens.colorPaletteDarkOrangeForeground1 },
  },
  key: { fontFamily: tokens.fontFamilyMonospace },
  name: { fontWeight: tokens.fontWeightSemibold },
  card: {
    display: 'flex',
    flexDirection: 'column',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground2,
    overflow: 'hidden',
  },
  cardHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '12px 14px',
    fontWeight: tokens.fontWeightSemibold,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '40px',
    padding: '6px 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    '& > svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  rowDim: { opacity: 0.5 },
  rowName: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tag: {
    padding: '1px 8px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  tagHit: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
  mark: { marginLeft: 'auto', flexShrink: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  plus: {
    marginLeft: 'auto',
    flexShrink: 0,
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '18px',
  },
  foot: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    margin: 0,
    padding: '10px 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
});

/** What the editor reads to show where a message goes. */
export interface ComposeRoutingApi {
  listBindings: (entity: EntityId) => Promise<BindingInfo[]>;
  children: Record<EntityId, EntityNode[]>;
  loadChildren: (parent: EntityId) => Promise<void>;
}

/** "a, b and c", names in bold. */
function Names({ names }: { names: string[] }) {
  const styles = useStyles();
  return (
    <>
      {names.map((n, i) => (
        <Fragment key={n}>
          <span className={styles.name}>{n}</span>
          {i < names.length - 2 ? ', ' : i === names.length - 2 ? ' and ' : ''}
        </Fragment>
      ))}
    </>
  );
}

/** Under the routing key: what it does on this kind of exchange. */
export function routingKeyHint(type: ExchangeType | null): string | undefined {
  switch (type) {
    case 'topic':
      return 'Words separated by dots. Bindings use * for one word, # for any.';
    case 'direct':
      return 'Taken by the bindings with exactly this key.';
    case 'fanout':
      return 'Not used: a fanout exchange copies every message to all that is bound to it.';
    case 'headers':
      return 'Not used: a headers exchange routes by the headers below.';
    default:
      return undefined;
  }
}

/** One destination of an exchange, and whether the message reaches it. */
export interface RouteTarget {
  key: string;
  name: string;
  kind: string;
  /** The binding keys (or headers) it is bound with. */
  tags: string[];
  hit: boolean;
}

/** The exchange's destinations, one row each however many bindings lead there. */
export function routeTargets(type: ExchangeType, bindings: BindingInfo[], key: string, headers: Record<string, string>): RouteTarget[] {
  const out = new Map<string, RouteTarget>();
  for (const b of bindings) {
    const id = `${b.destinationType}|${b.destination}`;
    const hit = bindingTakes(type, b, key, headers);
    const tag =
      type === 'headers'
        ? Object.entries(b.arguments ?? {}).map(([k, v]) => `${k}=${String(v)}`).join(' ') || 'x-match=all'
        : type === 'fanout'
          ? ''
          : b.routingKey || '(empty)';
    const t = out.get(id) ?? { key: id, name: b.destination, kind: b.destinationType, tags: [], hit: false };
    // The binding that takes the message is the one shown first.
    if (tag && !t.tags.includes(tag)) t.tags = hit ? [tag, ...t.tags] : [...t.tags, tag];
    t.hit ||= hit;
    out.set(id, t);
  }
  return [...out.values()];
}

/** "order.created goes to 2 queues: orders and audit-log", updated as the key is typed. */
export function ExchangeRouteLine({
  exchange,
  type,
  routingKey,
  targets,
}: {
  exchange: string;
  type: ExchangeType | null;
  routingKey: string;
  /** null while the bindings are read; undefined when they couldn't be. */
  targets: RouteTarget[] | null | undefined;
}) {
  const styles = useStyles();
  if (targets === undefined) return null;
  if (targets === null) return <Spinner size="tiny" labelPosition="after" label="Reading where it goes…" />;
  if (!type) {
    return (
      <div className={styles.result}>
        <ArrowSplit16Regular />
        <span>Ridestack can’t tell where this exchange sends a message: its Bindings tab lists what is bound to it.</span>
      </div>
    );
  }
  const hits = targets.filter((t) => t.hit);
  const what =
    type === 'fanout' ? (
      'Every message'
    ) : type === 'headers' ? (
      'These headers'
    ) : routingKey ? (
      <span className={styles.key}>{routingKey}</span>
    ) : (
      'The empty key'
    );
  const noun = hits.every((h) => h.kind === 'queue') ? (hits.length === 1 ? 'queue' : 'queues') : hits.length === 1 ? 'destination' : 'destinations';
  return (
    <div className={mergeClasses(styles.result, hits.length === 0 && styles.resultNone)} aria-live="polite">
      <ArrowSplit16Regular />
      <span>
        {targets.length === 0 ? (
          <>Nothing is bound to {exchange}: RabbitMQ would hand the message back, and you would be told it wasn’t delivered.</>
        ) : hits.length === 0 ? (
          <>{what} {type === 'headers' ? 'reach' : 'reaches'} no queue: RabbitMQ would hand the message back, and you would be told it wasn’t delivered.</>
        ) : (
          <>
            {what} {type === 'headers' ? 'go' : 'goes'} to {hits.length} {noun}: <Names names={hits.map((h) => h.name)} />
          </>
        )}
      </span>
    </div>
  );
}

/** The exchange's destinations, the ones the message reaches marked +1. */
export function WhereItGoes({ targets }: { targets: RouteTarget[] }) {
  const styles = useStyles();
  return (
    <section className={styles.card} aria-label="Where it goes">
      <div className={styles.cardHead}>
        <ArrowSplit16Regular />
        Where it goes
      </div>
      {targets.map((t) => (
        <div key={t.key} className={mergeClasses(styles.row, !t.hit && styles.rowDim)}>
          {t.kind === 'queue' ? <TextBulletListLtr16Regular /> : <ArrowSplit16Regular />}
          <span className={styles.rowName}>{t.name}</span>
          {t.tags[0] && <span className={mergeClasses(styles.tag, t.hit && styles.tagHit)} title={t.tags.join('\n')}>{t.tags[0]}</span>}
          {t.hit ? <span className={styles.plus}>+1</span> : <span className={styles.mark}>no</span>}
        </div>
      ))}
      <p className={styles.foot}>
        <CheckmarkCircle16Regular />
        <span>Ridestack waits for RabbitMQ to confirm. If no queue takes the message, you are told: it isn’t lost in silence.</span>
      </p>
    </section>
  );
}

/** An Artemis queue's routing type, as its node says it. */
const routingOf = (q: EntityNode): 'multicast' | 'anycast' => (q.detail?.startsWith('multicast') ? 'multicast' : 'anycast');

/** The routing types an address takes ("anycast, multicast"); empty when unknown (no console). */
export function addressRoutingTypes(address: EntityNode | undefined): ('anycast' | 'multicast')[] {
  const d = address?.detail ?? '';
  return (['anycast', 'multicast'] as const).filter((t) => d.includes(t));
}

/** Which queues of an address get the message, for the routing type sent with. */
export function AddressRouteLine({
  address,
  queues,
  routingType,
  both,
}: {
  address: string;
  /** undefined while they are read. */
  queues: EntityNode[] | undefined;
  routingType: 'anycast' | 'multicast';
  /** The address takes both types (the other one is then named). */
  both: boolean;
}) {
  const styles = useStyles();
  if (queues === undefined) return <Spinner size="tiny" labelPosition="after" label="Reading its queues…" />;
  const mine = queues.filter((q) => routingOf(q) === routingType).map((q) => q.name);
  const others = queues.filter((q) => routingOf(q) !== routingType).length;
  return (
    <div className={mergeClasses(styles.result, mine.length === 0 && styles.resultNone)} aria-live="polite">
      <Location16Regular />
      <span>
        {mine.length === 0 ? (
          <>No {routingType} queue on {address}: the message would be dropped.</>
        ) : routingType === 'multicast' ? (
          <>
            {mine.length === 1 ? 'One queue gets a copy' : `${mine.length} queues get a copy`}: <Names names={mine} />.
          </>
        ) : (
          <>
            {mine.length === 1 ? 'One queue gets it' : `One of ${mine.length} queues gets it, in turn`}: <Names names={mine} />.
          </>
        )}
        {both && others > 0 && (routingType === 'multicast' ? ' Anycast would hand it to one of the anycast queues.' : ' Multicast would copy it to each multicast queue.')}
      </span>
    </div>
  );
}
