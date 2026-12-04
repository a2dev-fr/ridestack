// What a storage tab opens on: the account, its containers, tables and queues, how this tab signs
// in and what it may change, and a few searches to start from. Nothing is listed blob by blob here.
import { Button, Skeleton, SkeletonItem, makeStyles, tokens } from '@fluentui/react-components';
import { LockClosed16Regular, Search16Regular } from '@fluentui/react-icons';
import type { StorageContainer, StorageTableInfo } from '../../../shared/types';
import { useStorageTab } from './useStorage';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, overflow: 'auto' },
  head: { display: 'flex', flexDirection: 'column', padding: '12px 20px 4px' },
  crumb: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  kind: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
  },
  pane: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '12px 20px 20px' },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px' },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '12px 16px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  label: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  figure: { margin: '2px 0 0', fontSize: '28px', lineHeight: '36px', fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
  value: { margin: '2px 0 0', fontWeight: tokens.fontWeightSemibold },
  meta: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  lock: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
});

function Figure({ value, sub }: { value: number | null; sub: string }) {
  const styles = useStyles();
  if (value === null) {
    return (
      <Skeleton aria-label="Counting">
        <SkeletonItem shape="rectangle" size={28} style={{ width: '56px', margin: '6px 0 4px' }} />
        <SkeletonItem shape="rectangle" size={12} style={{ width: '70%' }} />
      </Skeleton>
    );
  }
  return (
    <>
      <p className={styles.figure}>{value}</p>
      <p className={styles.meta}>{sub}</p>
    </>
  );
}

interface Props {
  containers: StorageContainer[] | null;
  tables: StorageTableInfo[] | null;
  queues?: { name: string }[] | null;
  onSearch: (input: string) => void;
}

export function StorageOverview({ containers, tables, queues, onSearch }: Props) {
  const styles = useStyles();
  const { info, locks } = useStorageTab();
  const writeLock = locks.locked('write');
  const how =
    info.auth === 'entra'
      ? info.viaKey
        ? 'Microsoft Entra ID, through the account key'
        : 'Microsoft Entra ID'
      : info.auth === 'key'
        ? 'the account key'
        : 'a SAS';
  const examples = ['*.json', '"FAILED"', 'modified:24h', '/order-\\d+/', 'size:>1mb'];
  return (
    <section className={styles.root} aria-label="Overview">
      <div className={styles.head}>
        <span className={styles.crumb}>
          Azure Storage{info.isEmulator ? ' · Azurite' : ''} · {info.blobEndpoint}
        </span>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{info.accountName}</h1>
          <span className={styles.kind}>Storage account</span>
        </div>
      </div>
      <div className={styles.pane}>
        <div className={styles.cards}>
          <div className={styles.card}>
            <p className={styles.label}>Blob containers</p>
            <Figure value={containers ? containers.length : null} sub={info.scopedContainer ? `This SAS opens ${info.scopedContainer} only` : 'Open one in the tree, or search them all'} />
          </div>
          <div className={styles.card}>
            <p className={styles.label}>Tables</p>
            <Figure value={tables ? tables.length : null} sub={info.tableEndpoint ? (tables ?? []).slice(0, 3).map((t) => t.name).join(', ') || 'None yet' : 'No table endpoint on this connection'} />
          </div>
          {queues !== undefined && (
            <div className={styles.card}>
              <p className={styles.label}>Queues</p>
              <Figure value={queues ? queues.length : null} sub="Opened in the message list" />
            </div>
          )}
          <div className={styles.card}>
            <p className={styles.label}>This tab</p>
            <p className={styles.value}>
              {writeLock ? (
                <span className={styles.lock}>
                  <LockClosed16Regular /> Read only
                </span>
              ) : (
                'Reads and writes'
              )}
            </p>
            <p
              className={styles.meta}
              title={
                info.viaKey
                  ? 'No Storage data role of your Azure account covers this account, but your roles let Ridestack read its keys: it opens it with one, as the Azure portal does, and keeps it in memory for this tab.'
                  : undefined
              }
            >
              {writeLock ? writeLock.title : `Signed in with ${how}`}
            </p>
          </div>
        </div>
        <div className={styles.card} style={{ gap: '8px' }}>
          <p className={styles.value} style={{ margin: 0 }}>
            Search the whole account
          </p>
          <p className={styles.meta}>
            Names and paths first; the content of what matches only when you put text in quotes. Ridestack lists page by page and stops at its budget.
          </p>
          <div className={styles.chips}>
            {examples.map((x) => (
              <Button key={x} size="small" shape="circular" icon={<Search16Regular />} className={styles.mono} onClick={() => onSearch(x)}>
                {x}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
