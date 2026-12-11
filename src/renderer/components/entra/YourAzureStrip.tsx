import { useMemo } from 'react';
import { Button, Link, makeStyles, shorthands, tokens } from '@fluentui/react-components';
import type { EntraAccount, SavedConnection } from '../../../shared/types';
import { discoveryCounts, pickerGroups, pickerItems, unsavedItems, type PickerItem } from '../../../shared/azurePicker';
import type { EntraControls } from '../../hooks/useEntra';
import { AzureCard } from './AzureCard';
import { readDirectories, useAccess, useDiscovery, useOnSeen, wantAccess } from './discovery';

/** Cards shown before "+ N more". */
const SHOWN = 3;

const useStyles = makeStyles({
  strip: { display: 'flex', flexDirection: 'column', gap: '10px' },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', minHeight: '24px' },
  h2: {
    margin: 0,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  grow: { flexGrow: 1 },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(230px, 100%), 1fr))', gap: '10px' },
  more: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '72px',
    padding: '12px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
    backgroundColor: 'transparent',
    color: tokens.colorBrandForegroundLink,
    font: 'inherit',
    fontWeight: tokens.fontWeightSemibold,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorBrandForegroundLinkHover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' },
  },
});

/** A card that reads its roles once it shows (the picker's, with no selection). */
function StripCard({ item, account, entra, onOpen }: { item: PickerItem; account: EntraAccount; entra: EntraControls; onOpen: () => void }) {
  const read = useAccess(account.id, item.resourceId);
  const seenRef = useOnSeen(
    useMemo(() => () => wantAccess(entra, account.id, item.tenantId, item.resourceId), [entra, account.id, item.tenantId, item.resourceId]),
  );
  return (
    <AzureCard
      kind={item.kind}
      name={item.name}
      meta={`${item.subscription} · ${item.meta}`}
      read={read}
      compact={false}
      onPick={onOpen}
      seenRef={seenRef}
    />
  );
}

interface Props {
  entra: EntraControls;
  account: EntraAccount;
  connections: readonly SavedConnection[];
  /** Opens Your Azure, on a card's boarding pass when one is given. */
  onOpen: (item?: PickerItem) => void;
  /** Hides it from the start page (Settings › What's shown brings it back). */
  onHide: () => void;
}

/**
 * The start page's "Your Azure · not saved yet": what the signed-in account sees in Azure and no
 * saved connection opens, three cards at most (decision 4A). Its directories are read once per
 * session, shared with the picker, which then opens on what was found.
 */
export function YourAzureStrip({ entra, account, connections, onOpen, onHide }: Props) {
  const styles = useStyles();
  const discovery = useDiscovery(entra, account.id);
  const directories = useMemo(() => readDirectories(discovery.directories), [discovery.directories]);
  const items = useMemo(() => unsavedItems(pickerItems(pickerGroups(directories)), connections), [directories, connections]);
  if (items.length === 0) return null;
  const shown = items.slice(0, SHOWN);
  const more = items.length - shown.length;
  const { directories: read } = discoveryCounts(directories);

  return (
    <section className={styles.strip} aria-labelledby="your-azure-strip">
      <div className={styles.head}>
        <h2 id="your-azure-strip" className={styles.h2}>
          Your Azure · not saved yet
        </h2>
        <span className={styles.note}>
          {account.username} · {read === 1 ? '1 directory' : `${read} directories`}
          {!discovery.done && ', reading…'}
        </span>
        <span className={styles.grow} />
        <Link onClick={() => onOpen()}>See all {items.length} in Your Azure</Link>
        <Button size="small" appearance="subtle" aria-label="Hide Your Azure on the start page" onClick={onHide}>
          Hide
        </Button>
      </div>
      <div className={styles.cards}>
        {shown.map((item) => (
          <StripCard key={item.key} item={item} account={account} entra={entra} onOpen={() => onOpen(item)} />
        ))}
        {more > 0 && (
          <button type="button" className={styles.more} onClick={() => onOpen()}>
            + {more} more
          </button>
        )}
      </div>
    </section>
  );
}
