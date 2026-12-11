import { useMemo, useState, type ReactNode } from 'react';
import { Badge, Button, Switch, Tab, TabList, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import {
  Dismiss16Regular,
  Info16Regular,
  PanelBottom20Regular,
  PanelRight20Regular,
  Warning16Regular,
} from '@fluentui/react-icons';
import { Highlight } from './Highlight';
import { JsonCode, RawCode, isJsonDocument } from './CodeView';
import { Segmented } from './Segmented';
import { bodyPreview } from './MessageSection';
import type { MessageRow } from './MessageList';
import { useMessageTimeZone, useUi } from '../hooks/useSettings';
import { useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { appTokens } from '../theme/appTokens';
import { formatMessageTime, friendlyMessageTime, timeZoneLabel } from '../../shared/dateRange';

const useStyles = makeStyles({
  right: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  bottom: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  top: { flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px 16px 0' },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '4px' },
  headBottom: {
    flexShrink: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 12px',
    padding: '0 12px 10px 16px',
  },
  headText: { flex: '1 1 145px', minWidth: 0 },
  headTextBottom: { flex: '1 1 280px', minWidth: 0 },
  headButtons: { display: 'flex', alignItems: 'center', gap: '4px' },
  // A label on one line: "order." muted, then "created". Short of room, the prefix gives way first,
  // cut at its start ("…Notifications."): what is nearest the last part stays (rtl, its text kept ltr).
  titleLine: { display: 'flex', minWidth: 0, whiteSpace: 'nowrap' },
  titleHead: { flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', direction: 'rtl' },
  titleTail: { flex: '0 0 auto', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  titleBottom: {
    margin: 0,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  titlePrefix: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  meta: {
    margin: '2px 0 0',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: 'tabular-nums',
  },
  reason: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '8px 12px',
    border: `1px solid ${appTokens.attnBorder}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: appTokens.attnBackground,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
  },
  reasonBottom: { margin: '0 16px 10px', flexShrink: 0 },
  reasonIcon: { flexShrink: 0, marginTop: '2px', color: appTokens.attnForeground },
  reasonText: { minWidth: 0, overflowWrap: 'anywhere' },
  reasonTitle: { fontWeight: tokens.fontWeightSemibold },
  reasonDesc: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  reasonDescInline: { color: tokens.colorNeutralForeground2 },
  tabs: { marginLeft: '-10px' },
  tabCount: {
    display: 'inline-block',
    minWidth: '20px',
    height: '18px',
    marginLeft: '6px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: '11px',
    lineHeight: '18px',
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
  },
  scroll: {
    flex: '1 1 0',
    minHeight: 0,
    overflow: 'auto',
    padding: '12px 16px 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  columns: {
    flex: '1 1 0',
    minHeight: 0,
    display: 'flex',
    flexWrap: 'wrap',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  column: { flex: '1 1 360px', minWidth: 0, height: '100%', overflow: 'auto', padding: '10px 16px 14px', boxSizing: 'border-box' },
  columnSide: { flex: '1 1 320px', borderLeft: `1px solid ${tokens.colorNeutralStroke2}` },
  bodyBar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '10px' },
  kindBadge: {
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    border: '1px solid transparent',
  },
  // Its own width first: the switches beside it go to the next line before it wraps.
  bodyInfo: {
    flex: '1 1 auto',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  subhead: {
    margin: '0 0 4px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  subheadSpaced: { marginTop: '16px' },
  subheadMuted: { fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  note: {
    margin: '0 0 6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  kv: { margin: 0 },
  kvRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(110px, 160px) minmax(0, 1fr)',
    columnGap: '12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  kvKey: {
    margin: 0,
    padding: '7px 0',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    overflowWrap: 'anywhere',
  },
  kvValue: {
    margin: 0,
    padding: '7px 0',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground1,
    overflowWrap: 'anywhere',
  },
  mono: { fontFamily: tokens.fontFamilyMonospace, flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' },
  type: {
    flex: 'none',
    padding: '0 5px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11px',
    lineHeight: '16px',
  },
  empty: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  // The JMS tab (ActiveMQ, Artemis).
  jms: { display: 'flex', flexDirection: 'column', gap: '14px' },
  jmsName: { display: 'flex', flexDirection: 'column', fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground2 },
  jmsValue: {
    margin: 0,
    padding: '7px 0',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground1,
    overflowWrap: 'anywhere',
    '& > *': { marginRight: '6px' },
  },
  muted: { color: tokens.colorNeutralForeground3 },
  // Under a JMS name: the AMQP field it is read from.
  field: { fontSize: '11px', lineHeight: '14px', color: tokens.colorNeutralForeground3 },
  scale: { display: 'inline-flex', alignItems: 'center', gap: '2px', verticalAlign: 'middle' },
  scaleOn: { width: '8px', height: '12px', borderRadius: '2px', backgroundColor: tokens.colorCompoundBrandBackground },
  scaleOff: { width: '8px', height: '12px', borderRadius: '2px', backgroundColor: tokens.colorNeutralStroke2 },
  infoNote: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
});

type InspectorTab = 'body' | 'properties' | 'system' | 'jms';

interface Props {
  row: MessageRow;
  fromDeadLetter: boolean;
  dock: 'right' | 'bottom';
  onDock?: (dock: 'right' | 'bottom') => void;
  onClose: () => void;
  /** Search of the list, highlighted in the body and properties. */
  needle: string;
  hiddenByFilter: boolean;
  action?: ReactNode;
}

/** "Contoso.Messages.CustomerUpdated" → ["Contoso.Messages.", "CustomerUpdated"]. */
function splitLabel(subject: string | undefined): [string, string] {
  if (!subject) return ['', ''];
  const dot = subject.lastIndexOf('.');
  return dot > 0 ? [subject.slice(0, dot + 1), subject.slice(dot + 1)] : ['', subject];
}

/** "3 deliveries", or "3 reads" where the broker calls them so (Queue Storage's dequeue count). */
const deliveries = (n: number, reads?: boolean): string =>
  reads ? `${n.toLocaleString('en-US')} read${n === 1 ? '' : 's'}` : `${n.toLocaleString('en-US')} deliver${n === 1 ? 'y' : 'ies'}`;

/** The message opened from a list: on the right (tabs) or at the bottom (side by side). */
export function MessageInspector({ row, fromDeadLetter, dock, onDock, onClose, needle, hiddenByFilter, action }: Props) {
  const styles = useStyles();
  const ui = useUi();
  const zone = useMessageTimeZone();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const [tab, setTab] = useState<InspectorTab>('body');
  const [prefix, last] = splitLabel(row.subject);
  const title = last || row.messageId || `(no ${brokerUi.subjectColumn.toLowerCase()})`;
  const meta = [
    caps.positions && row.sequenceNumber !== undefined ? `#${row.sequenceNumber}` : undefined,
    row.enqueuedTimeUtc ? `${friendlyMessageTime(row.enqueuedTimeUtc, zone)} (${timeZoneLabel(zone)})` : undefined,
    row.deliveryCount !== undefined ? deliveries(row.deliveryCount, brokerUi.deliveriesLabel === 'Reads') : undefined,
    hiddenByFilter ? 'Hidden by the current filter' : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  const propCount = row.properties ? Object.keys(row.properties).length : 0;
  // A broker whose messages carry no properties (Queue Storage): no tab for them.
  const showApp = ui.detail.applicationProperties && caps.applicationProperties !== false;
  const showSystem = ui.detail.systemProperties;
  // ActiveMQ and Artemis messages show their JMS headers in place of System (design D18).
  const hasJms = !!row.jms;
  const sysTab: InspectorTab = hasJms ? 'jms' : 'system';
  const wanted: InspectorTab = tab === 'system' || tab === 'jms' ? sysTab : tab;
  const shownTab: InspectorTab =
    (wanted === 'properties' && !showApp) || (wanted === sysTab && !showSystem) ? 'body' : wanted;
  // A dead letter, read from a Dead-letter tab or from a dead-letter queue (RabbitMQ's x-death says where from).
  const hasReason = (fromDeadLetter || !!row.deadLetterSource) && (row.deadLetterReason || row.deadLetterErrorDescription);
  const titleText = (
    <>
      {prefix && (
        <span className={`${styles.titleHead} ${styles.titlePrefix}`}>
          <bdi dir="ltr">{prefix}</bdi>
        </span>
      )}
      <span className={styles.titleTail}>{title}</span>
    </>
  );

  const buttons = (
    <div className={styles.headButtons}>
      {action}
      {onDock && (
        <Tooltip
          content={dock === 'right' ? 'Show details at the bottom' : 'Show details on the right'}
          relationship="label"
        >
          <Button
            appearance="subtle"
            icon={dock === 'right' ? <PanelBottom20Regular /> : <PanelRight20Regular />}
            onClick={() => onDock(dock === 'right' ? 'bottom' : 'right')}
          />
        </Tooltip>
      )}
      <Tooltip content="Close (Esc)" relationship="description">
        <Button appearance="subtle" aria-label="Close message" icon={<Dismiss16Regular />} onClick={onClose} />
      </Tooltip>
    </div>
  );

  if (dock === 'bottom') {
    return (
      <section className={styles.bottom} aria-label="Message details">
        <div className={styles.headBottom}>
          <div className={styles.headTextBottom}>
            <h2 className={`${styles.titleBottom} ${styles.titleLine}`} title={row.subject ?? row.messageId}>
              {titleText}
            </h2>
            <p className={styles.meta} title={row.enqueuedTimeUtc && formatMessageTime(row.enqueuedTimeUtc, zone)}>{meta}</p>
          </div>
          {buttons}
        </div>
        {hasReason && (
          <div className={`${styles.reason} ${styles.reasonBottom}`}>
            <Warning16Regular className={styles.reasonIcon} />
            <div className={styles.reasonText}>
              <strong>{row.deadLetterReason}</strong>
              {row.deadLetterSource && <span> · from {row.deadLetterSource}</span>}
              {row.deadLetterErrorDescription && (
                <>
                  {row.deadLetterReason && ' · '}
                  <span className={styles.reasonDescInline}>{row.deadLetterErrorDescription}</span>
                </>
              )}
            </div>
          </div>
        )}
        <div className={styles.columns}>
          <div className={styles.column}>
            <BodyBlock row={row} needle={needle} inline />
          </div>
          {(showApp || showSystem) && (
            <div className={`${styles.column} ${styles.columnSide}`}>
              {showApp && (
                <>
                  <p className={styles.subhead}>Application properties</p>
                  <AppProperties row={row} needle={needle} />
                </>
              )}
              {showSystem && (
                <>
                  <p className={`${styles.subhead} ${showApp ? styles.subheadSpaced : ''}`}>{hasJms ? 'JMS headers' : 'System properties'}</p>
                  {hasJms ? <JmsView row={row} /> : <SystemProperties row={row} />}
                </>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <aside className={styles.right} aria-label="Message details">
      <div className={styles.top}>
        <div className={styles.head}>
          <div className={styles.headText}>
            <h2 className={`${styles.title} ${styles.titleLine}`} title={row.subject ?? row.messageId}>
              {titleText}
            </h2>
            <p className={styles.meta} title={row.enqueuedTimeUtc && formatMessageTime(row.enqueuedTimeUtc, zone)}>{meta}</p>
          </div>
          {buttons}
        </div>
        {hasReason && (
          <div className={styles.reason}>
            <Warning16Regular className={styles.reasonIcon} />
            <div className={styles.reasonText}>
              {row.deadLetterReason && (
                <div className={styles.reasonTitle}>
                  {row.deadLetterReason}
                  {row.deadLetterSource && ` · from ${row.deadLetterSource}`}
                </div>
              )}
              {row.deadLetterErrorDescription && (
                <div className={styles.reasonDesc}>{row.deadLetterErrorDescription}</div>
              )}
            </div>
          </div>
        )}
        <TabList
          className={styles.tabs}
          aria-label="Message"
          selectedValue={shownTab}
          onTabSelect={(_, d) => setTab(d.value as InspectorTab)}
        >
          <Tab value="body">Body</Tab>
          {showApp && (
            <Tab value="properties">
              Properties
              <span className={styles.tabCount}>{propCount}</span>
            </Tab>
          )}
          {showSystem && (hasJms ? <Tab value="jms">JMS</Tab> : <Tab value="system">System</Tab>)}
        </TabList>
      </div>
      <div className={styles.scroll}>
        {shownTab === 'body' && <BodyBlock row={row} needle={needle} />}
        {shownTab === 'properties' && (
          <>
            <p className={styles.note}>Application properties keep their AMQP type when the message is replayed.</p>
            <AppProperties row={row} needle={needle} />
          </>
        )}
        {shownTab === 'system' && <SystemProperties row={row} />}
        {shownTab === 'jms' && <JmsView row={row} />}
      </div>
    </aside>
  );
}

/**
 * The body: JSON with line numbers (Formatted) or as written (Raw), any other
 * text as written. `inline` is the bottom dock: a heading, no switch.
 */
function BodyBlock({ row, needle, inline }: { row: MessageRow; needle: string; inline?: boolean }) {
  const styles = useStyles();
  const [raw, setRaw] = useState(false);
  // Queue Storage: a body kept in Base64, shown decoded; "Show as stored" shows Azure's text.
  const [stored, setStored] = useState(false);
  // Large bodies are expensive to decode and check: once per body.
  const { text, isJson, bytes } = useMemo(() => {
    const t = bodyPreview(row.body);
    const b = row.body instanceof Uint8Array ? row.body.byteLength : new TextEncoder().encode(t).length;
    return { text: t, isJson: isJsonDocument(t), bytes: b };
  }, [row.body]);
  // A no-break space: "102 bytes" never splits over two lines.
  const info = [row.contentType, `${bytes.toLocaleString('en-US')}\u00a0byte${bytes === 1 ? '' : 's'}`]
    .filter(Boolean)
    .join(' · ');
  const kind = row.body instanceof Uint8Array ? 'Binary' : isJson ? 'JSON' : 'Text';
  if (row.storedAs === 'base64' && row.stored !== undefined && stored) {
    return (
      <>
        <div className={styles.bodyBar}>
          <Badge appearance="filled" shape="rounded" className={styles.kindBadge}>
            Base64
          </Badge>
          <span className={styles.bodyInfo}>As Azure stores it · {row.stored.length.toLocaleString('en-US')}&nbsp;characters</span>
          <Switch checked label="Show as stored" onChange={() => setStored(false)} />
        </div>
        <RawCode text={row.stored} needle={needle} />
      </>
    );
  }

  const content = !text ? (
    <span className={styles.empty}>(empty)</span>
  ) : isJson && !raw ? (
    <JsonCode text={text} needle={needle} />
  ) : (
    <RawCode text={text} needle={needle} />
  );

  if (inline) {
    return (
      <>
        <p className={styles.subhead}>
          Body <span className={styles.subheadMuted}>· {info}</span>
        </p>
        {content}
      </>
    );
  }
  return (
    <>
      <div className={styles.bodyBar}>
        <Badge appearance="filled" shape="rounded" className={styles.kindBadge}>
          {kind}
        </Badge>
        <span className={styles.bodyInfo}>{info}</span>
        {isJson && (
          <Segmented
            label="Body view"
            value={raw ? 'raw' : 'formatted'}
            onChange={(v) => setRaw(v === 'raw')}
            options={[
              { value: 'formatted', label: 'Formatted' },
              { value: 'raw', label: 'Raw' },
            ]}
          />
        )}
        {row.storedAs === 'base64' && row.stored !== undefined && (
          <Tooltip content="Azure keeps this body in Base64, as Azure Functions writes it: shown decoded." relationship="description">
            <Switch checked={false} label="Show as stored" onChange={() => setStored(true)} />
          </Tooltip>
        )}
      </div>
      {row.storedAs === 'base64' && <p className={styles.note}>Decoded from Base64: a copy is sent in Base64 too.</p>}
      {content}
    </>
  );
}

function AppProperties({ row, needle }: { row: MessageRow; needle: string }) {
  const styles = useStyles();
  const entries = Object.entries(row.properties ?? {});
  if (entries.length === 0) return <span className={styles.empty}>None</span>;
  return (
    <dl className={styles.kv}>
      {entries.map(([key, value]) => {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        const type = row.propertyTypes?.[key];
        return (
          <div key={key} className={styles.kvRow}>
            <dt className={styles.kvKey} data-copy-value={key} data-copy-what="Property name">
              <Highlight text={key} needle={needle} />
            </dt>
            <dd className={styles.kvValue} data-copy-value={text ?? ''} data-copy-what={`Property · ${key}`}>
              <span className={styles.mono}>
                <Highlight text={text ?? ''} needle={needle} />
              </span>
              {type && <span className={styles.type}>{type}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** "14 days", "2 h", "30 min"; the largest time to live Service Bus allows reads "Never". */
function formatTtl(ms?: number): string | undefined {
  if (ms === undefined) return undefined;
  const s = Math.round(ms / 1000);
  if (s >= 10_000 * 86_400) return 'Never';
  if (s < 120) return `${s} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${Math.round(s / 3600)} h`;
  const days = Math.round(s / 86_400);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** System keys the JMS tab shows under their JMS names (see amqp10/messages.ts). */
const JMS_SHOWN = new Set(['Durable', 'Priority', 'Group id', 'Group sequence', 'User id', 'JMS type', 'x-opt-jms-type']);

/** Application properties that look like JMS headers but aren't (a "priority" property is not JMSPriority). */
const JMS_LOOKALIKES = ['priority', 'type', 'timestamp', 'expiration', 'deliverymode', 'correlationid', 'replyto', 'destination', 'redelivered'];

/**
 * The JMS headers of an ActiveMQ or Artemis message (design D18), each with
 * the AMQP field it is read from; the broker's other annotations after them.
 */
function JmsView({ row }: { row: MessageRow }) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const jms = row.jms;
  if (!jms) return null;
  const notSet = <span className={styles.muted}>Not set</span>;
  const kind = (k?: string) => (k ? <span className={styles.type}>{k}</span> : null);
  const text = (v?: string) => (v ? <span className={styles.mono}>{v}</span> : notSet);
  const priority = jms.priority ?? 4;
  const groups: { title: string; rows: [string, ReactNode, string][] }[] = [
    {
      title: 'Identity',
      rows: [
        ['JMSMessageID', text(row.messageId), 'message-id'],
        ['JMSCorrelationID', text(row.correlationId), 'correlation-id'],
        jms.legacyType && !row.subject
          ? ['JMSType', text(jms.legacyType), 'x-opt-jms-type']
          : ['JMSType', text(row.subject), 'subject'],
        [
          'JMSDestination',
          row.to ? (
            <>
              {text(row.to)}
              {kind(jms.destinationKind)}
            </>
          ) : (
            notSet
          ),
          'to',
        ],
        [
          'JMSReplyTo',
          row.replyTo ? (
            <>
              {text(row.replyTo)}
              {kind(jms.replyToKind)}
            </>
          ) : (
            notSet
          ),
          'reply-to',
        ],
      ],
    },
    {
      title: 'Delivery',
      rows: [
        ['JMSDeliveryMode', jms.persistent ? 'Persistent' : 'Non-persistent', 'durable'],
        [
          'JMSPriority',
          <>
            <span className={styles.scale} role="img" aria-label={`Priority ${priority} on a scale from 0 to 9`}>
              {Array.from({ length: 10 }, (_, n) => (
                <span key={n} className={n === priority ? styles.scaleOn : styles.scaleOff} />
              ))}
            </span>
            <span>{priority}</span>
            {jms.priority === undefined && <span className={styles.muted}>default</span>}
          </>,
          'priority',
        ],
        [
          'JMSRedelivered',
          jms.deliveryCount > 0 ? (
            'Yes'
          ) : (
            <>
              No <span className={styles.muted}>· first delivery</span>
            </>
          ),
          'delivery-count',
        ],
        ['JMSXDeliveryCount', String(jms.deliveryCount + 1), 'delivery-count + 1'],
        [
          'JMSExpiration',
          row.expiresAtUtc ? (
            formatMessageTime(row.expiresAtUtc, zone)
          ) : (
            <>
              {notSet} <span className={styles.muted}>· never expires</span>
            </>
          ),
          'absolute-expiry-time',
        ],
      ],
    },
    {
      title: 'Time',
      rows: [
        [
          'JMSTimestamp',
          row.enqueuedTimeUtc ? (
            <>
              {formatMessageTime(row.enqueuedTimeUtc, zone)} <span className={styles.muted}>· set by the sender</span>
            </>
          ) : (
            notSet
          ),
          'creation-time',
        ],
      ],
    },
    {
      title: 'Groups and user',
      rows: [
        ['JMSXGroupID', text(jms.groupId), 'group-id'],
        ['JMSXGroupSeq', jms.groupSeq !== undefined ? String(jms.groupSeq) : notSet, 'group-sequence'],
        ['JMSXUserID', text(jms.userId), 'user-id'],
      ],
    },
    {
      title: 'Body',
      rows: [
        [
          'Message type',
          jms.messageType ? (
            <>
              {jms.messageType}
              {jms.messageType === 'BytesMessage' && <span className={styles.muted}>· body sent as bytes</span>}
              {jms.messageType === 'TextMessage' && <span className={styles.muted}>· body sent as text</span>}
            </>
          ) : (
            <>
              {notSet} <span className={styles.muted}>· read from the body</span>
            </>
          ),
          'x-opt-jms-msg-type',
        ],
        ['Content type', text(row.contentType), 'content-type'],
      ],
    },
  ];
  const others = Object.entries(row.system ?? {}).filter(([k]) => !JMS_SHOWN.has(k));
  const props = Object.entries(row.properties ?? {});
  const lookalikes = props.map(([k]) => k).filter((k) => JMS_LOOKALIKES.includes(k.toLowerCase()));
  const propText = ([k, v]: [string, unknown]): string => {
    const t = row.propertyTypes?.[k];
    return `${k}${t && t !== 'string' ? ` (${t})` : ''} ${typeof v === 'string' ? `"${v}"` : JSON.stringify(v)}`;
  };

  return (
    <div className={styles.jms}>
      {groups.map((g) => (
        <div key={g.title}>
          <p className={styles.subhead}>{g.title}</p>
          <dl className={styles.kv}>
            {g.rows.map(([name, value, field]) => (
              <div key={name} className={styles.kvRow}>
                <dt className={`${styles.kvKey} ${styles.jmsName}`}>
                  {name}
                  <span className={styles.field} title="The AMQP field it is read from">
                    {field}
                  </span>
                </dt>
                <dd className={styles.jmsValue} data-copy-text="" data-copy-what={`Header · ${name}`}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {others.length > 0 && (
        <div>
          <p className={styles.subhead}>Broker annotations</p>
          <dl className={styles.kv}>
            {others.map(([k, v]) => (
              <div key={k} className={styles.kvRow}>
                <dt className={styles.kvKey}>{k}</dt>
                <dd className={styles.kvValue} data-copy-value={String(v)} data-copy-what={`Annotation · ${k}`}>
                  <span className={styles.mono}>{String(v)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {props.length > 0 && (
        <p className={styles.infoNote}>
          <Info16Regular />
          <span>
            The sender’s own properties are on the Properties tab: {props.slice(0, 2).map(propText).join(' and ')}
            {props.length > 2 ? `, and ${props.length - 2} more` : ''}.
            {lookalikes.length > 0 &&
              ` ${lookalikes.map((k) => `“${k}”`).join(' and ')} ${lookalikes.length === 1 ? 'is an application property' : 'are application properties'}, not a JMS header.`}
          </span>
        </p>
      )}
    </div>
  );
}

/** Broker and sender system properties of a message, the empty ones left out. */
function SystemProperties({ row }: { row: MessageRow }) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const time = (iso?: string) => iso ? formatMessageTime(iso, zone) : undefined;
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const entries: [string, string | number | undefined][] = [
    [caps.positions ? 'Sequence number' : 'Position', caps.positions ? row.sequenceNumber : undefined],
    ['Message ID', row.messageId],
    // The time the sender gave, when the broker keeps none of its own.
    [caps.enqueuedTime === 'sender' ? 'Sent' : 'Enqueued', time(row.enqueuedTimeUtc)],
    [brokerUi.deliveriesLabel ?? 'Delivery count', row.deliveryCount],
    ['Stored as', row.storedAs === 'base64' ? 'Base64' : row.storedAs === 'text' ? 'Text' : undefined],
    ['Time to live', formatTtl(row.timeToLiveMs)],
    ['Expires', time(row.expiresAtUtc)],
    ['Content type', row.contentType],
    ['Correlation ID', row.correlationId],
    [brokerUi.subjectLabel, row.subject],
    ['State', row.state && row.state !== 'active' ? row.state : undefined],
    ['Scheduled for', time(row.scheduledEnqueueTimeUtc)],
    ['Session ID', row.sessionId],
    ['Partition key', row.partitionKey],
    ['To', row.to],
    ['Reply to', row.replyTo],
    ['Dead-letter reason', row.deadLetterReason],
    ['Dead-letter description', row.deadLetterErrorDescription],
    ['Dead-letter source', row.deadLetterSource],
    ['Redelivered', row.redelivered ? 'yes' : undefined],
    // Broker-specific properties, as the broker names them.
    ...Object.entries(row.system ?? {}).map(([k, v]): [string, string | number] => [
      k,
      typeof v === 'boolean' ? String(v) : v,
    ]),
  ];
  const shown = entries.filter(([, v]) => v !== undefined && v !== '');
  if (shown.length === 0) return <span className={styles.empty}>None</span>;
  return (
    <dl className={styles.kv}>
      {shown.map(([label, value]) => (
        <div key={label} className={styles.kvRow}>
          <dt className={styles.kvKey}>{label}</dt>
          <dd className={styles.kvValue} data-copy-value={String(value)} data-copy-what={`Property · ${label}`}>
            <span className={styles.mono}>{String(value)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
