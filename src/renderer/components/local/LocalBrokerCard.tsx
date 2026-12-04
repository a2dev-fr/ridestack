import {
  Button,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  ProgressBar,
  Spinner,
  Tooltip,
  makeStyles,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise20Regular,
  ArrowUpload20Regular,
  Circle12Filled,
  Copy20Regular,
  Delete16Regular,
  MoreHorizontal20Regular,
  Play20Regular,
  PlugConnected20Regular,
  Settings20Regular,
  Stop20Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, LocalBrokerStatus, SavedConnection } from '../../../shared/types';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { useLocalBrokers } from '../../hooks/useLocalBrokers';
import { runningSince } from './localTotals';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  card: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px 12px 16px 16px',
    minWidth: 0,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transitionProperty: 'border-color, box-shadow',
    transitionDuration: tokens.durationFaster,
    ':hover': { ...shorthands.borderColor(tokens.colorNeutralStroke1Hover), boxShadow: tokens.shadow4 },
  },
  head: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '32px' },
  grow: { flexGrow: 1 },
  state: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  dotOn: { color: tokens.colorPaletteGreenForeground1 },
  dotOff: { color: tokens.colorNeutralForeground4 },
  dotFail: { color: tokens.colorPaletteDarkOrangeForeground1 },
  titleBlock: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  endpoint: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  meta: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: 'auto' },
  progress: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderBottomLeftRadius: tokens.borderRadiusMedium,
    borderBottomRightRadius: tokens.borderRadiusMedium,
    overflow: 'hidden',
  },
  lines: {
    margin: '6px 0 0',
    padding: '6px 8px',
    maxHeight: '96px',
    overflow: 'auto',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11px',
    lineHeight: '16px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  errorText: { wordBreak: 'break-word' },
  // Three buttons in a narrow card: they go to the next line, not their labels.
  barActions: { flexWrap: 'wrap', rowGap: '6px', '& button': { whiteSpace: 'nowrap' } },
});

/** Where its structure came from, in a few words. */
function sourceText(c: SavedConnection): string {
  const s = c.local?.source;
  if (s?.kind === 'copy') return `Copied from ${s.label}`;
  if (s?.kind === 'file') return `From ${s.fileName}`;
  return 'Started empty';
}

/** Its last known queues and topics, kept while it is stopped. */
function countsText(c: SavedConnection): string {
  const counts = c.local?.counts;
  if (!counts) return '';
  const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  return ` · ${plural(counts.queues, 'queue')} · ${plural(counts.topics, 'topic')}`;
}

function stateText(status: LocalBrokerStatus): string {
  switch (status.state) {
    case 'running':
      return status.adopted && status.since ? `Running since ${runningSince(status.since)}` : 'Running';
    case 'starting':
      return 'Starting';
    case 'stopping':
      return 'Stopping';
    case 'failed':
      return 'Stopped';
    default:
      return 'Stopped';
  }
}

interface Props {
  connection: SavedConnection;
  environment?: ConnectionEnvironment;
  /** This connection is being made in the tab. */
  busy: boolean;
  /** A connection is being made: every Connect waits for it. */
  locked: boolean;
  /** Why the last attempt to connect it (or set it up) failed. */
  error: string | null;
  onConnect: () => void;
  onConnectInNewTab: () => void;
  onExport: () => void;
  onDelete: () => void;
}

/** A local broker on the start page: its emulator's state, and what can be done with it. */
export function LocalBrokerCard({
  connection: c,
  environment,
  busy,
  locked,
  error,
  onConnect,
  onConnectInNewTab,
  onExport,
  onDelete,
}: Props) {
  const styles = useStyles();
  const local = useLocalBrokers();
  const status = local.status(c.id);
  const running = status.state === 'running';
  const changing = status.state === 'starting' || status.state === 'stopping';
  const port = c.local?.port;
  const problem = status.state === 'failed' ? status.problem : undefined;

  // A Connect from this card failed (its port was taken): trying again connects, as asked;
  // otherwise it was a plain Start.
  const connectAsked = error !== null;
  const switchPort = async (next: number): Promise<void> => {
    if (await local.movePort(c.id, c.label, next, { start: !connectAsked })) {
      if (connectAsked) onConnect();
    }
  };
  const tryAgain = (): void => {
    if (connectAsked) onConnect();
    else void local.act(c.id, c.label, 'start');
  };

  const problemBar =
    problem?.kind === 'portInUse' ? (
      <MessageBar intent="warning" layout="multiline">
        <MessageBarBody className={styles.errorText}>
          <MessageBarTitle>Port {problem.port} is used by another program.</MessageBarTitle>
          Your apps expect this port in their connection string: changing it means updating them.
        </MessageBarBody>
        <MessageBarActions className={styles.barActions}>
          {problem.suggestion && (
            <Button size="small" appearance="primary" onClick={() => void switchPort(problem.suggestion as number)}>
              Use port {problem.suggestion}
            </Button>
          )}
          <Button size="small" onClick={tryAgain}>
            Try again
          </Button>
        </MessageBarActions>
      </MessageBar>
    ) : problem?.kind === 'crashed' ? (
      <MessageBar intent="warning" layout="multiline">
        <MessageBarBody className={styles.errorText}>
          <MessageBarTitle>The emulator stopped at {new Date(problem.at).toLocaleTimeString()}.</MessageBarTitle>
          Apps connected to it lost their connection; messages are kept, but for those of its last second.
          {problem.lines.length > 0 && <pre className={styles.lines}>{problem.lines.slice(-4).join('\n')}</pre>}
        </MessageBarBody>
        <MessageBarActions className={styles.barActions}>
          <Button size="small" appearance="primary" onClick={() => void local.act(c.id, c.label, 'start')}>
            Restart
          </Button>
          <Button size="small" onClick={() => local.openLog(c.id)}>
            Show the log
          </Button>
          <Button size="small" onClick={() => void electronAPI.openLocalFolder(c.id)}>
            Open the data folder
          </Button>
        </MessageBarActions>
      </MessageBar>
    ) : problem?.kind === 'missing' ? (
      <MessageBar intent="warning">
        <MessageBarBody>This build of Ridestack has no emulator for this system.</MessageBarBody>
      </MessageBar>
    ) : problem?.kind === 'other' ? (
      <MessageBar intent="warning">
        <MessageBarBody className={styles.errorText}>{problem.message}</MessageBarBody>
      </MessageBar>
    ) : null;

  const menu = (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content="More actions" relationship="label">
          <Button appearance="subtle" icon={<MoreHorizontal20Regular />} />
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<PlugConnected20Regular />} disabled={locked} onClick={onConnectInNewTab}>
            Connect in a new tab
          </MenuItem>
          <MenuItem icon={<Copy20Regular />} onClick={() => void local.copyConnectionString(c.id, c.label)}>
            Copy the connection string
          </MenuItem>
          <MenuDivider />
          {running ? (
            <>
              <MenuItem icon={<ArrowClockwise20Regular />} onClick={() => void local.act(c.id, c.label, 'restart')}>
                Restart
              </MenuItem>
              <MenuItem icon={<Stop20Regular />} onClick={() => void local.act(c.id, c.label, 'stop')}>
                Stop
              </MenuItem>
            </>
          ) : (
            <MenuItem icon={<Play20Regular />} disabled={changing} onClick={() => void local.act(c.id, c.label, 'start')}>
              Start
            </MenuItem>
          )}
          <MenuDivider />
          <MenuItem icon={<Settings20Regular />} onClick={() => local.openSettings(c.id)}>
            Settings…
          </MenuItem>
          <MenuItem icon={<ArrowUpload20Regular />} onClick={onExport}>
            Export configuration…
          </MenuItem>
          <MenuDivider />
          <MenuItem icon={<Delete16Regular />} onClick={onDelete}>
            Delete…
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );

  return (
    <div role="group" aria-label={c.label} className={styles.card}>
      <div className={styles.head}>
        <BrokerLogo broker="servicebus" size={20} labelled />
        {environment && <EnvironmentBadge environment={environment} />}
        <span className={styles.state}>
          {changing ? (
            <Spinner size="extra-tiny" />
          ) : (
            <Circle12Filled className={running ? styles.dotOn : problem ? styles.dotFail : styles.dotOff} />
          )}
          {stateText(status)}
        </span>
        <span className={styles.grow} />
        <Tooltip content="Copy the connection string" relationship="label">
          <Button appearance="subtle" icon={<Copy20Regular />} onClick={() => void local.copyConnectionString(c.id, c.label)} />
        </Tooltip>
        {menu}
      </div>
      <div className={styles.titleBlock}>
        <h3 className={styles.title} title={c.label}>
          {c.label}
        </h3>
        <span className={styles.endpoint}>localhost:{port}</span>
        <span className={styles.meta}>
          {sourceText(c)}
          {countsText(c)}
        </span>
        {running && status.adopted && <span className={styles.meta}>Kept running while Ridestack was closed</span>}
      </div>
      {problemBar}
      {!problemBar && error && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody className={styles.errorText}>
            <MessageBarTitle>Couldn&apos;t connect.</MessageBarTitle>
            {error}
          </MessageBarBody>
        </MessageBar>
      )}
      <div className={styles.actions}>
        <Button
          appearance={running ? 'primary' : 'secondary'}
          icon={busy ? <Spinner size="extra-tiny" /> : running ? <PlugConnected20Regular /> : <Play20Regular />}
          disabled={locked || changing || problem?.kind === 'missing'}
          onClick={onConnect}
        >
          {busy ? 'Connecting…' : running ? 'Connect' : 'Start and connect'}
        </Button>
        {running && (
          <Button appearance="subtle" icon={<Stop20Regular />} onClick={() => void local.act(c.id, c.label, 'stop')}>
            Stop
          </Button>
        )}
      </div>
      {(busy || changing) && <ProgressBar className={styles.progress} thickness="medium" aria-label={`${stateText(status)} ${c.label}`} />}
    </div>
  );
}
