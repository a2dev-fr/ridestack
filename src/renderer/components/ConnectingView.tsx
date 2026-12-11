import { Skeleton, SkeletonItem, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components';
import type { BrokerKind } from '../../shared/types';
import { brokerUi } from '../brokers';
import { BrokerLogo } from '../brokers/BrokerIdentity';

const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  bar: {
    height: '44px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '16px',
    padding: '0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  body: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    overflow: 'hidden',
  },
  side: {
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '14px 12px',
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    overflow: 'hidden',
  },
  detail: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    padding: '24px 28px',
    overflow: 'hidden',
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    minWidth: 0,
  },
  title: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
  },
  name: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  cards: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
    gap: '12px',
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '14px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
});

/** Widths of the sidebar's placeholder rows: a list's ragged edge, not a block. */
const ROWS = [62, 80, 48, 72, 56, 84, 44, 68, 76, 52];

/**
 * What a tab shows while it connects: the workspace's shape (command bar, sidebar, overview) in
 * shimmer, with what is being opened, so the start page doesn't stand in for a connection that
 * is on its way. Also the fallback of a workspace whose code is still loading.
 */
export function ConnectingView(props: { broker: BrokerKind | null; name: string | null; sidebarWidth: number; connected?: boolean }) {
  const { broker, name, sidebarWidth, connected } = props;
  const styles = useStyles();
  const product = broker ? brokerUi(broker).product : null;
  const what = name ?? product ?? 'the connection';
  return (
    <div className={styles.root} role="status" aria-busy="true" aria-label={connected ? `Opening ${what}` : `Connecting to ${what}`}>
      <div className={styles.bar} aria-hidden>
        {[120, 90, 110, 70].map((w, i) => (
          <Skeleton key={i} style={{ width: w }}>
            <SkeletonItem shape="rectangle" size={16} />
          </Skeleton>
        ))}
      </div>
      <div className={styles.body}>
        <div className={styles.side} style={{ width: sidebarWidth }} aria-hidden>
          <Skeleton>
            <SkeletonItem shape="rectangle" size={28} />
          </Skeleton>
          {ROWS.map((w, i) => (
            <Skeleton key={i} style={{ width: `${w}%` }}>
              <SkeletonItem shape="rectangle" size={16} />
            </Skeleton>
          ))}
        </div>
        <div className={styles.detail}>
          <div className={styles.head}>
            {broker && <BrokerLogo broker={broker} size={32} />}
            <div className={styles.title}>
              <Text size={500} weight="semibold" className={styles.name}>
                {what}
              </Text>
              <div className={styles.head}>
                <Spinner size="extra-tiny" />
                <Text size={200}>{connected ? 'Opening…' : product ? `Connecting to ${product}…` : 'Connecting…'}</Text>
              </div>
            </div>
          </div>
          <div className={styles.cards} aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={styles.card}>
                <Skeleton style={{ width: '50%' }}>
                  <SkeletonItem shape="rectangle" size={12} />
                </Skeleton>
                <Skeleton style={{ width: '35%' }}>
                  <SkeletonItem shape="rectangle" size={28} />
                </Skeleton>
              </div>
            ))}
          </div>
          <Skeleton aria-hidden style={{ width: '100%' }}>
            <SkeletonItem shape="rectangle" size={128} />
          </Skeleton>
        </div>
      </div>
    </div>
  );
}
