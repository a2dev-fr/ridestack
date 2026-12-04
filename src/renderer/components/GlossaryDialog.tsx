import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import type { BrokerKind } from '../../shared/types';
import { BROKER_KINDS, BROKER_NAMES } from '../../shared/connections';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';

type MessageBrokerKind = Exclude<BrokerKind, 'storage' | 'sqlserver' | 'postgres' | 'graphql'>;
const GLOSSARY_BROKERS: readonly MessageBrokerKind[] = BROKER_KINDS.filter(
  (b): b is MessageBrokerKind => b !== 'storage' && b !== 'sqlserver' && b !== 'postgres' && b !== 'graphql',
);

/** One idea, in each broker's words: [main text, small print]. */
type Words = Record<MessageBrokerKind, [string, string?]>;

const ROWS: { idea: string; words: Words }[] = [
  {
    idea: 'Where you send',
    words: {
      servicebus: ['Queue or topic'],
      rabbitmq: ['Exchange', 'or a queue, through the default exchange'],
      activemq: ['Queue or topic'],
      artemis: ['Address'],
      queuestorage: ['Queue'],
    },
  },
  {
    idea: 'Where messages wait',
    words: {
      servicebus: ['Queue, or a subscription of a topic'],
      rabbitmq: ['Queue', 'classic, quorum or stream'],
      activemq: ['Queue, or a durable topic subscriber'],
      artemis: ['Queue, on an address'],
      queuestorage: ['Queue', 'in a storage account'],
    },
  },
  {
    idea: 'Who gets a copy',
    words: {
      servicebus: ['Each subscription whose rules match', 'SQL or correlation filters'],
      rabbitmq: ['Each queue whose binding matches', 'routing key or headers'],
      activemq: ['Every subscriber of the topic', 'selector optional'],
      artemis: ['Multicast: every queue · Anycast: one', 'queue filter optional'],
      queuestorage: ['No routing: one consumer takes each message'],
    },
  },
  {
    idea: 'Failed messages',
    words: {
      servicebus: ['The entity’s own dead-letter sub-queue'],
      rabbitmq: ['The queue its dead-letter exchange routes to', 'set per queue'],
      activemq: ['ActiveMQ.DLQ', 'shared by default'],
      artemis: ['The dead-letter address', 'address settings, DLQ by default'],
      queuestorage: ['A sister queue Azure Functions makes', 'after 5 failed tries, by default'],
    },
  },
  {
    idea: 'Reading without taking',
    words: {
      servicebus: ['Peek'],
      rabbitmq: ['Snapshot: take and hand back', 'streams are read in place'],
      activemq: ['Browse'],
      artemis: ['Browse'],
      queuestorage: ['Peek: the first 32 only', 'the rest: received, then given back'],
    },
  },
  {
    idea: 'Follow live',
    words: { servicebus: ['Yes'], rabbitmq: ['Streams only'], activemq: ['Yes'], artemis: ['Yes'], queuestorage: ['No'] },
  },
  {
    idea: 'Keep related messages in order',
    words: {
      servicebus: ['Sessions'],
      rabbitmq: ['Single active consumer', 'on the queue'],
      activemq: ['Message groups', 'JMSXGroupID'],
      artemis: ['Message groups', 'JMSXGroupID'],
      queuestorage: ['No'],
    },
  },
  {
    idea: 'Purge a period',
    words: {
      servicebus: ['Yes'],
      rabbitmq: ['No: the whole queue only'],
      activemq: ['Yes', 'by JMSTimestamp'],
      artemis: ['Yes', 'by JMSTimestamp'],
      queuestorage: ['No: the whole queue only'],
    },
  },
];

const useStyles = makeStyles({
  surface: { maxWidth: '1100px', width: 'calc(100vw - 48px)' },
  scroll: { overflowX: 'auto' },
  table: { width: '100%', minWidth: '760px', borderCollapse: 'separate', borderSpacing: 0, fontSize: tokens.fontSizeBase200 },
  th: {
    padding: '10px 12px',
    textAlign: 'left',
    verticalAlign: 'bottom',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  head: { display: 'flex', alignItems: 'center', gap: '8px' },
  idea: {
    width: '160px',
    padding: '10px 12px',
    textAlign: 'left',
    verticalAlign: 'top',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  td: {
    padding: '10px 12px',
    verticalAlign: 'top',
    color: tokens.colorNeutralForeground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  current: { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorNeutralForeground1 },
  currentHead: { boxShadow: `inset 0 3px 0 ${tokens.colorCompoundBrandStroke}` },
  small: { display: 'block', color: tokens.colorNeutralForeground3 },
});

interface Props {
  open: boolean;
  /** The broker of the tab: its column is highlighted. */
  current?: BrokerKind;
  onClose: () => void;
}

/** The same ideas in each broker's words (design bonus, board 8). */
export function GlossaryDialog({ open, current, onClose }: Props) {
  const styles = useStyles();
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Same idea, different words</DialogTitle>
          <DialogContent>
            <p style={{ marginTop: 0 }}>
              Ridestack uses each broker’s own words. Here is how they line up
              {current ? '; the highlighted column is the tab you are on.' : '.'}
            </p>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.th}>
                      <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>Idea</span>
                    </th>
                    {GLOSSARY_BROKERS.map((b) => (
                      <th key={b} scope="col" className={mergeClasses(styles.th, b === current && styles.current, b === current && styles.currentHead)}>
                        <span className={styles.head}>
                          <BrokerLogo broker={b} />
                          {BROKER_NAMES[b]}
                          <BetaBadge broker={b} size="small" tooltip={false} />
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((r) => (
                    <tr key={r.idea}>
                      <th scope="row" className={styles.idea}>
                        {r.idea}
                      </th>
                      {GLOSSARY_BROKERS.map((b) => (
                        <td key={b} className={mergeClasses(styles.td, b === current && styles.current)}>
                          {r.words[b][0]}
                          {r.words[b][1] && <span className={styles.small}>{r.words[b][1]}</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
