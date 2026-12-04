import { useEffect, useState } from 'react';
import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { ArrowClockwise20Regular, Circle12Filled, Copy20Regular, FolderOpen20Regular, Play20Regular, Stop20Regular } from '@fluentui/react-icons';
import type { SavedConnection } from '../../../shared/types';
import { localConnectionString } from '../../../shared/local';
import { useLocalBrokers } from '../../hooks/useLocalBrokers';
import { formatSize, runningSince } from './localTotals';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    padding: '16px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' },
  h2: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  grow: { flexGrow: 1 },
  stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px 24px' },
  label: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  value: { margin: '2px 0 0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 6px', fontWeight: tokens.fontWeightSemibold },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightRegular },
  dot: { color: tokens.colorPaletteGreenForeground1 },
  dotOff: { color: tokens.colorNeutralForeground4 },
  subhead: { margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  codeRow: { display: 'flex', alignItems: 'flex-start', gap: '8px' },
  code: {
    flexGrow: 1,
    minWidth: 0,
    margin: 0,
    padding: '8px 10px',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    overflowWrap: 'anywhere',
  },
  hint: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The emulator saves within a second of a change: its folder's size is right after this. */
const SAVED_AFTER_MS = 1_500;

/** On the overview of a local broker: its emulator, address and connection string. */
export function LocalOverviewCard({ connection: c, messages }: { connection: SavedConnection; messages?: number }) {
  const styles = useStyles();
  const local = useLocalBrokers();
  const status = local.status(c.id);
  // The size of its folder, read again as its messages change: at once, and once more after the
  // emulator's next save (within a second of a change), so a copy just made is counted.
  const [size, setSize] = useState<number | null>(null);
  const running = status.state === 'running';
  useEffect(() => {
    let live = true;
    const read = (): void => {
      electronAPI.getLocalDataSize(c.id).then(
        (bytes) => live && setSize(bytes),
        () => undefined,
      );
    };
    read();
    const again = running ? window.setTimeout(read, SAVED_AFTER_MS) : undefined;
    return () => {
      live = false;
      window.clearTimeout(again);
    };
  }, [c.id, messages, running, status.state]);
  const dataText = [
    size !== null ? formatSize(size) : null,
    messages !== undefined ? `${messages.toLocaleString()} message${messages === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const port = c.local?.port ?? 0;
  const source = c.local?.source;
  return (
    <section className={styles.card} aria-labelledby="local-overview">
      <div className={styles.head}>
        <h2 id="local-overview" className={styles.h2}>
          {running ? 'Running on this computer' : 'On this computer'}
        </h2>
        <span className={styles.grow} />
        {running ? (
          <Button appearance="subtle" icon={<ArrowClockwise20Regular />} onClick={() => void local.act(c.id, c.label, 'restart')}>
            Restart
          </Button>
        ) : (
          <Button
            appearance="subtle"
            icon={<Play20Regular />}
            disabled={status.state === 'starting' || status.state === 'stopping'}
            onClick={() => void local.act(c.id, c.label, 'start')}
          >
            Start
          </Button>
        )}
        <Button appearance="subtle" icon={<Stop20Regular />} disabled={!running} onClick={() => void local.act(c.id, c.label, 'stop')}>
          Stop
        </Button>
      </div>
      <div className={styles.stats}>
        <div>
          <p className={styles.label}>State</p>
          <p className={styles.value}>
            <Circle12Filled className={running ? styles.dot : styles.dotOff} />
            {running && status.since ? `Running since ${runningSince(status.since)}` : status.state === 'failed' ? 'Stopped' : capitalize(status.state)}
          </p>
        </div>
        <div>
          <p className={styles.label}>Address</p>
          <p className={`${styles.value} ${styles.mono}`}>localhost:{port}</p>
        </div>
        <div>
          <p className={styles.label}>{source?.kind === 'copy' ? 'Copied from' : 'Started from'}</p>
          <p className={styles.value}>
            {source?.kind === 'copy'
              ? `${source.label} · ${new Date(source.at).toLocaleDateString()}`
              : source?.kind === 'file'
                ? source.fileName
                : 'Empty'}
          </p>
        </div>
        <div>
          <p className={styles.label}>Data on disk</p>
          <p className={styles.value}>
            {dataText}
            <Button size="small" appearance="transparent" icon={<FolderOpen20Regular />} onClick={() => void electronAPI.openLocalFolder(c.id)}>
              Open the folder
            </Button>
          </p>
        </div>
      </div>
      <p className={styles.subhead}>Connection string for your apps</p>
      <div className={styles.codeRow}>
        <code className={styles.code}>{localConnectionString(port)}</code>
        <Tooltip content="Copy the connection string" relationship="label">
          <Button icon={<Copy20Regular />} onClick={() => void local.copyConnectionString(c.id, c.label)}>
            Copy
          </Button>
        </Tooltip>
      </div>
      <p className={styles.hint}>.NET needs UseDevelopmentEmulator=true to use the port. The Node and Java SDKs accept it too.</p>
    </section>
  );
}
