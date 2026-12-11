// The SQL tab's overview: the server, who Ridestack is there and what that login may do (the
// pips), what protects this tab (decision 6A, said honestly), the board of pinned charts (lot 3),
// and the databases.
import { memo } from 'react';
import { Button, MessageBar, MessageBarBody, Skeleton, SkeletonItem, Text, makeStyles, tokens } from '@fluentui/react-components';
import { Database20Regular, LockClosed16Regular, ShieldCheckmark16Regular, WindowConsole20Regular } from '@fluentui/react-icons';
import type { ConnectionEnvironment, SqlDatabase, SqlServerInfo } from '../../../shared/types';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { RightsPips } from './SqlParts';
import { SqlBoard } from './SqlBoard';
import type { ConsoleRequest } from './SqlConsole';

const useStyles = makeStyles({
  // Its parts keep their height: the page scrolls instead of squeezing them.
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: '20px', '& > *': { flexShrink: 0 } },
  head: { display: 'flex', alignItems: 'center', gap: '14px' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  sub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  facts: { display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 20px', margin: 0, alignItems: 'center' },
  dt: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  dd: { margin: 0, fontSize: tokens.fontSizeBase300, display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  section: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, letterSpacing: '0.02em', textTransform: 'uppercase', color: tokens.colorNeutralForeground3 },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '10px' },
  card: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '12px 14px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    minWidth: 0,
  },
  cardName: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  guard: { maxWidth: '760px' },
});

interface Props {
  server: SqlServerInfo | null;
  databases: SqlDatabase[] | null;
  environment?: ConnectionEnvironment;
  /** A saved connection: its board of pinned charts shows (lot 3). */
  saved: boolean;
  onOpenConsole: () => void;
  onOpenChart: (request: ConsoleRequest) => void;
}

function SqlOverviewView({ server, databases, environment, saved, onOpenConsole, onOpenChart }: Props) {
  const { rules } = useTabEnvironment();
  const styles = useStyles();
  if (!server) {
    return (
      <div className={styles.root}>
        <Skeleton aria-label="Reading the server" style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '520px' }}>
          {[60, 80, 45, 70].map((w, i) => (
            <SkeletonItem key={i} shape="rectangle" size={16} style={{ width: `${w}%` }} />
          ))}
        </Skeleton>
      </div>
    );
  }
  const guard =
    server.engine === 'postgres'
      ? 'The console runs every statement in a READ ONLY transaction: PostgreSQL itself refuses any change.'
      : 'SQL Server can’t open a read-only session: Ridestack reads each batch before sending it, and sends only what it recognizes as a read. The real guard is a login that may only read.';
  const writes = server.rights.write || server.rights.ddl || server.rights.admin;
  const level = rules.allow;
  const where = environment ? ` (${environment.name})` : '';
  const lead =
    level === 'read'
      ? `This tab reads only${where}.`
      : level === 'messages'
        ? `This tab changes rows${where}: through the table’s ticket, or the console behind its seat belt.`
        : `This tab changes rows and the schema${where}: through the ticket, the console behind its seat belt, and definitions.`;
  const user = databases?.filter((d) => !d.system || d.current) ?? [];
  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <BrokerLogo broker={server.engine} size={32} labelled />
        <div>
          <div className={styles.title}>{server.server}</div>
          <div className={styles.sub}>
            {server.product}
            {server.edition ? ` · ${server.edition}` : ''}
          </div>
        </div>
        <span style={{ flex: 1 }} />
        <Button icon={<WindowConsole20Regular />} onClick={onOpenConsole}>
          Open the console
        </Button>
      </div>
      <dl className={styles.facts}>
        <dt className={styles.dt}>Signed in as</dt>
        <dd className={styles.dd}>{server.user}</dd>
        <dt className={styles.dt}>Database</dt>
        <dd className={styles.dd}>{server.database}</dd>
        <dt className={styles.dt}>Encryption</dt>
        <dd className={styles.dd}>
          {server.tls.on ? <ShieldCheckmark16Regular /> : <LockClosed16Regular />}
          {server.tls.on ? (server.tls.version ?? 'TLS') : 'None'}
        </dd>
        <dt className={styles.dt}>Your access</dt>
        <dd className={styles.dd}>
          <RightsPips rights={server.rights} />
        </dd>
      </dl>
      <MessageBar intent={writes ? 'warning' : 'info'} className={styles.guard}>
        <MessageBarBody>
          <strong>{lead}</strong> {level === 'read' ? guard : 'Reads go as reads; every change runs in a transaction Ridestack keeps only once it is checked.'}
          {writes ? ' This login could change data: for PROD, prefer a login that only reads.' : ''}
        </MessageBarBody>
      </MessageBar>
      <SqlBoard environment={environment} saved={saved} onOpenChart={onOpenChart} />
      <Text className={styles.section}>Databases</Text>
      <div className={styles.cards}>
        {databases === null
          ? null
          : user.map((d) => (
              <div key={d.name} className={styles.card}>
                <Database20Regular />
                <div style={{ minWidth: 0 }}>
                  <div className={styles.cardName}>{d.name}</div>
                  <div className={styles.sub}>
                    {d.current ? 'Connected · ' : ''}
                    {d.sizeMb !== undefined ? `${d.sizeMb.toLocaleString('en-US')} MB` : (d.state ?? '')}
                  </div>
                </div>
              </div>
            ))}
      </div>
    </div>
  );
}

export const SqlOverview = memo(SqlOverviewView);
