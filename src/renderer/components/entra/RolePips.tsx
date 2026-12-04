import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Checkmark12Regular, LockClosed12Regular } from '@fluentui/react-icons';
import type { RoleAccess } from '../../../shared/types';
import { BLOB_ROLES, ROLE_FOR, STORAGE_ROLES } from '../../../shared/azure';
import { FEATURE_STORAGE_EXPLORER } from '../../../shared/features';
import type { PickerKind } from '../../../shared/azurePicker';
import type { AccessRead } from './discovery';

const useStyles = makeStyles({
  row: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' },
  pip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    height: '22px',
    padding: '0 7px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase100,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  yes: {
    backgroundColor: tokens.colorPaletteGreenBackground1,
    color: tokens.colorPaletteGreenForeground1,
    ...shorthands.border('1px', 'solid', tokens.colorPaletteGreenBorder1),
  },
  no: {
    color: tokens.colorNeutralForeground3,
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
  },
  wait: {
    color: tokens.colorNeutralForeground4,
    backgroundColor: tokens.colorNeutralBackground3,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke3),
    backgroundImage: `linear-gradient(90deg, transparent 0, ${tokens.colorNeutralBackground1Hover} 50%, transparent 100%)`,
    backgroundSize: '200% 100%',
    animationName: { from: { backgroundPosition: '100% 0' }, to: { backgroundPosition: '-100% 0' } },
    animationDuration: '1.2s',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'linear',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none', backgroundImage: 'none' },
  },
  compact: { padding: '0 5px', height: '20px' },
});

const KEYS = ['read', 'send', 'manage'] as const;
type Key = (typeof KEYS)[number];

const WORDS: Record<PickerKind, Record<Key, { label: string; can: string }>> = {
  servicebus: {
    read: { label: 'Read', can: 'Read, purge and move messages to dead-letter' },
    send: { label: 'Send', can: 'Send, resend and resubmit messages' },
    manage: { label: 'Manage', can: 'Create, edit and delete queues, topics and subscriptions' },
  },
  // A storage account opens as one connection with Storage Explorer, blobs first (decision 2A).
  queuestorage: FEATURE_STORAGE_EXPLORER
    ? {
        read: { label: 'Read', can: 'Read blobs, search them and download them' },
        send: { label: 'Write', can: 'Upload, edit and save blobs' },
        manage: { label: 'Manage', can: 'Delete blobs, create and delete containers' },
      }
    : {
        read: { label: 'Read', can: 'Read the rest, delete, move and resubmit messages' },
        send: { label: 'Send', can: 'Send and resend messages' },
        manage: { label: 'Manage', can: 'Create and delete queues' },
      },
  // A SQL server's rights are the database's own: no pips (the card shows none).
  sqlserver: {
    read: { label: 'Read', can: 'Read tables' },
    send: { label: 'Write', can: 'Change rows' },
    manage: { label: 'Manage', can: 'Change the schema' },
  },
  postgres: {
    read: { label: 'Read', can: 'Read tables' },
    send: { label: 'Write', can: 'Change rows' },
    manage: { label: 'Manage', can: 'Change the schema' },
  },
};

function allowed(access: RoleAccess, key: Key): boolean {
  return key === 'read' ? access.receive : key === 'send' ? access.send : access.manage;
}

function roleFor(kind: PickerKind, access: RoleAccess, key: Key): string {
  const roles = access.roles ?? (kind === 'queuestorage' ? (FEATURE_STORAGE_EXPLORER ? BLOB_ROLES : STORAGE_ROLES) : ROLE_FOR);
  return key === 'read' ? roles.receive : key === 'send' ? roles.send : roles.manage;
}

/** What the roles allow, as a sentence for screen readers and the boarding pass. */
export function rolesSentence(kind: PickerKind, access: RoleAccess): string {
  if (access.viaKey) return 'Your roles let Ridestack read the account’s key: it opens the account with it, and everything is allowed here.';
  const missing = KEYS.filter((k) => !allowed(access, k));
  if (missing.length === 0) return 'Your roles allow everything here.';
  if (missing.length === 3) return 'Your roles allow none of it: Ridestack lists what it can and greys every action, with the role to ask for.';
  return `Ridestack greys what your roles don’t allow: ${missing.map((k) => WORDS[kind][k].label.toLowerCase()).join(' and ')} (${missing.map((k) => roleFor(kind, access, k)).join(', ')}).`;
}

/**
 * The three keys of a card: Read, Send, Manage. Green when the account's roles allow it, dashed
 * with a lock when not (the role to ask for in the tooltip), shimmering while being read.
 */
export function RolePips({ kind, read, compact }: { kind: PickerKind; read: AccessRead | undefined; compact?: boolean }) {
  const styles = useStyles();
  const pip = mergeClasses(styles.pip, compact && styles.compact);
  if (!read || read.state === 'reading') {
    return (
      <span className={styles.row} role="img" aria-label="Reading your roles…">
        {KEYS.map((k) => (
          <span key={k} className={mergeClasses(pip, styles.wait)} aria-hidden>
            {WORDS[kind][k].label}
          </span>
        ))}
      </span>
    );
  }
  if (read.state === 'failed') {
    return (
      <span className={styles.row} role="img" aria-label="Your roles couldn’t be read: Ridestack will try what works.">
        {KEYS.map((k) => (
          <span key={k} className={mergeClasses(pip, styles.no)} title="Your roles couldn’t be read here: Ridestack will try what works." aria-hidden>
            {WORDS[kind][k].label}?
          </span>
        ))}
      </span>
    );
  }
  const { access } = read;
  const said = KEYS.map((k) =>
    allowed(access, k) ? `${WORDS[kind][k].label}: yes` : `${WORDS[kind][k].label}: needs ${roleFor(kind, access, k)}`,
  ).join(', ');
  return (
    <span className={styles.row} role="img" aria-label={`Your roles. ${said}.`}>
      {KEYS.map((k) => {
        const ok = allowed(access, k);
        return (
          <span
            key={k}
            className={mergeClasses(pip, ok ? styles.yes : styles.no)}
            title={
              ok
                ? `${WORDS[kind][k].can}: allowed${access.viaKey ? ', with the account’s key' : ''}`
                : `${WORDS[kind][k].can}: needs ${roleFor(kind, access, k)}`
            }
            aria-hidden
          >
            {ok ? <Checkmark12Regular /> : <LockClosed12Regular />}
            {WORDS[kind][k].label}
          </span>
        );
      })}
    </span>
  );
}
