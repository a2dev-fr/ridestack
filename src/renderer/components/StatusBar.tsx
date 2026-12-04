import {
  Button,
  ProgressBar,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Circle12Filled, DocumentText16Regular, LockClosed12Regular, TextBulletListSquare16Regular } from '@fluentui/react-icons';
import type { PurgeState } from '../hooks/useBroker';
import { countOf } from '../format';
import { PROD_ENVIRONMENT_ID, type AllowLevel, type BrokerInfo, type ConnectionEnvironment } from '../../shared/types';
import { onConnectionsOf } from '../../shared/environmentRules';
import { BROKER_NAMES } from '../../shared/connections';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from './EnvironmentBadge';

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    height: '30px',
    boxSizing: 'border-box',
    padding: '0 6px 0 12px',
    // Part of the window's frame (7A), as the command bar and the tabs.
    backgroundColor: tokens.colorNeutralBackground3,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    flexShrink: 0,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  item: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  dotOn: { color: tokens.colorPaletteGreenForeground1, fontSize: '8px', flexShrink: 0 },
  dotOff: { color: tokens.colorNeutralForeground4, fontSize: '8px', flexShrink: 0 },
  spacer: { flex: 1, minWidth: 0 },
  operation: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
    color: tokens.colorNeutralForeground2,
  },
  opLabel: { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  progress: { width: '120px', flexShrink: 0 },
  num: { fontVariantNumeric: 'tabular-nums', flexShrink: 0 },
  // The tab's rule when it locks something: "Read only", "Entities locked".
  lock: {
    minWidth: 0,
    height: '22px',
    padding: '0 8px',
    gap: '4px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    flexShrink: 0,
  },
  btn: {
    minWidth: 0,
    height: '24px',
    padding: '0 8px',
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
    flexShrink: 0,
  },
  badgeError: {
    backgroundColor: tokens.colorPaletteRedBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
  },
  badge: {
    marginLeft: '6px',
    minWidth: '18px',
    height: '16px',
    padding: '0 5px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: '10px',
    lineHeight: '16px',
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'center',
  },
});

/** "1,234 of 5,000 deleted", "scanning, …". */
function progressText(p: PurgeState): string {
  const purge = !p.verb || p.verb === 'Purging';
  if (p.phase === 'scan') {
    return `scanning, ${(p.scanned ?? 0).toLocaleString()} checked, ${(p.matched ?? 0).toLocaleString()} ${purge ? 'in range' : 'found'}`;
  }
  const done = purge ? 'deleted' : 'done';
  if (p.matched !== undefined) {
    return `${p.deleted.toLocaleString()} of ${p.matched.toLocaleString()} ${done}`;
  }
  return `${p.deleted.toLocaleString()} ${done}`;
}

interface Props {
  connected: boolean;
  connecting: boolean;
  /** The tab's name (its saved connection's name, else the namespace or host). */
  name: string;
  /** The connected broker, for its name, version and Beta badge. */
  info: BrokerInfo | null;
  environment?: ConnectionEnvironment;
  /** What the tab's environment (or "No environment") lets Ridestack change. */
  allow?: AllowLevel;
  /** Opens Settings › Environments on the tab's environment. */
  onOpenRules?: () => void;
  /**
   * Whether the connected broker has answered yet (its first listing): until then the tab is
   * still connecting, whatever opening the connection said.
   */
  reach?: 'pending' | 'ok' | 'failed';
  /** Top-level entities listed, per sidebar section ("12 queues · 3 exchanges"). */
  totals: { kind: string; count: number }[];
  purgeState: PurgeState;
  onCancelPurge: () => void;
  logOpen: boolean;
  unread: number;
  /** Errors among the unread entries: the badge turns red and counts them. */
  unreadErrors: number;
  onToggleLog: () => void;
  /** Local brokers running now (shown on the start page). */
  localRunning?: number;
  /** The tab is on a local broker whose emulator doesn't run: nothing answers it. */
  localStopped?: boolean;
  /** A local broker's tab: its emulator's log. */
  onEmulatorLog?: () => void;
  /** A new local broker being set up in the tab ("Copying Acme — Rec, 112 of 237"). */
  setup?: LocalSetupStatus;
  /** Any other running operation in the tab (e.g. a SQL query, count, migration…). */
  operation?: StatusOperation | null;
}

export interface StatusOperation {
  verb: string;
  label: string;
  detail?: string;
  progress?: number;
  cancelling?: boolean;
  cancel?: () => void;
}

export interface LocalSetupStatus {
  verb: string;
  label: string;
  done?: number;
  total?: number;
}

/** Bottom status bar of the tab shown: connection, totals, running operation, activity log. */
export function StatusBar({
  connected,
  connecting,
  name,
  info,
  environment,
  allow = 'all',
  onOpenRules,
  reach = 'ok',
  totals,
  purgeState,
  onCancelPurge,
  logOpen,
  unread,
  unreadErrors,
  onToggleLog,
  localRunning = 0,
  localStopped = false,
  onEmulatorLog,
  setup,
  operation,
}: Props) {
  const styles = useStyles();
  // The tab's environment tints the bar with its colour (production a bit more):
  // the window's one reminder besides the tab's label.
  const tinted = (connected || !!setup) && !!environment;
  const envLook = tinted && environment ? ENVIRONMENT_COLOR_LOOK[environment.color] : undefined;
  const setupProgress = setup?.total ? Math.min(1, (setup.done ?? 0) / setup.total) : undefined;
  const tint = environment?.id === PROD_ENVIRONMENT_ID ? 14 : 8;
  const progress =
    purgeState.matched !== undefined && purgeState.matched > 0 && purgeState.phase !== 'scan'
      ? Math.min(1, purgeState.deleted / purgeState.matched)
      : undefined;

  return (
    <div
      className={styles.bar}
      style={
        envLook
          ? {
              backgroundColor: `color-mix(in srgb, ${envLook.border} ${tint}%, ${tokens.colorNeutralBackground3})`,
              borderTopColor: envLook.border,
              color: tokens.colorNeutralForeground2,
            }
          : undefined
      }
    >
      {tinted && environment && <EnvironmentBadge environment={environment} />}
      <span className={styles.item} title={connected ? name : undefined}>
        <Circle12Filled className={connected && !localStopped && reach === 'ok' ? styles.dotOn : styles.dotOff} />
        {connected
          ? `${localStopped ? 'Emulator stopped' : reach === 'pending' ? 'Connecting…' : reach === 'failed' ? 'No answer' : 'Connected'} · ${name}`
          : setup
            ? `Setting up · ${name}`
            : connecting
              ? 'Connecting…'
              : 'Not connected'}
      </span>
      {connected && allow !== 'all' && (
        <Button
          className={styles.lock}
          appearance="transparent"
          size="small"
          icon={<LockClosed12Regular />}
          title={`${allow === 'read' ? 'Ridestack is read only' : 'Entities can’t be created, edited or deleted'} ${onConnectionsOf(environment?.name)}. Change it in Settings › Environments.`}
          onClick={onOpenRules}
        >
          {allow === 'read' ? 'Read only' : 'Entities locked'}
        </Button>
      )}
      {connected && info && (
        <span className={styles.item}>
          <BrokerLogo broker={info.broker} size={16} />
          {BROKER_NAMES[info.broker]}
          {info.about?.version && ` ${info.about.version}`}
          <BetaBadge broker={info.broker} size="small" />
        </span>
      )}
      {!connected && !connecting && localRunning > 0 && (
        <span className={styles.item}>
          <Circle12Filled className={styles.dotOn} />
          {localRunning === 1 ? '1 local broker running' : `${localRunning} local brokers running`}
        </span>
      )}
      {connected && totals.length > 0 && (
        <span className={styles.item}>{totals.map((t) => countOf(t.count, t.kind)).join(' · ')}</span>
      )}
      <div className={styles.spacer} />
      {setup && (
        <span className={styles.operation}>
          <span className={styles.opLabel} title={setup.label}>
            {setup.verb} <strong>{setup.label}</strong>
          </span>
          <ProgressBar className={styles.progress} value={setupProgress} thickness="medium" />
          {setup.total !== undefined && setup.total > 0 && (
            <span className={styles.num}>
              {(setup.done ?? 0).toLocaleString()} of {setup.total.toLocaleString()}
            </span>
          )}
        </span>
      )}
      {purgeState.active && (
        <span className={styles.operation}>
          <span className={styles.opLabel} title={purgeState.label}>
            {purgeState.verb ?? 'Purging'} <strong>{purgeState.label}</strong>
          </span>
          <ProgressBar className={styles.progress} value={progress} thickness="medium" />
          <span className={styles.num}>{progressText(purgeState)}</span>
          <Button className={styles.btn} appearance="subtle" size="small" onClick={onCancelPurge}>
            Cancel
          </Button>
        </span>
      )}
      {!purgeState.active && operation && (
        <span className={styles.operation}>
          <span className={styles.opLabel} title={operation.label ? `${operation.verb} ${operation.label}` : operation.verb}>
            {operation.verb}
            {operation.label ? (
              <>
                {' '}
                <strong>{operation.label}</strong>
              </>
            ) : null}
          </span>
          <ProgressBar className={styles.progress} value={operation.progress} thickness="medium" />
          {operation.detail && <span className={styles.num}>{operation.detail}</span>}
          {operation.cancel && (
            <Button className={styles.btn} appearance="subtle" size="small" disabled={operation.cancelling} onClick={operation.cancel}>
              {operation.cancelling ? 'Stopping…' : 'Stop'}
            </Button>
          )}
        </span>
      )}
      {onEmulatorLog && (
        <Button className={styles.btn} appearance="subtle" size="small" icon={<DocumentText16Regular />} onClick={onEmulatorLog}>
          Emulator log
        </Button>
      )}
      <Button
        className={mergeClasses(styles.btn)}
        appearance="subtle"
        size="small"
        icon={<TextBulletListSquare16Regular />}
        aria-expanded={logOpen}
        onClick={onToggleLog}
      >
        Activity log
        {!logOpen && unreadErrors > 0 ? (
          <span className={mergeClasses(styles.badge, styles.badgeError)} aria-label={`${unreadErrors} new error(s)`}>
            {unreadErrors > 99 ? '99+' : unreadErrors}
          </span>
        ) : (
          !logOpen && unread > 0 && <span className={styles.badge}>{unread > 99 ? '99+' : unread}</span>
        )}
      </Button>
    </div>
  );
}
