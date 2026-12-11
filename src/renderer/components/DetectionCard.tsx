import { useState, type JSX } from 'react';
import { Button, Spinner, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import {
  ArrowRight16Regular,
  CheckmarkCircle16Filled,
  Lightbulb20Regular,
  PlugConnected16Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import type {
  BrokerKind,
  ConnectionDetails,
  ProbeResult,
} from '../../shared/types';
import { BROKER_NAMES } from '../../shared/connections';
import { FEATURE_QUEUE_STORAGE } from '../../shared/features';
import type { DetectedFact, Detection } from '../../shared/connectionDetect';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { electronAPI } from '../electronApi';
import { SoonChip } from './SoonChip';
import { useUi } from '../hooks/useSettings';

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '12px 16px',
    padding: '14px 16px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  found: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke) },
  warn: {
    ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1),
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
  },
  badge: {
    flexShrink: 0,
    display: 'grid',
    placeItems: 'center',
    width: '40px',
    height: '40px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground3,
  },
  warnIcon: { color: tokens.colorPaletteDarkOrangeForeground1 },
  text: { flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
  title: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
  },
  body: { margin: 0, color: tokens.colorNeutralForeground2 },
  facts: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px 16px',
    margin: '2px 0 0',
    padding: 0,
    listStyle: 'none',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    '& li': { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  },
  factLabel: { color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  guessed: { color: tokens.colorNeutralForeground3, fontStyle: 'italic' },
  answered: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '22px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorPaletteGreenBorder1}`,
    backgroundColor: tokens.colorPaletteGreenBackground1,
    color: tokens.colorPaletteGreenForeground1,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
  },
  actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  choose: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200 },
});

interface Props {
  /** Anything but a Service Bus connection string (that one has its own panel). */
  detection: Exclude<Detection, { kind: 'servicebus' | 'namespace' | 'queuestorage' | 'storage' | 'storageNoKey' | 'sql' }>;
  /** Opens the broker's form, prefilled with what was found. */
  onContinue: (broker: BrokerKind, details: ConnectionDetails) => void;
  /** Replaces the text in the box (a corrected address). */
  onReplace: (text: string) => void;
}

/**
 * What the pasted address is, and the next step: continue, ask the server, or
 * fix the port. Keyed by the address where used: another one starts afresh.
 */
export function DetectionCard({ detection, onContinue, onReplace }: Props) {
  const styles = useStyles();
  const [probe, setProbe] = useState<{ url: string; state: 'asking' } | { url: string; state: 'done'; result: ProbeResult } | null>(null);

  const facts = (list: DetectedFact[]) =>
    list.length > 0 && (
      <ul className={styles.facts}>
        {list.map((f) => (
          <li key={f.label}>
            <span className={styles.factLabel}>{f.label}</span>
            <span className={styles.mono}>{f.value}</span>
            {f.guessed && <span className={styles.guessed}>guessed</span>}
          </li>
        ))}
      </ul>
    );

  const continueButton = (broker: BrokerKind, details: ConnectionDetails) => (
    <Button appearance="primary" icon={<ArrowRight16Regular />} iconPosition="after" onClick={() => onContinue(broker, details)}>
      Continue
    </Button>
  );

  const brokerHead = (broker: BrokerKind, title: string, extra?: JSX.Element) => (
    <>
      <span className={styles.badge}>
        <BrokerLogo broker={broker} size={24} />
      </span>
      <div className={styles.title}>
        {title}
        <BetaBadge broker={broker} />
        {extra}
      </div>
    </>
  );

  if (detection.kind === 'found') {
    const broker = detection.details.broker;
    return (
      <div className={mergeClasses(styles.card, styles.found)} aria-live="polite">
        <span className={styles.badge}>
          <BrokerLogo broker={broker} size={24} />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>
            {BROKER_NAMES[broker]}
            <BetaBadge broker={broker} />
          </div>
          {facts(detection.facts)}
        </div>
        {continueButton(broker, detection.details)}
      </div>
    );
  }

  if (detection.kind === 'wrongPort') {
    return (
      <div className={mergeClasses(styles.card, styles.warn)} aria-live="polite">
        <span className={mergeClasses(styles.badge, styles.warnIcon)}>
          <Warning20Regular />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>Almost: that is the {detection.protocol} port</div>
          <p className={styles.body}>Ridestack reads ActiveMQ and Artemis over AMQP. The AMQP port is usually 5672.</p>
        </div>
        <Button onClick={() => onReplace(detection.suggestion)}>Use {detection.suggestion}</Button>
      </div>
    );
  }

  // A GraphQL API: the start page shows its own card.
  if (detection.kind === 'graphql') return null;
  if (detection.kind === 'unknown') {
    return (
      <div className={styles.card} aria-live="polite">
        <span className={styles.badge}>
          <Lightbulb20Regular />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>Not sure what this is</div>
          <p className={styles.body}>Pick your broker below: its form says what it needs.</p>
        </div>
      </div>
    );
  }

  // An AMQP address: any of the three brokers. Ask the server.
  const d = detection;
  const where = `${d.host}:${d.port}`;
  const ask = (): void => {
    const url = d.url;
    setProbe({ url, state: 'asking' });
    void electronAPI.probeConnection(d.probeUrl).then(
      (result) => setProbe((p) => (p?.url === url ? { url, state: 'done', result } : p)),
      (err: unknown) => setProbe((p) => (p?.url === url ? { url, state: 'done', result: { error: (err as Error)?.message ?? String(err) } } : p)),
    );
  };
  const detailsFor = (
    broker: BrokerKind,
    result?: ProbeResult,
  ): Extract<NonNullable<ConnectionDetails>, { amqpUrl: string }> => {
    const http = d.tls ? 'https' : 'http';
    if (broker === 'rabbitmq') {
      return {
        broker,
        amqpUrl: d.url,
        managementUrl: result?.managementUrl ?? `${http}://${d.host}:${d.tls ? 15671 : 15672}`,
        vhost: d.vhost,
        username: d.username,
      };
    }
    const path = broker === 'artemis' ? '/console/jolokia' : '/api/jolokia';
    return {
      broker: broker === 'artemis' ? 'artemis' : 'activemq',
      amqpUrl: d.url,
      jolokiaUrl: result?.consoleUrl ?? `${http}://${d.host}:8161${path}`,
      username: d.username,
    };
  };
  const chooser = (kinds: BrokerKind[], result?: ProbeResult) => (
    <div className={styles.choose}>
      <span className={styles.factLabel}>Or choose:</span>
      {kinds.map((k) => (
        <Button key={k} size="small" icon={<BrokerLogo broker={k} />} onClick={() => onContinue(k, detailsFor(k, result))}>
          {BROKER_NAMES[k]}
        </Button>
      ))}
    </div>
  );

  if (probe?.state === 'asking') {
    return (
      <div className={styles.card} aria-live="polite">
        <span className={styles.badge}>
          <Spinner size="tiny" />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>Knocking on {where}…</div>
          <p className={styles.body}>Ridestack opens an AMQP connection to see who answers. Nothing is read or sent.</p>
        </div>
      </div>
    );
  }

  if (probe?.state === 'done') {
    const r = probe.result;
    if (r.broker) {
      const found: DetectedFact[] = [{ label: 'Answered in', value: `${r.protocol ?? 'AMQP'} on ${where}` }];
      const details = detailsFor(r.broker, r);
      if (details.broker === 'rabbitmq') {
        found.push({ label: 'Management API', value: details.managementUrl, guessed: !r.managementUrl });
      } else {
        found.push({ label: 'Console', value: details.jolokiaUrl, guessed: !r.consoleUrl });
      }
      if (d.username) found.push({ label: 'User', value: d.username });
      return (
        <div className={mergeClasses(styles.card, styles.found)} aria-live="polite">
          <div className={styles.text} style={{ flexDirection: 'row', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {brokerHead(
              r.broker,
              `It is ${BROKER_NAMES[r.broker]}${r.version ? ` ${r.version}` : ''}`,
              <span className={styles.answered}>
                <CheckmarkCircle16Filled />
                Answered
              </span>,
            )}
            <div style={{ flexBasis: '100%' }}>{facts(found)}</div>
          </div>
          {continueButton(r.broker, details)}
        </div>
      );
    }
    if (r.protocol === 'AMQP 1.0') {
      return (
        <div className={styles.card} aria-live="polite">
          <span className={styles.badge}>
            <PlugConnected16Regular />
          </span>
          <div className={styles.text}>
            <div className={styles.title}>It speaks AMQP 1.0: ActiveMQ Classic or Artemis</div>
            <p className={styles.body}>It wants a login before saying which. Which one is it?</p>
            {chooser(['activemq', 'artemis'])}
          </div>
        </div>
      );
    }
    return (
      <div className={mergeClasses(styles.card, styles.warn)} aria-live="polite">
        <span className={mergeClasses(styles.badge, styles.warnIcon)}>
          <Warning20Regular />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>No broker answered</div>
          <p className={styles.body}>{r.error ?? `${where} didn't say which broker it is.`}</p>
          {chooser(['rabbitmq', 'activemq', 'artemis'])}
        </div>
        <Button onClick={ask}>Ask again</Button>
      </div>
    );
  }

  return (
    <div className={styles.card} aria-live="polite">
      <span className={styles.badge}>
        <PlugConnected16Regular />
      </span>
      <div className={styles.text}>
        <div className={styles.title}>An AMQP address</div>
        <p className={styles.body}>
          RabbitMQ, ActiveMQ and Artemis all speak AMQP. Ridestack can ask {where} which one it is.
        </p>
        {chooser(['rabbitmq', 'activemq', 'artemis'])}
      </div>
      <div className={styles.actions}>
        <Button appearance="primary" icon={<PlugConnected16Regular />} onClick={ask}>
          Ask the server
        </Button>
      </div>
    </div>
  );
}

interface ServiceBusOnlyProps {
  /** Anything but a Service Bus connection string (that one has its own panel). */
  detection: Exclude<Detection, { kind: 'servicebus' | 'namespace' | 'queuestorage' | 'storage' | 'storageNoKey' | 'sql' }>;
  /** Opens Feedback & roadmap's vote; absent when its card is hidden. */
  onVote?: () => void;
}

/**
 * In place of DetectionCard in a build that connects to Service Bus only
 * (features.config.ts `otherBrokers`): what the pasted text is, and that the
 * other brokers come in a later version.
 */
export function ServiceBusOnlyCard({ detection, onVote }: ServiceBusOnlyProps) {
  const styles = useStyles();
  // With upcoming features hidden (Settings › What's shown), nothing is announced: it only says what Ridestack opens.
  const upcoming = useUi().showUpcoming;
  if (detection.kind === 'unknown') {
    return (
      <div className={styles.card} aria-live="polite">
        <span className={styles.badge}>
          <Lightbulb20Regular />
        </span>
        <div className={styles.text}>
          <div className={styles.title}>{FEATURE_QUEUE_STORAGE ? 'Not a connection string Ridestack knows' : 'Not a Service Bus connection string'}</div>
          <p className={styles.body}>
            Paste the namespace&apos;s connection string from the Azure portal: it starts with Endpoint=sb:// and
            holds a SharedAccessKey.
            {FEATURE_QUEUE_STORAGE && ' Or a storage account’s, from its Access keys: it holds AccountName= and AccountKey=.'}
          </p>
        </div>
      </div>
    );
  }
  // A console or management address names its broker; an AMQP address could be any of them.
  const broker = detection.kind === 'found' ? detection.details.broker : null;
  return (
    <div className={styles.card} aria-live="polite">
      <span className={styles.badge}>
        {broker ? <BrokerLogo broker={broker} size={24} /> : <PlugConnected16Regular />}
      </span>
      <div className={styles.text}>
        <div className={styles.title}>
          {broker ? BROKER_NAMES[broker] : 'RabbitMQ, ActiveMQ or Artemis'}
          {upcoming && <SoonChip />}
        </div>
        <p className={styles.body}>
          {broker ? 'This is its address.' : 'This is the address of a broker other than Service Bus.'} For now Ridestack
          connects to Azure Service Bus{FEATURE_QUEUE_STORAGE ? ' and Azure Queue Storage' : ''}
          {upcoming ? ': RabbitMQ, ActiveMQ and Artemis come in a future version.' : ' only.'}
        </p>
      </div>
      {onVote && upcoming && (
        <div className={styles.actions}>
          <Button onClick={onVote}>Vote for it</Button>
        </div>
      )}
    </div>
  );
}
