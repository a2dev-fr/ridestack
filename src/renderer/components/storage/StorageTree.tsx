// Storage Explorer's left panel (decision 3A): a Fluent tree, at least as deep as Azure Storage
// Explorer's and further: Overview, Blob containers › container › folders (read when opened, a
// page at a time) › blobs (with "Blobs in the tree"), Tables, Queues. Arrows move, → opens,
// ← closes, Enter shows; a right-click gives a container's or a table's actions.
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Checkbox,
  Input,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Skeleton,
  SkeletonItem,
  Tree,
  TreeItem,
  TreeItemLayout,
  makeStyles,
  mergeClasses,
  tokens,
  type TreeOpenChangeData,
  type TreeItemValue,
} from '@fluentui/react-components';
import {
  Braces16Regular,
  Copy16Regular,
  Delete16Regular,
  DocumentText16Regular,
  Filter16Regular,
  Folder16Regular,
  FolderOpen16Regular,
  Grid16Regular,
  MailInbox16Regular,
  Table16Regular,
} from '@fluentui/react-icons';
import type { StorageContainer, StorageTableInfo } from '../../../shared/types';
import { classifyBlobKind } from '../../../shared/storageSearch';
import { LockedTooltip } from '../Locked';
import { baseName, folderName, useStorageTab } from './useStorage';
import type { StorageSelection } from './types';

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    backgroundColor: tokens.colorNeutralBackground2,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  head: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 10px 4px' },
  blobsSwitch: { fontSize: tokens.fontSizeBase200 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '2px 6px 8px' },
  section: {
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
  },
  count: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  layout: { borderRadius: tokens.borderRadiusMedium, position: 'relative' },
  // Fluent selection, as the Service Bus sidebar draws it: neutral background, a brand pill.
  selected: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    fontWeight: tokens.fontWeightSemibold,
    '::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '50%',
      width: '3px',
      height: '16px',
      marginTop: '-8px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
    '& .fui-TreeItemLayout__iconBefore': { color: tokens.colorCompoundBrandForeground1 },
  },
  icon: { color: tokens.colorNeutralForeground3 },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  blobName: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  skeleton: { width: '100%', padding: '6px 4px' },
  skeletonMain: { flex: 1, minWidth: 0 },
  more: { margin: '2px 0 2px 24px' },
  note: { padding: '4px 8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  foot: {
    display: 'flex',
    alignItems: 'center',
    height: '36px',
    padding: '0 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
});

/** Shimmer rows while a folder is read (Fluent's SkeletonItem, as the sidebar's). */
function ReadingRows({ widths }: { widths: number[] }) {
  const styles = useStyles();
  return (
    <>
      {widths.map((w, i) => (
        <TreeItem key={i} itemType="leaf" value={`skeleton:${i}:${w}`} aria-busy="true">
          <TreeItemLayout main={{ className: styles.skeletonMain }}>
            <Skeleton aria-label="Reading" className={styles.skeleton} style={{ width: `${w}%` }}>
              <SkeletonItem shape="rectangle" size={16} />
            </Skeleton>
          </TreeItemLayout>
        </TreeItem>
      ))}
    </>
  );
}

interface Props {
  containers: StorageContainer[] | null;
  tables: StorageTableInfo[] | null;
  /** Queues of the same account (decision 2A), when this tab has them; null while listed. */
  queues?: { id: string; name: string; count?: number }[] | null;
  /** Why there are none to show (they couldn't be opened, or listed): a line under Queues. */
  queuesNote?: { text: string; onClick?: () => void };
  selection: StorageSelection;
  openBlob: { container: string; name: string } | null;
  onSelect: (s: StorageSelection) => void;
  onOpenBlob: (container: string, name: string) => void;
  onOpenQueue?: (id: string) => void;
  onDeleteContainer: (name: string) => void;
  onDeleteTable: (name: string) => void;
  onCopy: (text: string, what: string) => void;
}

function StorageTreeView({ containers, tables, queues, queuesNote, selection, openBlob, onSelect, onOpenBlob, onOpenQueue, onDeleteContainer, onDeleteTable, onCopy }: Props) {
  const styles = useStyles();
  const { folders, locks } = useStorageTab();
  const [filter, setFilter] = useState('');
  const [showBlobs, setShowBlobs] = useState(false);
  const [openItems, setOpenItems] = useState<Set<TreeItemValue>>(() => new Set(['sec:containers', 'sec:tables', 'sec:queues']));

  // The folder shown opens its branch in the tree (the tree and the list follow each other).
  // Adjusted while rendering when the folder shown changes, not in an effect.
  const shownFolder = selection.kind === 'folder' ? `${selection.container}/${selection.prefix}` : null;
  const [followed, setFollowed] = useState<string | null>(null);
  if (shownFolder !== followed) {
    setFollowed(shownFolder);
    if (selection.kind === 'folder') {
      const next = new Set(openItems);
      next.add('sec:containers');
      next.add(`c:${selection.container}`);
      const parts = selection.prefix.split('/').filter(Boolean);
      for (let i = 1; i < parts.length; i++) next.add(`f:${selection.container}/${parts.slice(0, i).join('/')}/`);
      if (next.size !== openItems.size) setOpenItems(next);
    }
  }

  const onOpenChange = (_e: unknown, data: TreeOpenChangeData): void => {
    const v = String(data.value);
    setOpenItems((prev) => {
      const next = new Set(prev);
      if (data.open) next.add(v);
      else next.delete(v);
      return next;
    });
    if (data.open && v.startsWith('c:')) folders.ensure(v.slice(2), '');
    if (data.open && v.startsWith('f:')) {
      const rest = v.slice(2);
      const slash = rest.indexOf('/');
      folders.ensure(rest.slice(0, slash), rest.slice(slash + 1));
    }
  };

  // An open branch whose listing went (Refresh, a change in its container) is read again.
  useEffect(() => {
    for (const v of openItems) {
      const value = String(v);
      if (value.startsWith('c:')) folders.ensure(value.slice(2), '');
      else if (value.startsWith('f:')) {
        const rest = value.slice(2);
        const slash = rest.indexOf('/');
        folders.ensure(rest.slice(0, slash), rest.slice(slash + 1));
      }
    }
  }, [openItems, folders]);

  const needle = filter.trim().toLowerCase();
  const shownContainers = useMemo(() => (containers ?? []).filter((c) => !needle || c.name.toLowerCase().includes(needle)), [containers, needle]);
  const shownTables = useMemo(() => (tables ?? []).filter((t) => !needle || t.name.toLowerCase().includes(needle)), [tables, needle]);
  const shownQueues = useMemo(() => (queues ?? []).filter((q) => !needle || q.name.toLowerCase().includes(needle)), [queues, needle]);

  const isSel = (s: StorageSelection): boolean =>
    s.kind === selection.kind &&
    (s.kind !== 'folder' || (selection.kind === 'folder' && s.container === selection.container && s.prefix === selection.prefix)) &&
    (s.kind !== 'table' || (selection.kind === 'table' && s.table === selection.table));

  const layout = (selected: boolean, icon: ReactNode, name: ReactNode, aside?: ReactNode, onClick?: () => void, blob = false) => (
    <TreeItemLayout
      className={mergeClasses(styles.layout, selected && styles.selected)}
      iconBefore={<span className={styles.icon}>{icon}</span>}
      aside={aside !== undefined ? <span className={styles.count}>{aside}</span> : undefined}
      onClick={onClick}
    >
      <span className={mergeClasses(styles.name, blob && styles.blobName)} data-copy-value={name} data-copy-what="Name">
        {name}
      </span>
    </TreeItemLayout>
  );

  /** A folder's children: its folders, then (with "Blobs in the tree") its blobs. */
  const children = (container: string, prefix: string): ReactNode => {
    const listing = folders.get(container, prefix);
    if (!listing || listing.state === 'reading') return <ReadingRows widths={[62, 48]} />;
    if (listing.state === 'failed') {
      return (
        <TreeItem itemType="leaf" value={`err:${container}/${prefix}`}>
          <TreeItemLayout onClick={() => void folders.read(container, prefix)}>
            <span className={styles.note}>
              {listing.error?.code === 'auth' && locks.readRole ? `Needs ${locks.readRole}: click to try again` : 'Couldn’t list it: click to try again'}
            </span>
          </TreeItemLayout>
        </TreeItem>
      );
    }
    return (
      <>
        {listing.prefixes.map((p) => {
          const value = `f:${container}/${p}`;
          const open = openItems.has(value);
          return (
            <TreeItem key={p} itemType="branch" value={value}>
              {layout(
                isSel({ kind: 'folder', container, prefix: p }),
                open ? <FolderOpen16Regular /> : <Folder16Regular />,
                folderName(p),
                undefined,
                () => onSelect({ kind: 'folder', container, prefix: p }),
              )}
              <Tree>{open ? children(container, p) : null}</Tree>
            </TreeItem>
          );
        })}
        {showBlobs &&
          listing.items.map((b) => (
            <TreeItem key={b.name} itemType="leaf" value={`b:${container}/${b.name}`}>
              {layout(
                openBlob?.container === container && openBlob.name === b.name,
                classifyBlobKind(b.name, b.contentType) === 'json' ? <Braces16Regular /> : <DocumentText16Regular />,
                baseName(b.name),
                undefined,
                () => onOpenBlob(container, b.name),
                true,
              )}
            </TreeItem>
          ))}
        {listing.continuationToken && (
          <TreeItem itemType="leaf" value={`more:${container}/${prefix}`}>
            <TreeItemLayout onClick={() => void folders.read(container, prefix, true)}>
              <span className={styles.note}>{listing.more ? 'Reading…' : 'More…'}</span>
            </TreeItemLayout>
          </TreeItem>
        )}
        {listing.prefixes.length === 0 && (!showBlobs || listing.items.length === 0) && (
          <TreeItem itemType="leaf" value={`empty:${container}/${prefix}`}>
            <TreeItemLayout>
              <span className={styles.note}>{listing.items.length ? `${listing.items.length} blobs` : 'Empty'}</span>
            </TreeItemLayout>
          </TreeItem>
        )}
      </>
    );
  };

  const deleteLock = locks.locked('manage');

  return (
    <nav className={styles.root} aria-label="Storage account">
      <div className={styles.head}>
        <Input
          size="small"
          contentBefore={<Filter16Regular />}
          placeholder="Filter containers, tables, queues"
          aria-label="Filter the tree"
          value={filter}
          onChange={(_, d) => setFilter(d.value)}
        />
        <Checkbox className={styles.blobsSwitch} label="Blobs in the tree" checked={showBlobs} onChange={(_, d) => setShowBlobs(d.checked === true)} />
      </div>
      <div className={styles.list}>
        <Tree aria-label="Storage account" size="small" openItems={openItems} onOpenChange={onOpenChange}>
          <TreeItem itemType="leaf" value="overview">
            {layout(selection.kind === 'overview', <Grid16Regular />, 'Overview', undefined, () => onSelect({ kind: 'overview' }))}
          </TreeItem>

          <TreeItem itemType="branch" value="sec:containers">
            <TreeItemLayout aside={<span className={styles.count}>{containers?.length ?? ''}</span>}>
              <span className={styles.section}>Blob containers</span>
            </TreeItemLayout>
            <Tree>
              {containers === null ? (
                <ReadingRows widths={[70, 55, 62]} />
              ) : (
                shownContainers.map((c) => {
                  const value = `c:${c.name}`;
                  const open = openItems.has(value);
                  return (
                    <Menu key={c.name} openOnContext>
                      <MenuTrigger disableButtonEnhancement>
                        <TreeItem itemType="branch" value={value}>
                          {layout(isSel({ kind: 'folder', container: c.name, prefix: '' }), open ? <FolderOpen16Regular /> : <Folder16Regular />, c.name, undefined, () =>
                            onSelect({ kind: 'folder', container: c.name, prefix: '' }),
                          )}
                          <Tree>{open ? children(c.name, '') : null}</Tree>
                        </TreeItem>
                      </MenuTrigger>
                      <MenuPopover>
                        <MenuList>
                          <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(c.name, 'the container’s name')}>
                            Copy the name
                          </MenuItem>
                          {deleteLock ? (
                            <LockedTooltip reason={deleteLock}>
                              <MenuItem icon={<Delete16Regular />} disabled>
                                Delete the container…
                              </MenuItem>
                            </LockedTooltip>
                          ) : (
                            <MenuItem icon={<Delete16Regular />} onClick={() => onDeleteContainer(c.name)}>
                              Delete the container…
                            </MenuItem>
                          )}
                        </MenuList>
                      </MenuPopover>
                    </Menu>
                  );
                })
              )}
            </Tree>
          </TreeItem>

          <TreeItem itemType="branch" value="sec:tables">
            <TreeItemLayout aside={<span className={styles.count}>{tables?.length ?? ''}</span>}>
              <span className={styles.section}>Tables</span>
            </TreeItemLayout>
            <Tree>
              {tables === null ? (
                <ReadingRows widths={[58, 44]} />
              ) : shownTables.length === 0 ? (
                <TreeItem itemType="leaf" value="tables:none">
                  <TreeItemLayout>
                    <span className={styles.note}>{needle ? 'None matches' : 'No table'}</span>
                  </TreeItemLayout>
                </TreeItem>
              ) : (
                shownTables.map((t) => (
                  <Menu key={t.name} openOnContext>
                    <MenuTrigger disableButtonEnhancement>
                      <TreeItem itemType="leaf" value={`t:${t.name}`}>
                        {layout(isSel({ kind: 'table', table: t.name }), <Table16Regular />, t.name, undefined, () => onSelect({ kind: 'table', table: t.name }))}
                      </TreeItem>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(t.name, 'the table’s name')}>
                          Copy the name
                        </MenuItem>
                        {deleteLock ? (
                          <LockedTooltip reason={deleteLock}>
                            <MenuItem icon={<Delete16Regular />} disabled>
                              Delete the table…
                            </MenuItem>
                          </LockedTooltip>
                        ) : (
                          <MenuItem icon={<Delete16Regular />} onClick={() => onDeleteTable(t.name)}>
                            Delete the table…
                          </MenuItem>
                        )}
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                ))
              )}
            </Tree>
          </TreeItem>

          {(queues !== undefined || queuesNote) && (
            <TreeItem itemType="branch" value="sec:queues">
              <TreeItemLayout aside={<span className={styles.count}>{queues?.length ?? ''}</span>}>
                <span className={styles.section}>Queues</span>
              </TreeItemLayout>
              <Tree>
                {queuesNote ? (
                  <TreeItem itemType="leaf" value="note:queues">
                    <TreeItemLayout onClick={queuesNote.onClick}>
                      <span className={styles.note}>{queuesNote.text}</span>
                    </TreeItemLayout>
                  </TreeItem>
                ) : queues === null ? (
                  <ReadingRows widths={[52, 40]} />
                ) : shownQueues.length === 0 ? (
                  <TreeItem itemType="leaf" value="empty:queues">
                    <TreeItemLayout>
                      <span className={styles.note}>{needle ? 'None matches' : 'No queue'}</span>
                    </TreeItemLayout>
                  </TreeItem>
                ) : (
                  shownQueues.map((q) => (
                    <TreeItem key={q.id} itemType="leaf" value={`q:${q.id}`}>
                      {layout(selection.kind === 'queue' && selection.id === q.id, <MailInbox16Regular />, q.name, q.count?.toLocaleString(), () => onOpenQueue?.(q.id))}
                    </TreeItem>
                  ))
                )}
              </Tree>
            </TreeItem>
          )}
        </Tree>
      </div>
      <div className={styles.foot}>↑ ↓ move · → opens · ← closes · right-click: actions</div>
    </nav>
  );
}

export const StorageTree = memo(StorageTreeView);
