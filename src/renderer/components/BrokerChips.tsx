import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import type { BrokerKind } from '../../shared/types';
import { BROKER_NAMES, brokerAvailable } from '../../shared/connections';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { useUi } from '../hooks/useSettings';
import { SoonChip } from './SoonChip';

/** What each broker is, and what a connection to it needs: the chip's tooltip. */
const ABOUT: Record<BrokerKind, { desc: string; need: string }> = {
  servicebus: {
    desc: 'Queues, topics and subscriptions in Azure, or the local emulator.',
    need: 'A connection string, from Shared access policies.',
  },
  rabbitmq: {
    desc: 'Queues, exchanges and the bindings between them.',
    need: 'An AMQP URL and the management plugin.',
  },
  activemq: {
    desc: 'Queues and topics, read over AMQP.',
    need: 'An AMQP URL; the console (Jolokia) to list queues and see counts.',
  },
  artemis: {
    desc: 'Addresses, each with anycast or multicast queues.',
    need: 'An AMQP URL and the web console (Jolokia).',
  },
  queuestorage: {
    desc: 'The queues of a storage account, and the dead letters Azure Functions leaves beside them.',
    need: 'A connection string, from Access keys, or a SAS URL.',
  },
  storage: {
    desc: 'Blobs, containers and tables of a storage account, with fast full-account search and inline editing.',
    need: 'A connection string, from Access keys, or a Blob SAS URL.',
  },
  sqlserver: {
    desc: 'Databases of SQL Server or Azure SQL: tables read by key, the console in read-only mode.',
    need: 'A connection string, the server’s address, or its Azure portal page; Entra ID, a SQL login or NTLM.',
  },
  graphql: {
    desc: 'A GraphQL API: its schema read, queries composed as a ticket or as text, the answer checked.',
    need: 'Its address, or a cURL copied from the browser’s DevTools; a token, Basic or Entra ID.',
  },
  postgres: {
    desc: 'Databases of PostgreSQL or Azure Database for PostgreSQL, read in a read-only transaction.',
    need: 'A postgres:// URI or the server’s address; a password, a client certificate or Entra ID.',
  },
};

const GROUPS: { label: string; brokers: BrokerKind[] }[] = [
  { label: 'Messaging', brokers: ['servicebus', 'rabbitmq', 'activemq', 'artemis'] },
  { label: 'Storage', brokers: ['queuestorage', 'storage'] },
  { label: 'Databases', brokers: ['sqlserver', 'postgres'] },
  { label: 'APIs', brokers: ['graphql'] },
];

const useStyles = makeStyles({
  groups: { display: 'grid' },
  group: {
    display: 'grid', gridTemplateColumns: '112px minmax(0, 1fr)', alignItems: 'baseline', gap: '6px 14px',
    padding: '10px 0', borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    '@media (max-width: 620px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  heading: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  row: { display: 'flex', flexWrap: 'wrap', gap: '6px 8px' },
  chip: { minWidth: 0, gap: '6px', fontWeight: tokens.fontWeightRegular },
  name: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  dim: { opacity: 0.55 },
});

interface Props {
  onPick: (broker: BrokerKind) => void;
}

/**
 * One chip per broker, what it is and needs in its tooltip: the start page's "Or start from a
 * broker". A broker this build doesn't connect to yet is marked Soon (hidden with upcoming features off).
 */
export function BrokerChips({ onPick }: Props) {
  const styles = useStyles();
  const ui = useUi();
  const chip = (b: BrokerKind) =>
        brokerAvailable(b) ? (
          <Tooltip key={b} content={`${ABOUT[b].desc} ${ABOUT[b].need}`} relationship="description">
            <Button className={styles.chip} icon={<BrokerLogo broker={b} />} onClick={() => onPick(b)}>
              <span className={styles.name}>
                {BROKER_NAMES[b]}
                <BetaBadge broker={b} size="small" tooltip={false} />
              </span>
            </Button>
          </Tooltip>
        ) : (
          <Tooltip key={b} content={`${ABOUT[b].desc} Coming in a future version.`} relationship="description">
            <Button className={styles.chip} disabledFocusable icon={<BrokerLogo broker={b} className={styles.dim} />}>
              <span className={styles.name}>
                {BROKER_NAMES[b]}
                <SoonChip />
              </span>
            </Button>
          </Tooltip>
        );

  return (
    <div className={styles.groups}>
      {GROUPS.map(({ label, brokers }) => {
        const visible = brokers.filter((broker) => brokerAvailable(broker) || ui.showUpcoming);
        return visible.length > 0 && (
          <div key={label} role="group" aria-label={label} className={styles.group}>
            <h3 className={styles.heading}>{label}</h3>
            <div className={styles.row}>{visible.map(chip)}</div>
          </div>
        );
      })}
    </div>
  );
}
