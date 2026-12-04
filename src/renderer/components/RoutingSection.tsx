import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Button, Input, Spinner, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import {
  ArrowSplit20Regular,
  Info16Regular,
  Lightbulb16Regular,
  Location20Regular,
  Mail16Filled,
  Mail16Regular,
  Send16Regular,
  TextBulletListLtr16Regular,
} from '@fluentui/react-icons';
import type { BrokerState } from '../hooks/useBroker';
import { useLoad } from '../hooks/useLoad';
import { LoadError } from './LoadError';
import { LockedButton } from './Locked';
import { useAllowed } from '../hooks/useTabEnvironment';
import type { BindingInfo, EntityNode, EntityRef } from '../../shared/types';
import { bindingTakes, exchangeTypeOf, nearMiss, parseHeaders } from '../brokers/rabbitmq/routing';

/** Geometry of the map (px). */
const W = 780;
const SRC_X = 190;
const SRC_W = 176;
const DEST_X = 560;
const DEST_W = 210;
const ROW = 72;
const PAD = 40;

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto' },
  page: { maxWidth: '900px', padding: '18px 24px 32px', display: 'flex', flexDirection: 'column', gap: '14px' },
  label: { fontWeight: tokens.fontWeightSemibold },
  tryRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' },
  key: { width: '320px', maxWidth: '100%', fontFamily: tokens.fontFamilyMonospace },
  chips: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  chip: {
    height: '24px',
    padding: '0 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
  },
  result: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 12px',
    padding: '10px 14px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  resultNone: {
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    ...shorthands.border('1px', 'solid', tokens.colorPaletteDarkOrangeBorder1),
  },
  resultText: { flex: '1 1 260px', minWidth: 0 },
  dest: { fontWeight: tokens.fontWeightSemibold },
  note: { display: 'flex', alignItems: 'flex-start', gap: '6px', margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1 },
  mapBox: { overflowX: 'auto' },
  map: { position: 'relative', width: `${W}px`, flexShrink: 0 },
  wires: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' },
  wire: { fill: 'none', stroke: tokens.colorNeutralStroke1, strokeWidth: 1.5 },
  wireHit: {
    stroke: tokens.colorCompoundBrandStroke,
    strokeWidth: 2,
    strokeDasharray: '6 5',
    animationName: { to: { strokeDashoffset: -22 } },
    animationDuration: '0.9s',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  wireDim: { stroke: tokens.colorNeutralStroke2, strokeDasharray: '2 4' },
  node: {
    position: 'absolute',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '0 14px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorCompoundBrandStroke),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
    '& svg': { flexShrink: 0, color: tokens.colorCompoundBrandForeground1 },
  },
  nodeText: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  nodeName: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  nodeKind: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  dst: {
    position: 'absolute',
    height: '52px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '0 12px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    transitionProperty: 'opacity, transform',
    transitionDuration: tokens.durationNormal,
    '& svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  dstHit: {
    ...shorthands.border('2px', 'solid', tokens.colorCompoundBrandStroke),
    padding: '0 11px',
    transform: 'translateX(4px)',
    '& svg': { color: tokens.colorCompoundBrandForeground1 },
  },
  dstDim: { opacity: 0.45 },
  plus: {
    marginLeft: 'auto',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '18px',
    whiteSpace: 'nowrap',
  },
  bkey: {
    position: 'absolute',
    transform: 'translate(-50%, -50%)',
    padding: '1px 8px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    maxWidth: '170px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  bkeyHit: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontWeight: tokens.fontWeightSemibold,
  },
  bkeyDim: { opacity: 0.55 },
  incoming: {
    position: 'absolute',
    left: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    maxWidth: '160px',
    padding: '4px 10px 4px 8px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    boxShadow: tokens.shadow4,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    '& svg': { flexShrink: 0 },
  },
  envelope: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '22px',
    height: '16px',
    display: 'grid',
    placeItems: 'center',
    borderRadius: '3px',
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    boxShadow: tokens.shadow4,
    offsetRotate: '0deg',
    animationName: {
      '0%': { offsetDistance: '0%', opacity: 0 },
      '8%': { opacity: 1 },
      '85%': { opacity: 1 },
      '100%': { offsetDistance: '100%', opacity: 0 },
    },
    animationDuration: '2.2s',
    animationTimingFunction: 'cubic-bezier(.45, 0, .55, 1)',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { display: 'none' },
  },
  empty: { padding: '16px 0', color: tokens.colorNeutralForeground3 },
});

interface Destination {
  key: string;
  name: string;
  kind: string;
  /** The binding key, or the queue's routing type. */
  tag?: string;
  hit: boolean;
}

/** A binding key as a key to try: order.* → order.created, a.# → a.any. */
function concreteKey(pattern: string): string {
  return pattern.replace(/\*/g, 'created').replace(/#/g, 'any');
}

/** The wire from the source (and, for the envelope, from the incoming message) to a destination row. */
function route(y: number, mid: number, fromX: number): string {
  if (Math.abs(y - mid) < 1) return `M${fromX} ${mid} H${DEST_X}`;
  const up = y < mid;
  const turn = 470;
  return `M${fromX} ${mid} H${turn - 20} Q${turn} ${mid} ${turn} ${mid + (up ? -20 : 20)} V ${y + (up ? 20 : -20)} Q${turn} ${y} ${turn + 20} ${y} H${DEST_X}`;
}

interface MapProps {
  source: { name: string; kind: string; icon: JSX.Element };
  incoming?: string;
  destinations: Destination[];
  /** Copies travel along the hit wires. */
  animate: boolean;
}

function RoutingMap({ source, incoming, destinations, animate }: MapProps) {
  const styles = useStyles();
  const n = Math.max(destinations.length, 1);
  const height = Math.max(160, n * ROW + PAD);
  const mid = height / 2;
  const ys = destinations.map((_, i) => PAD / 2 + ROW / 2 + i * ROW + (height - PAD - n * ROW) / 2);
  const label = `${source.name} sends ${incoming ? `${incoming} ` : ''}to ${destinations.filter((d) => d.hit).map((d) => d.name).join(', ') || 'nothing'}`;
  return (
    <div className={styles.mapBox}>
      <div className={styles.map} style={{ height }} role="img" aria-label={label}>
        <svg className={styles.wires} viewBox={`0 0 ${W} ${height}`} aria-hidden="true">
          {incoming !== undefined && <path className={mergeClasses(styles.wire, styles.wireHit)} d={`M160 ${mid} H${SRC_X}`} />}
          {destinations.map((d, i) => (
            <path key={d.key} className={mergeClasses(styles.wire, d.hit ? styles.wireHit : styles.wireDim)} d={route(ys[i], mid, SRC_X + SRC_W)} />
          ))}
        </svg>
        {incoming !== undefined && (
          <div className={styles.incoming} style={{ top: mid - 14 }}>
            <Mail16Filled />
            <span>{incoming || '(empty key)'}</span>
          </div>
        )}
        <div className={styles.node} style={{ left: SRC_X, top: mid - 30, width: SRC_W, height: 60 }}>
          {source.icon}
          <div className={styles.nodeText}>
            <span className={styles.nodeName}>{source.name}</span>
            <span className={styles.nodeKind}>{source.kind}</span>
          </div>
        </div>
        {destinations.map((d, i) =>
          d.tag ? (
            <span key={`${d.key}-tag`} className={mergeClasses(styles.bkey, d.hit ? styles.bkeyHit : styles.bkeyDim)} style={{ left: 515, top: ys[i] }} title={d.tag}>
              {d.tag}
            </span>
          ) : null,
        )}
        {destinations.map((d, i) => (
          <div key={d.key} className={mergeClasses(styles.dst, d.hit ? styles.dstHit : styles.dstDim)} style={{ left: DEST_X, top: ys[i] - 26, width: DEST_W }}>
            <TextBulletListLtr16Regular />
            <span className={styles.nodeText}>
              <span className={styles.nodeName}>{d.name}</span>
              <span className={styles.nodeKind}>{d.kind}</span>
            </span>
            {d.hit && <span className={styles.plus}>+1</span>}
          </div>
        ))}
        {animate &&
          destinations.map((d, i) =>
            d.hit ? (
              <span key={`${d.key}-env`} className={styles.envelope} style={{ offsetPath: `path('${route(ys[i], mid, incoming !== undefined ? 160 : SRC_X + SRC_W)}')`, animationDelay: `${(i % 4) * 0.3}s` }}>
                <Mail16Regular style={{ width: 12, height: 12 }} />
              </span>
            ) : null,
          )}
      </div>
    </div>
  );
}

interface Props {
  /** A RabbitMQ exchange, or an Artemis address. */
  entity: EntityRef;
  broker: BrokerState;
  /** Opens the editor to send to this exchange, with the routing key tried. */
  onCompose?: (destination: EntityRef, subject?: string) => void;
}

/** Where messages sent to an exchange or an address go, with a key to try (design D7). */
export function RoutingSection({ entity, broker, onCompose }: Props) {
  return entity.kind === 'exchange' ? (
    <ExchangeRouting entity={entity} broker={broker} onCompose={onCompose} />
  ) : (
    <AddressRouting entity={entity} broker={broker} onCompose={onCompose} />
  );
}

function ExchangeRouting({ entity, broker, onCompose }: Props) {
  const styles = useStyles();
  const sendLock = useAllowed().locked('send');
  const type = exchangeTypeOf(entity.detail);
  const [key, setKey] = useState('');
  const [headersText, setHeadersText] = useState('');
  const listBindings = broker.listBindings;
  const read = useCallback(() => listBindings(entity.id), [listBindings, entity.id]);
  const {
    data: bindings,
    error,
    retrying,
    failures,
    reload,
  } = useLoad<BindingInfo[]>(read, { message: `Couldn’t read the bindings of "${entity.name}"` });

  // Something to try at once: the first specific binding key, made concrete (once per exchange).
  const keyFor = useRef<string | null>(null);
  useEffect(() => {
    if (!bindings || keyFor.current === entity.id) return;
    keyFor.current = entity.id;
    const first = bindings.map((b) => b.routingKey).find((k) => k && k !== '#');
    if (first) setKey(concreteKey(first));
  }, [bindings, entity.id]);

  const headers = useMemo(() => parseHeaders(headersText), [headersText]);
  const destinations: Destination[] = useMemo(
    () =>
      (bindings ?? []).map((b) => ({
        key: `${b.destinationType}|${b.destination}|${b.key}`,
        name: b.destination,
        kind: b.destinationType,
        tag: type === 'headers' ? Object.entries(b.arguments ?? {}).map(([k, v]) => `${k}=${String(v)}`).join(' ') || 'x-match=all' : type === 'fanout' ? undefined : b.routingKey || '(empty)',
        hit: type ? bindingTakes(type, b, key, headers) : false,
      })),
    [bindings, type, key, headers],
  );
  const hits = destinations.filter((d) => d.hit);
  const near = type ? nearMiss(type, bindings ?? [], key) : null;
  const examples = useMemo(() => {
    const keys = [...new Set((bindings ?? []).map((b) => b.routingKey).filter((k) => k && k !== '#'))].slice(0, 4);
    return [...new Set(keys.map(concreteKey))];
  }, [bindings]);

  if (error) {
    return (
      <div className={styles.page}>
        <LoadError error={error} title="Couldn’t read the routing" onRetry={reload} retrying={retrying} failures={failures} />
      </div>
    );
  }
  if (bindings === null) return <div className={styles.page}><Spinner size="tiny" label="Reading the bindings…" /></div>;
  if (!type) {
    return (
      <div className={styles.page}>
        <p className={styles.note}>
          <Info16Regular />
          {entity.detail ? `Ridestack can’t simulate ${entity.detail} exchanges: the Bindings tab lists where they send.` : 'This exchange’s type is unknown: the Bindings tab lists where it sends.'}
        </p>
      </div>
    );
  }

  const shown = type === 'fanout' ? '' : key;
  return (
    <div className={styles.root}>
      <div className={styles.page}>
        {type === 'fanout' ? (
          <p className={styles.note} style={{ fontSize: tokens.fontSizeBase300 }}>
            A fanout exchange sends a copy to everything bound to it, whatever the routing key.
          </p>
        ) : type === 'headers' ? (
          <div>
            <label className={styles.label} htmlFor="try-headers">Try headers</label>
            <div className={styles.tryRow}>
              <Input id="try-headers" className={styles.key} value={headersText} placeholder="type=invoice, region=eu" onChange={(_, d) => setHeadersText(d.value)} />
              <span className={styles.chips}>key=value, separated by commas</span>
            </div>
          </div>
        ) : (
          <div>
            <label className={styles.label} htmlFor="try-key">Try a routing key</label>
            <div className={styles.tryRow}>
              <Input id="try-key" className={styles.key} value={key} contentBefore={<Mail16Regular />} placeholder="order.created" onChange={(_, d) => setKey(d.value)} />
              {examples.length > 0 && (
                <span className={styles.chips}>
                  Try:
                  {examples.map((x) => (
                    <button key={x} type="button" className={styles.chip} onClick={() => setKey(x)}>
                      {x}
                    </button>
                  ))}
                </span>
              )}
            </div>
          </div>
        )}

        <div className={mergeClasses(styles.result, hits.length === 0 && styles.resultNone)} aria-live="polite">
          <ArrowSplit20Regular />
          <span className={styles.resultText}>
            {hits.length === 0 ? (
              <>{type === 'headers' ? 'These headers' : shown || 'The empty key'} reach no queue: the message would be dropped (or go to the alternate exchange, if one is set).</>
            ) : (
              <>
                {type === 'fanout' ? 'Every message' : type === 'headers' ? 'These headers' : shown || 'The empty key'} goes to {hits.length}{' '}
                {hits.length === 1 ? 'destination' : 'destinations'}:{' '}
                {hits.map((h, i) => (
                  <span key={h.key}>
                    <span className={styles.dest}>{h.name}</span>
                    {i < hits.length - 2 ? ', ' : i === hits.length - 2 ? ' and ' : ''}
                  </span>
                ))}
              </>
            )}
          </span>
          {onCompose && sendLock && (
            <LockedButton icon={<Send16Regular />} reason={sendLock}>
              Send a test message{type === 'topic' || type === 'direct' ? ' with this key' : ''}…
            </LockedButton>
          )}
          {onCompose && !sendLock && (
            <Button appearance="primary" icon={<Send16Regular />} onClick={() => onCompose(entity, type === 'headers' || type === 'fanout' ? undefined : key)}>
              Send a test message{type === 'topic' || type === 'direct' ? ' with this key' : ''}…
            </Button>
          )}
        </div>
        {near && (
          <p className={mergeClasses(styles.note, styles.warn)}>
            <Lightbulb16Regular />
            {near}
          </p>
        )}

        {bindings.length === 0 ? (
          <p className={styles.empty}>Nothing is bound to {entity.name}: every message sent to it is dropped.</p>
        ) : (
          <RoutingMap
            source={{ name: entity.name, kind: `${type} exchange`, icon: <ArrowSplit20Regular /> }}
            incoming={type === 'fanout' ? undefined : type === 'headers' ? 'headers' : key}
            destinations={destinations}
            animate={hits.length > 0}
          />
        )}
        {type === 'topic' && (
          <p className={styles.note}>
            <Info16Regular />
            Topic keys are words separated by dots. In a binding, * stands for exactly one word and # for any number of words, even none.
          </p>
        )}
      </div>
    </div>
  );
}

function AddressRouting({ entity, broker, onCompose }: Props) {
  const styles = useStyles();
  const sendLock = useAllowed().locked('send');
  const children = broker.children[entity.id] as EntityNode[] | undefined;
  const loadChildren = broker.loadChildren;
  useEffect(() => {
    if (children === undefined) void loadChildren(entity.id);
  }, [children, entity.id, loadChildren]);
  if (children === undefined) return <div className={styles.page}><Spinner size="tiny" label="Reading the queues…" /></div>;

  const routingOf = (q: EntityNode): 'multicast' | 'anycast' => (q.detail?.startsWith('multicast') ? 'multicast' : 'anycast');
  const multicast = children.filter((q) => routingOf(q) === 'multicast');
  const anycast = children.filter((q) => routingOf(q) === 'anycast');
  // A message sent to the address: a copy to each multicast queue, and to one anycast queue.
  const destinations: Destination[] = [
    ...multicast.map((q) => ({ key: q.id, name: q.name, kind: `multicast queue${q.counts?.active !== undefined ? ` · ${q.counts.active}` : ''}`, hit: true })),
    ...anycast.map((q, i) => ({ key: q.id, name: q.name, kind: `anycast queue${q.counts?.active !== undefined ? ` · ${q.counts.active}` : ''}`, hit: i === 0 })),
  ];
  return (
    <div className={styles.root}>
      <div className={styles.page}>
        <div className={styles.result} aria-live="polite">
          <Location20Regular />
          <span className={styles.resultText}>
            {children.length === 0 ? (
              <>No queue on {entity.name}: a message sent to it is dropped.</>
            ) : (
              <>
                A message sent to <span className={styles.dest}>{entity.name}</span>{' '}
                {multicast.length > 0 && <>is copied to each of its {multicast.length} multicast {multicast.length === 1 ? 'queue' : 'queues'}</>}
                {multicast.length > 0 && anycast.length > 0 && ', and '}
                {anycast.length > 0 && <>goes to one of its {anycast.length} anycast {anycast.length === 1 ? 'queue' : 'queues'}{anycast.length > 1 ? ', in turn' : ''}</>}.
              </>
            )}
          </span>
          {onCompose && entity.sendable && sendLock && (
            <LockedButton icon={<Send16Regular />} reason={sendLock}>
              Send to {entity.name}…
            </LockedButton>
          )}
          {onCompose && entity.sendable && !sendLock && (
            <Button appearance="primary" icon={<Send16Regular />} onClick={() => onCompose(entity)}>
              Send to {entity.name}…
            </Button>
          )}
        </div>
        {children.length > 0 && (
          <RoutingMap
            source={{ name: entity.name, kind: `${entity.detail ?? 'anycast'} address`, icon: <Location20Regular /> }}
            incoming="a message"
            destinations={destinations}
            animate
          />
        )}
        <p className={styles.note}>
          <Info16Regular />
          Multicast: every queue gets its own copy, like a topic and its subscriptions. Anycast: one queue gets each message, like a queue.
        </p>
      </div>
    </div>
  );
}
