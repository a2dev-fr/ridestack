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
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  Copy16Regular,
  Delete16Regular,
  Edit16Regular,
  History16Regular,
  MoreHorizontal20Regular,
  PersonKey16Regular,
  PersonKey20Regular,
  PlugConnected20Regular,
  Star20Filled,
  Star20Regular,
  Warning16Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, LastEntity, SavedConnection } from '../../shared/types';
import { EnvironmentBadge } from './EnvironmentBadge';
import { EntityIcon } from './EntityIcon';

import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { comingLater } from '../../shared/connections';
import { SoonChip } from './SoonChip';
import { AiAccessChip } from './ai/AiAccessChip';
import { AiAccessMenu } from './ai/AiAccessMenu';
import { FEATURE_AI } from '../../shared/features';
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
    ':hover': {
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
      boxShadow: tokens.shadow4,
    },
  },
  cardTop: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    boxShadow: `0 0 0 1px ${tokens.colorCompoundBrandStroke}`,
    ':hover': {
      ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
      boxShadow: `0 0 0 1px ${tokens.colorCompoundBrandStroke}`,
    },
  },
  cardHead: { display: 'flex', alignItems: 'center', gap: '4px', minHeight: '32px' },
  grow: { flexGrow: 1 },
  titleBlock: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  cardTitle: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  endpoint: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  // The Entra ID account a connection signs in with, after its namespace.
  account: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    marginLeft: '8px',
    fontFamily: tokens.fontFamilyBase,
    verticalAlign: 'bottom',
    '& svg': { flexShrink: 0, color: tokens.colorBrandForeground1 },
  },
  warning: {
    display: 'flex',
    gap: '6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorPaletteDarkOrangeForeground1,
    '& svg': { flexShrink: 0, marginTop: '0' },
  },
  meta: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    marginTop: 'auto',
  },
  pinned: { color: tokens.colorBrandForeground1 },
  entityName: {
    display: 'inline-block',
    maxWidth: '160px',
    verticalAlign: 'bottom',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: tokens.fontFamilyMonospace,
    fontWeight: tokens.fontWeightRegular,
  },
  enterHint: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  kbd: {
    display: 'inline-flex',
    alignItems: 'center',
    minWidth: '20px',
    height: '20px',
    padding: '0 5px',
    boxSizing: 'border-box',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderBottomWidth: '2px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground3,
    fontFamily: tokens.fontFamilyBase,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
  },
  errorText: { wordBreak: 'break-word' },
  progress: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderBottomLeftRadius: tokens.borderRadiusMedium,
    borderBottomRightRadius: tokens.borderRadiusMedium,
    overflow: 'hidden',
  },
  row: {
    position: 'relative',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 16px',
    minHeight: '56px',
    padding: '8px 8px 8px 16px',
    boxSizing: 'border-box',
    transitionProperty: 'background-color',
    transitionDuration: tokens.durationFaster,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':not(:first-child)': {
      borderTopWidth: '1px',
      borderTopStyle: 'solid',
      borderTopColor: tokens.colorNeutralStroke3,
    },
  },
  rowTop: {
    backgroundColor: tokens.colorBrandBackground2,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover },
  },
  rowMain: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '260px',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  rowTitle: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  rowLabel: {
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  rowUsed: {
    minWidth: '128px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  rowActions: { display: 'flex', alignItems: 'center', gap: '4px', marginLeft: 'auto' },
  rowError: { flexBasis: '100%', minWidth: 0, paddingRight: '8px' },
});

/** "Used 12 min ago", from the last successful connection. */
export function formatLastUsed(ts: number | undefined, now = Date.now()): string | null {
  if (!ts) return null;
  const min = Math.max(0, Math.floor((now - ts) / 60_000));
  if (min < 1) return 'Used just now';
  if (min < 60) return `Used ${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `Used ${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 2) return 'Used yesterday';
  if (days < 7) return `Used ${days} days ago`;
  if (days < 14) return 'Used last week';
  if (days < 30) return `Used ${Math.floor(days / 7)} weeks ago`;
  if (days < 60) return 'Used last month';
  if (days < 365) return `Used ${Math.floor(days / 30)} months ago`;
  return 'Used over a year ago';
}

function describeEntity(e: LastEntity): string {
  return e.parent ? `the ${e.kind} ${e.name} of ${e.parent.name}` : `the ${e.kind} ${e.name}`;
}

interface Props {
  connection: SavedConnection;
  /** Its environment, when it has one. */
  environment?: ConnectionEnvironment;
  /** Pinned connections are cards; the others are rows of a list. */
  variant: 'card' | 'row';
  /** First match of the search: Enter connects it. */
  top: boolean;
  /** This connection is being made. */
  busy: boolean;
  /** A connection is being made: every Connect waits for it. */
  locked: boolean;
  /** Why the last attempt with this connection failed. */
  error: string | null;
  onConnect: () => void;
  /** Connects, then opens the last entity. */
  onReopen: () => void;
  onTogglePin: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Its Entra ID account has to sign in again: Connect becomes Sign in. */
  onSignIn?: () => void;
  /** A sign-in waits in the browser: the button says so, and shows its page again. */
  signingIn?: boolean;
}

/** A saved connection on the new start page. */
export function ConnectionTile({
  connection: c,
  environment,
  variant,
  top,
  busy,
  locked,
  error,
  onConnect,
  onReopen,
  onTogglePin,
  onEdit,
  onDelete,
  onSignIn,
  signingIn,
}: Props) {
  const styles = useStyles();
  const card = variant === 'card';
  // Saved by a build with a feature this one doesn't have yet (a local broker, RabbitMQ…): Soon.
  const later = comingLater(c);
  const lastUsed = c.unreadable ? null : formatLastUsed(c.lastUsedAt);
  const lastEntity = c.unreadable || later ? undefined : c.lastEntity;
  const badge = later ? <SoonChip /> : <BetaBadge broker={c.broker} size="small" />;

  const endpoint = c.unreadable ? (
    <span className={styles.warning}>
      <Warning16Regular />
      {card
        ? 'Saved on another Windows account or computer.'
        : 'Saved on another Windows account or computer: enter the connection string again.'}
    </span>
  ) : (
    <span className={styles.endpoint} title={c.account ? `${c.endpoint ?? ''} · signed in as ${c.account.username}` : c.endpoint}>
      {c.endpoint ?? '—'}
      {c.account && (
        <span className={styles.account}>
          <PersonKey16Regular />
          {c.account.username}
        </span>
      )}
    </span>
  );

  const connectButton = later ? (
    <Tooltip content={later} relationship="description">
      <Button appearance="secondary" icon={<PlugConnected20Regular />} disabledFocusable>
        Connect
      </Button>
    </Tooltip>
  ) : c.unreadable ? (
    <Button onClick={onEdit}>Enter it again…</Button>
  ) : onSignIn ? (
    <Tooltip content={`Microsoft asks ${c.account?.username ?? 'this account'} to sign in again`} relationship="description">
      <Button
        appearance={card || top ? 'primary' : 'secondary'}
        icon={signingIn ? <Spinner size="extra-tiny" /> : <PersonKey20Regular />}
        disabled={locked}
        onClick={onSignIn}
      >
        {signingIn ? 'Finish in your browser…' : 'Sign in'}
      </Button>
    </Tooltip>
  ) : (
    <Button
      appearance={card || top ? 'primary' : 'secondary'}
      icon={busy ? <Spinner size="extra-tiny" /> : <PlugConnected20Regular />}
      disabled={locked}
      onClick={onConnect}
    >
      {busy ? 'Connecting…' : 'Connect'}
    </Button>
  );

  const enterHint = top && !c.unreadable && !later && (
    <span className={styles.enterHint}>
      <kbd className={styles.kbd}>Enter</kbd>
      to connect
    </span>
  );

  const pinButton = (
    <Tooltip content={c.pinned ? `Unpin ${c.label}` : `Pin ${c.label} to the top`} relationship="label">
      <Button
        appearance="subtle"
        icon={c.pinned ? <Star20Filled className={styles.pinned} /> : <Star20Regular />}
        onClick={onTogglePin}
      />
    </Tooltip>
  );

  const menu = (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content="More actions" relationship="label">
          <Button appearance="subtle" icon={<MoreHorizontal20Regular />} />
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {!card && lastEntity && (
            <MenuItem
              icon={<EntityIcon kind={lastEntity.kind} />}
              disabled={locked}
              onClick={onReopen}
            >
              Reopen {lastEntity.name}
            </MenuItem>
          )}
          <MenuItem icon={<Edit16Regular />} disabled={!!later} onClick={onEdit}>
            Edit…
          </MenuItem>
          <MenuItem
            icon={<Copy16Regular />}
            disabled={!c.endpoint}
            onClick={() => {
              if (c.endpoint) void navigator.clipboard.writeText(c.endpoint);
            }}
          >
            Copy endpoint
          </MenuItem>
          {FEATURE_AI && <AiAccessMenu connection={c} environments={environment ? [environment] : []} />}
          <MenuDivider />
          <MenuItem icon={<Delete16Regular />} onClick={onDelete}>
            Delete…
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );

  const errorBar = error && (
    <MessageBar intent="error" layout="multiline">
      <MessageBarBody className={styles.errorText}>
        <MessageBarTitle>Couldn&apos;t connect.</MessageBarTitle>
        {error}
      </MessageBarBody>
      <MessageBarActions>
        <Button size="small" disabled={locked} onClick={onConnect}>
          Retry
        </Button>
        <Button size="small" onClick={onEdit}>
          Edit…
        </Button>
      </MessageBarActions>
    </MessageBar>
  );

  const progress = busy && (
    <ProgressBar className={styles.progress} thickness="medium" aria-label={`Connecting to ${c.label}`} />
  );

  if (card) {
    return (
      <div role="group" aria-label={c.label} className={mergeClasses(styles.card, top && styles.cardTop)}>
        <div className={styles.cardHead}>
          <BrokerLogo broker={c.broker} size={20} labelled />
          {environment && <EnvironmentBadge environment={environment} />}
          {FEATURE_AI && <AiAccessChip connectionId={c.id} label={c.label} />}
          {badge}
          <span className={styles.grow} />
          {pinButton}
          {menu}
        </div>
        <div className={styles.titleBlock}>
          <h3 className={styles.cardTitle} title={c.label}>
            {c.label}
          </h3>
          {endpoint}
        </div>
        {lastUsed && (
          <span className={styles.meta} title={new Date(c.lastUsedAt ?? 0).toLocaleString()}>
            <History16Regular />
            {lastUsed}
          </span>
        )}
        {errorBar}
        <div className={styles.actions}>
          {connectButton}
          {lastEntity && (
            <Tooltip content={`Connect and open ${describeEntity(lastEntity)}`} relationship="description">
              <Button
                appearance="subtle"
                icon={<EntityIcon kind={lastEntity.kind} />}
                disabled={locked}
                onClick={onReopen}
              >
                Reopen&nbsp;<span className={styles.entityName}>{lastEntity.name}</span>
              </Button>
            </Tooltip>
          )}
          {enterHint}
        </div>
        {progress}
      </div>
    );
  }

  return (
    <div role="listitem" className={mergeClasses(styles.row, top && styles.rowTop)}>
      <div className={styles.rowMain}>
        <div className={styles.rowTitle}>
          <BrokerLogo broker={c.broker} labelled />
          <span className={styles.rowLabel} title={c.label}>
            {c.label}
          </span>
          {environment && <EnvironmentBadge environment={environment} />}
          {FEATURE_AI && <AiAccessChip connectionId={c.id} label={c.label} />}
          {badge}
        </div>
        {endpoint}
      </div>
      {lastUsed && (
        <span className={styles.rowUsed} title={new Date(c.lastUsedAt ?? 0).toLocaleString()}>
          {lastUsed}
        </span>
      )}
      <div className={styles.rowActions}>
        {enterHint}
        {connectButton}
        {pinButton}
        {menu}
      </div>
      {errorBar && <div className={styles.rowError}>{errorBar}</div>}
      {progress}
    </div>
  );
}
