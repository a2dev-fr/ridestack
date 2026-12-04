import { useEffect, useState } from 'react';
import {
  Button,
  Menu,
  MenuDivider,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  History20Regular,
  LockClosed20Regular,
  LockOpen16Regular,
  Pause16Regular,
  Pause20Regular,
  Play20Regular,
  Power20Regular,
  Sparkle16Regular,
  Sparkle20Regular,
  Timer20Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import { FEATURE_STANDBY } from '../../../shared/features';
import { standbyStateText } from '../../../shared/standby';
import type { ConnectionEnvironment, SavedConnection } from '../../../shared/types';
import { clockTime, describeClients, timeLeft, useMcpState } from '../../hooks/useMcp';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from '../EnvironmentBadge';

const useStyles = makeStyles({
  // A pill left of Settings, its dot green once an assistant is connected.
  btn: {
    minWidth: 0,
    height: '28px',
    padding: '0 10px 0 8px',
    gap: '6px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
    color: tokens.colorNeutralForeground2,
    WebkitAppRegion: 'no-drag',
  },
  // A locked connection is open to assistants: its environment's colour.
  open: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  paused: { color: tokens.colorNeutralForeground3, ...shorthands.borderStyle('dashed') },
  dot: {
    width: '6px',
    height: '6px',
    flexShrink: 0,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralForeground4,
  },
  dotOn: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  dotError: { backgroundColor: tokens.colorPaletteRedForeground1 },
  dotBusy: {
    animationName: { '0%': { opacity: 1 }, '50%': { opacity: 0.3 }, '100%': { opacity: 1 } },
    animationDuration: '1.4s',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  count: {
    minWidth: '16px',
    height: '16px',
    padding: '0 4px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorPaletteRedBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '16px',
    textAlign: 'center',
  },
  head: { display: 'flex', flexDirection: 'column', padding: '6px 8px 8px' },
  headTitle: { fontWeight: tokens.fontWeightSemibold },
  headSub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  danger: { color: tokens.colorPaletteRedForeground1, '& .fui-MenuItem__icon': { color: tokens.colorPaletteRedForeground1 } },
});

/**
 * The title bar's AI button while AI access is on: the clients, what waits
 * for the user, the connections unlocked for a while, pause, and Stop all
 * AI access.
 */
export function AiMenuButton({
  connections,
  environments,
  onOpenAi,
}: {
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
  onOpenAi: () => void;
}) {
  const styles = useStyles();
  const { status, lock, pause, stopAll, showUnlock } = useMcpState();
  // Times left tick on.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!status?.enabled) return null;

  const labelOf = (id: string): string => connections.find((c) => c.id === id)?.label ?? 'A connection';
  const envOf = (id: string): ConnectionEnvironment | undefined =>
    environments.find((e) => e.id === connections.find((c) => c.id === id)?.environment);
  const paused = status.pausedUntil !== undefined && status.pausedUntil > now;
  const busy = status.clients.some((c) => c.busy > 0);
  const standby = FEATURE_STANDBY ? status.standby : undefined;
  const waiting = status.requests.length + (status.change?.state === 'waiting' ? 1 : 0) + (standby?.permissions.length ?? 0);
  const standbyCurrent = standby?.queue.find((r) => r.status === 'working');
  const standbyQueued = standby?.queue.filter((r) => r.status === 'queued').length ?? 0;
  // The unlock that ends first shows on the button.
  const unlocks = [...status.unlocks].sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity));
  const shownUnlock = unlocks[0];
  const shownEnv = shownUnlock ? envOf(shownUnlock.connectionId) : undefined;
  const look = shownEnv ? ENVIRONMENT_COLOR_LOOK[shownEnv.color] : undefined;

  const label = paused
    ? `AI assistants: paused until ${clockTime(status.pausedUntil ?? now)}`
    : shownUnlock
      ? `AI assistants: ${labelOf(shownUnlock.connectionId)} unlocked, ${timeLeft(shownUnlock.until)}`
      : status.error
        ? 'AI assistants: on, but they can’t reach Ridestack'
        : `AI assistants: on · ${describeClients(status)}${waiting ? ` · ${waiting} waiting for you` : ''}`;

  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={label} relationship="label">
          <Button
            className={mergeClasses(styles.btn, shownUnlock && !paused && styles.open, paused && styles.paused)}
            style={shownUnlock && !paused && look ? { borderColor: look.border, backgroundColor: `color-mix(in srgb, ${look.border} 16%, transparent)` } : undefined}
            appearance="subtle"
            icon={paused ? <Pause16Regular /> : shownUnlock ? <LockOpen16Regular /> : <Sparkle16Regular />}
          >
            {paused ? 'AI paused' : shownUnlock ? `${shownEnv?.name ?? 'Unlocked'} · ${timeLeft(shownUnlock.until)}` : 'AI'}
            {waiting > 0 ? (
              <span className={styles.count} aria-hidden="true">
                {waiting}
              </span>
            ) : (
              !paused &&
              !shownUnlock && (
                <span
                  aria-hidden="true"
                  className={mergeClasses(
                    styles.dot,
                    status.error ? styles.dotError : status.clients.length > 0 && styles.dotOn,
                    busy && styles.dotBusy,
                  )}
                />
              )
            )}
          </Button>
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <div className={styles.head}>
          <span className={styles.headTitle}>AI assistants</span>
          <span className={styles.headSub}>
            {paused ? `Paused until ${clockTime(status.pausedUntil ?? now)}: requests are refused` : `MCP server · ${describeClients(status)}`}
          </span>
        </div>
        <MenuList>
          {status.clients.length > 0 && (
            <>
              <MenuGroupHeader>Clients</MenuGroupHeader>
              {status.clients.map((c) => (
                <MenuItem
                  key={c.id}
                  icon={<Sparkle20Regular />}
                  secondaryContent={
                    c.busy > 0 ? 'working' : c.lastRequestAt ? `idle since ${clockTime(c.lastRequestAt)}` : `since ${clockTime(c.connectedAt)}`
                  }
                  onClick={onOpenAi}
                >
                  {c.name}
                </MenuItem>
              ))}
              <MenuDivider />
            </>
          )}
          {standby && (standby.state !== 'off' || standby.queue.length > 0) && (
            <>
              <MenuGroupHeader>Assistant on standby</MenuGroupHeader>
              <MenuItem
                icon={<Timer20Regular />}
                secondaryContent={standbyQueued > 0 ? `${standbyQueued} queued` : standbyCurrent?.progress.at(-1)?.slice(0, 40)}
                onClick={onOpenAi}
              >
                {standbyStateText(standby.state, standby.client, standbyCurrent)}
              </MenuItem>
              {standby.permissions.map((p) => (
                <MenuItem key={p.id} icon={<Warning20Regular />} secondaryContent="Review…" onClick={onOpenAi}>
                  {p.client} asks to use {p.toolName}
                </MenuItem>
              ))}
              <MenuDivider />
            </>
          )}
          {status.requests.length > 0 && (
            <>
              <MenuGroupHeader>Waiting for you</MenuGroupHeader>
              {status.requests.map((r) => (
                <MenuItem
                  key={r.id}
                  icon={<Warning20Regular />}
                  secondaryContent="Review…"
                  onClick={() => showUnlock({ connectionId: r.connectionId, request: r })}
                >
                  {r.client} asks to read {r.label}
                </MenuItem>
              ))}
              <MenuDivider />
            </>
          )}
          {unlocks.length > 0 && (
            <>
              <MenuGroupHeader>Unlocked for AI, read-only</MenuGroupHeader>
              {unlocks.map((u) => {
                const env = envOf(u.connectionId);
                return (
                  <MenuItem
                    key={u.connectionId}
                    icon={<LockClosed20Regular />}
                    secondaryContent={timeLeft(u.until)}
                    onClick={() => void lock(u.connectionId)}
                  >
                    Lock {labelOf(u.connectionId)} now {env && <EnvironmentBadge environment={env} />}
                  </MenuItem>
                );
              })}
              <MenuDivider />
            </>
          )}
          {paused ? (
            <MenuItem icon={<Play20Regular />} onClick={() => void pause(null)}>
              Resume
            </MenuItem>
          ) : (
            <MenuItem icon={<Pause20Regular />} onClick={() => void pause(60)}>
              Pause for 1 hour
            </MenuItem>
          )}
          <MenuItem icon={<History20Regular />} onClick={onOpenAi}>
            Activity and access…
          </MenuItem>
          <MenuDivider />
          <MenuItem className={styles.danger} icon={<Power20Regular />} onClick={() => void stopAll()}>
            Stop all AI access
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
