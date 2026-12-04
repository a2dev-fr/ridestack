// A storage account's tab (decisions 3A to 8A): Ridestack's frame (a command bar, the tree at the
// left, the view, a blob's panel at the right, the status bar's totals), the account's writes
// under the tab's environment rules and the account's Azure roles, every destructive action
// confirmed (the name typed where the environment asks), and errors where Ridestack shows them.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarBody,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  Add20Regular,
  ArrowClockwise20Regular,
  ArrowUpload16Regular,
  ChevronDown12Regular,
  Copy16Regular,
  Delete16Regular,
  DocumentAdd16Regular,
  Edit16Regular,
  FolderAdd16Regular,
  Grid16Regular,
  Key16Regular,
  MailInbox16Regular,
  PlugDisconnected16Regular,
  Search16Regular,
  TableAdd16Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, EntityNode, EntityRef, SavedConnection, StorageAccountInfo, StorageContainer, StorageSasResult, StorageTableInfo } from '../../../shared/types';
import type { ConnectionTab } from '../../hooks/useConnection';
import type { SidebarLayout } from '../ConnectionWorkspace';
import { AppError } from '../../../shared/errors';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { LoadError } from '../LoadError';
import { LockedTooltip } from '../Locked';
import { ConfirmDialog } from '../ConfirmDialog';
import { ZoneBoundary } from '../ZoneBoundary';
import { electronAPI } from '../../electronApi';
import { StorageTree } from './StorageTree';
import { StorageOverview } from './StorageOverview';
import { FolderView } from './FolderView';
import { SearchView, type SearchHandle } from './SearchView';
import { BlobPanel } from './BlobPanel';
import { TableView } from './TableView';
import { StorageTabContext, baseName, bindStorageApi, useFolders, useStorageLocks, type StorageTab } from './useStorage';
import type { OpenBlob, StorageSelection } from './types';
import { registerServerSearch, registerTargets, useReportPlace, type PlaceEntity, type WhereTarget } from '../../whereRegistry';
import { TabCrumbs, useCrumbsShown } from '../TabCrumbs';
import { ShortcutKey } from '../ShortcutKey';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' },
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    height: '44px',
    padding: '0 8px',
    flexShrink: 0,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    '& > *': { flexShrink: 0 },
  },
  cmd: { fontWeight: tokens.fontWeightRegular },
  sep: { width: '1px', height: '20px', margin: '0 6px', backgroundColor: tokens.colorNeutralStroke2 },
  searchBtn: {
    flex: '1 1 320px',
    flexShrink: 1,
    maxWidth: '520px',
    minWidth: '160px',
    justifyContent: 'flex-start',
    fontWeight: tokens.fontWeightRegular,
    color: tokens.colorNeutralForeground4,
  },
  kbd: {
    marginLeft: 'auto',
    padding: '0 5px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottomWidth: '2px',
    borderRadius: tokens.borderRadiusMedium,
    fontSize: '11px',
    color: tokens.colorNeutralForeground3,
  },
  spacer: { flex: 1, minWidth: 0 },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  side: { flexShrink: 0, minHeight: 0, position: 'relative' },
  resizer: { position: 'absolute', top: 0, right: '-2px', width: '4px', height: '100%', cursor: 'col-resize', zIndex: 1 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', backgroundColor: tokens.colorNeutralBackground1 },
  split: { flex: 1, minHeight: 0, display: 'flex' },
  splitMain: { flex: '3 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  panel: { flex: '2 1 0', minWidth: '320px', maxWidth: '640px', minHeight: 0, display: 'flex', flexDirection: 'column' },
  sasUrl: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, wordBreak: 'break-all' },
  rights: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px' },
});

interface Props {
  connection: ConnectionTab;
  active: boolean;
  savedConnection?: SavedConnection;
  environment?: ConnectionEnvironment;
  sidebar: SidebarLayout;
  onStatus?: (reach: 'pending' | 'ok' | 'failed', counts: { kind: string; count: number }[]) => void;
  onEditConnection?: () => void;
  onDisconnect: () => void;
  /** The account's queues (decision 2A), from the tab's broker state; their views are the tab's own. */
  queues?: StorageQueues;
}

/** What the tab gives the storage frame of the account's queues. */
export interface StorageQueues {
  /** Null while they are listed. */
  entities: EntityNode[] | null;
  error: AppError | null;
  onRetry: () => void;
  /** The queue open, or null. */
  selected: EntityRef | null;
  open: (queue: EntityNode) => void;
  close: () => void;
  /** New queue… (the tab's entity dialog), where the connection may create one. */
  create?: () => void;
  /** Ridestack's command bar and message views for the queue open. */
  bar: ReactNode;
  view: ReactNode;
}

type NewKind = 'container' | 'table' | 'blob' | 'folder';

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

export function StorageWorkspace({ connection, active, savedConnection, sidebar, onStatus, onEditConnection, onDisconnect, queues }: Props) {
  const styles = useStyles();
  const crumbs = useCrumbsShown();
  const { report } = useErrors();
  const notify = useNotify();
  const api = useMemo(() => bindStorageApi(connection.id), [connection.id]);
  const [info, setInfo] = useState<StorageAccountInfo | null>(null);
  const [infoError, setInfoError] = useState<AppError | null>(null);
  const [containers, setContainers] = useState<StorageContainer[] | null>(null);
  const [tables, setTables] = useState<StorageTableInfo[] | null>(null);
  const [picked, setPicked] = useState<StorageSelection>({ kind: 'overview' });
  // A queue open in the tab takes the main area; anything else picked closes it.
  const queueOpen = queues?.selected ?? null;
  const selection: StorageSelection = queueOpen ? { kind: 'queue', id: queueOpen.id, name: queueOpen.name } : picked;
  const closeQueue = queues?.close;
  const setSelection = useCallback(
    (s: StorageSelection): void => {
      if (s.kind !== 'queue') closeQueue?.();
      setPicked(s);
    },
    [closeQueue],
  );
  const [openBlob, setOpenBlob] = useState<(OpenBlob & { lines?: number[] }) | null>(null);
  const search = useRef<SearchHandle>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [deleting, setDeleting] = useState<{ kind: 'blobs'; container: string; names: string[] } | { kind: 'container' | 'table'; name: string } | null>(null);
  const [creating, setCreating] = useState<NewKind | null>(null);
  const [newName, setNewName] = useState('');
  const [sas, setSas] = useState<{ container: string; blob?: string } | null>(null);
  const [sasRights, setSasRights] = useState('r');
  const [sasHours, setSasHours] = useState('1');
  const [sasResult, setSasResult] = useState<StorageSasResult | null>(null);
  const locks = useStorageLocks(info);
  const folders = useFolders(api);

  // The account, then its containers and tables side by side; read again by Refresh (`reads`).
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    onStatus?.('pending', []);
    api
      .storageAccountInfo()
      .then(async (i) => {
        const [c, t] = await Promise.all([api.storageListContainers(), api.storageListTables()]);
        return { i, c, t };
      })
      .then(
        ({ i, c, t }) => {
          if (!live) return;
          setInfo(i);
          setContainers(c);
          setTables(t.tables);
          if (t.error) report(new Error(t.error), { source: 'storage', message: `Couldn’t list the tables of ${i.accountName}` });
          onStatus?.('ok', [{ kind: 'container', count: c.length }, ...(t.tables.length ? [{ kind: 'table', count: t.tables.length }] : [])]);
        },
        (err: unknown) => {
          if (!live) return;
          setInfoError(report(err, { source: 'storage', message: 'Couldn’t read the storage account' }));
          onStatus?.('failed', []);
        },
      );
    return () => {
      live = false;
    };
  }, [api, onStatus, report, reads]);

  const refresh = useCallback((): void => {
    setInfoError(null);
    setContainers(null);
    setTables(null);
    folders.forget();
    setReads((n) => n + 1);
  }, [folders]);

  // The tab's own shortcuts: Ctrl Shift F searches, F5 reads again (not over a dialog, not in a hidden
  // tab). Ctrl K is the command bar's box, whose last line opens this search too.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSelection({ kind: 'search' });
        setFocusKey((k) => k + 1);
      } else if (e.key === 'F5' && !ctrl) {
        e.preventDefault();
        refresh();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, refresh, setSelection]);

  // The command bar (2A, 4A): what the crumbs say, what the box finds (the containers and tables
  // listed, read when it opens), and its last line, this tab's own search.
  useReportPlace('storage', storagePlaceOf(selection));
  const tabId = connection.id;
  const listedRef = useRef({ containers, tables, pick: setSelection });
  useEffect(() => {
    listedRef.current = { containers, tables, pick: setSelection };
  });
  useEffect(
    () =>
      registerTargets(tabId, () => {
        const { containers: cs, tables: ts, pick } = listedRef.current;
        const out: WhereTarget[] = [];
        for (const c of cs ?? []) out.push({ key: `container:${c.name}`, title: c.name, detail: 'Container', icon: 'container', open: () => pick({ kind: 'folder', container: c.name, prefix: '' }) });
        for (const t of ts ?? []) out.push({ key: `table:${t.name}`, title: t.name, detail: 'Table', icon: 'storage-table', open: () => pick({ kind: 'table', table: t.name }) });
        return out;
      }),
    [tabId],
  );
  useEffect(
    () =>
      registerServerSearch(tabId, 'Search the whole account', (text) => {
        setSelection({ kind: 'search' });
        setFocusKey((k) => k + 1);
        // The search view is mounted (hidden) with the tab: it takes the text at once.
        if (text.trim()) search.current?.search(text);
      }),
    [tabId, setSelection],
  );

  const copy = useCallback(
    (text: string, what: string): void => {
      electronAPI.copyText(text).then(
        () => notify.done(`Copied ${what}`),
        (err: unknown) => report(err, { source: 'storage', message: `Couldn’t copy ${what}`, toast: { title: 'Couldn’t copy' } }),
      );
    },
    [notify, report],
  );

  const download = useCallback(
    async (container: string, name: string, snapshot?: string): Promise<void> => {
      try {
        const res = await api.storageDownloadBlob(container, name, snapshot);
        if (!res.canceled) notify.done(`Downloaded ${baseName(name)}`, res.filePath);
      } catch (err) {
        report(err, { source: 'storage', message: `Couldn’t download ${container}/${name}`, toast: { title: 'Couldn’t download it' } });
      }
    },
    [api, notify, report],
  );

  const folderOf = selection.kind === 'folder' ? selection : null;

  const afterUpload = useCallback(
    (container: string, prefix: string, uploaded: number, existing: string[], again: () => void): void => {
      folders.forget(container);
      folders.ensure(container, prefix);
      if (uploaded > 0) notify.done(`Uploaded ${uploaded} file${uploaded === 1 ? '' : 's'}`, `To ${container}/${prefix}`);
      if (existing.length > 0) {
        notify.notice(
          `upload-${container}`,
          `${existing.length} file${existing.length === 1 ? '' : 's'} exist already`,
          `${existing.slice(0, 3).map(baseName).join(', ')}${existing.length > 3 ? '…' : ''} kept as they were.`,
          locks.can('delete') ? [{ label: 'Replace them', onClick: again }] : [],
        );
      }
    },
    [folders, locks, notify],
  );

  // Uploads run from clicks and drops (plain functions: names that exist offer to upload them again).
  async function pickUpload(overwrite = false): Promise<void> {
    if (!folderOf) return;
    const { container, prefix } = folderOf;
    try {
      const res = await api.storagePickAndUpload(container, prefix, overwrite);
      if (!res.canceled) afterUpload(container, prefix, res.uploaded.length, res.existing, () => void pickUpload(true));
    } catch (err) {
      report(err, { source: 'storage', message: `Couldn’t upload to ${container}/${prefix}`, toast: { title: 'Couldn’t upload' } });
    }
  }

  async function dropUpload(files: File[], overwrite = false): Promise<void> {
    if (!folderOf) return;
    const { container, prefix } = folderOf;
    try {
      const data = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      const res = await api.storageUploadData(container, prefix, data, overwrite);
      afterUpload(container, prefix, res.uploaded.length, res.existing, () => void dropUpload(files.filter((f) => res.existing.some((n) => baseName(n) === f.name)), true));
    } catch (err) {
      report(err, { source: 'storage', message: `Couldn’t upload to ${container}/${prefix}`, toast: { title: 'Couldn’t upload' } });
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleting) return;
    if (deleting.kind === 'blobs') {
      const res = await api.storageDeleteBlobs(deleting.container, deleting.names);
      folders.forget(deleting.container);
      if (folderOf) folders.ensure(folderOf.container, folderOf.prefix);
      if (openBlob && deleting.names.includes(openBlob.name)) setOpenBlob(null);
      if (res.failed.length === 0) notify.done(`Deleted ${res.deleted} blob${res.deleted === 1 ? '' : 's'}`, `From ${deleting.container}, with their snapshots.`);
      else notify.partial(`Deleted ${res.deleted} of ${deleting.names.length} blobs`, `${res.failed.length} not deleted: ${res.failed[0].name}: ${res.failed[0].message}`);
    } else if (deleting.kind === 'container') {
      await api.storageDeleteContainer(deleting.name);
      notify.done(`Deleted the container ${deleting.name}`);
      if (selection.kind === 'folder' && selection.container === deleting.name) setSelection({ kind: 'overview' });
      refresh();
    } else {
      await api.storageDeleteTable(deleting.name);
      notify.done(`Deleted the table ${deleting.name}`);
      if (selection.kind === 'table' && selection.table === deleting.name) setSelection({ kind: 'overview' });
      refresh();
    }
    setDeleting(null);
  };

  const create = async (): Promise<void> => {
    const name = newName.trim();
    if (!creating || !name) return;
    if (creating === 'container') {
      await api.storageCreateContainer(name);
      notify.done(`Created the container ${name.toLowerCase()}`);
      refresh();
      setSelection({ kind: 'folder', container: name.toLowerCase(), prefix: '' });
    } else if (creating === 'table') {
      await api.storageCreateTable(name);
      notify.done(`Created the table ${name}`);
      refresh();
      setSelection({ kind: 'table', table: name });
    } else if (creating === 'folder' && folderOf) {
      // A folder is a prefix: it exists once a blob is in it. Open it, ready for a drop.
      setSelection({ kind: 'folder', container: folderOf.container, prefix: `${folderOf.prefix}${name.replace(/\/+$/, '')}/` });
    } else if (creating === 'blob' && folderOf) {
      const full = `${folderOf.prefix}${name}`;
      await api.storageSaveBlob({ container: folderOf.container, name: full, content: /\.json$/i.test(name) ? '{\n}\n' : '' });
      folders.forget(folderOf.container);
      folders.ensure(folderOf.container, folderOf.prefix);
      setOpenBlob({ container: folderOf.container, name: full });
    }
    setCreating(null);
    setNewName('');
  };

  const makeSas = async (): Promise<void> => {
    if (!sas) return;
    try {
      setSasResult(await api.storageGenerateSas({ container: sas.container, blobName: sas.blob, permissions: sasRights, expiresInHours: Number(sasHours) || 1 }));
    } catch (err) {
      report(err, { source: 'storage', message: 'Couldn’t make the SAS', toast: { title: 'Couldn’t make the SAS' } });
    }
  };

  const tab: StorageTab | null = useMemo(
    () => (info ? { api, info, locks, folders, label: savedConnection?.label ?? info.accountName } : null),
    [api, info, locks, folders, savedConnection?.label],
  );

  if (infoError) {
    return (
      <div className={styles.root}>
        <LoadError error={infoError} title="Couldn’t read the storage account" size="page" onRetry={refresh} />
      </div>
    );
  }
  if (!tab) return <div className={styles.root} />;

  const writeLock = locks.locked('write');
  const manageLock = locks.locked('manage');
  const inFolder = folderOf !== null;
  const showPanel = openBlob !== null && (selection.kind === 'folder' || selection.kind === 'search');

  const newItem = (kind: NewKind, label: string, icon: ReactElement, lock: typeof writeLock, enabled = true) =>
    lock ? (
      <LockedTooltip key={kind} reason={lock}>
        <MenuItem icon={icon} disabled>
          {label}
        </MenuItem>
      </LockedTooltip>
    ) : (
      <MenuItem key={kind} icon={icon} disabled={!enabled} onClick={() => setCreating(kind)}>
        {label}
      </MenuItem>
    );

  const accountMenu = (
    <>
                <MenuItem icon={<Grid16Regular />} onClick={() => setSelection({ kind: 'overview' })}>
                  Overview
                </MenuItem>
                <MenuItem icon={<Copy16Regular />} onClick={() => copy(info!.blobEndpoint, 'the endpoint')}>
                  Copy the endpoint
                </MenuItem>
                {info!.canGenerateSas && (
                  <MenuItem icon={<Key16Regular />} disabled={!inFolder} onClick={() => folderOf && setSas({ container: folderOf.container })}>
                    Shared access signature for this container…
                  </MenuItem>
                )}
                <MenuDivider />
                {onEditConnection && (
                  <MenuItem icon={<Edit16Regular />} onClick={onEditConnection}>
                    Edit the connection…
                  </MenuItem>
                )}
                <MenuItem icon={<PlugDisconnected16Regular />} onClick={onDisconnect}>
                  Disconnect
                </MenuItem>
    </>
  );

  return (
    <StorageTabContext.Provider value={tab}>
      <div className={styles.root}>
        {selection.kind === 'queue' && queues ? (
          queues.bar
        ) : (
        <div className={styles.bar} role="toolbar" aria-label="Commands">
          {crumbs ? (
            <TabCrumbs broker="storage" menu={accountMenu} menuTitle="The storage account: its endpoint and connection" />
          ) : (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button appearance="subtle" className={styles.cmd} icon={<BrokerLogo broker="storage" />}>
                  Storage account <ChevronDown12Regular />
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>{accountMenu}</MenuList>
              </MenuPopover>
            </Menu>
          )}
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button appearance="subtle" className={styles.cmd} icon={<Add20Regular />}>
                New <ChevronDown12Regular />
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {newItem('container', 'Container…', <FolderAdd16Regular />, manageLock, !info!.scopedContainer)}
                {info!.tableEndpoint && newItem('table', 'Table…', <TableAdd16Regular />, manageLock)}
                {queues?.create &&
                  (manageLock ? (
                    <LockedTooltip reason={manageLock}>
                      <MenuItem icon={<MailInbox16Regular />} disabled>
                        Queue…
                      </MenuItem>
                    </LockedTooltip>
                  ) : (
                    <MenuItem icon={<MailInbox16Regular />} onClick={queues.create}>
                      Queue…
                    </MenuItem>
                  ))}
                <MenuDivider />
                {newItem('blob', inFolder ? `Blob in ${folderOf!.prefix || folderOf!.container}…` : 'Blob… (open a folder first)', <DocumentAdd16Regular />, writeLock, inFolder)}
                {newItem('folder', 'Folder…', <FolderAdd16Regular />, writeLock, inFolder)}
                {writeLock ? null : (
                  <MenuItem icon={<ArrowUpload16Regular />} disabled={!inFolder} onClick={() => void pickUpload()}>
                    Upload files…
                  </MenuItem>
                )}
              </MenuList>
            </MenuPopover>
          </Menu>
          <span className={styles.sep} />
          <Button
            className={styles.searchBtn}
            icon={<Search16Regular />}
            onClick={() => {
              setSelection({ kind: 'search' });
              setFocusKey((k) => k + 1);
            }}
          >
            Search {info!.accountName}: names, paths, content
            <ShortcutKey keys="Ctrl Shift F" className={styles.kbd} bare />
          </Button>
          <span className={styles.spacer} />
          <Button appearance="subtle" className={styles.cmd} icon={<ArrowClockwise20Regular />} onClick={refresh}>
            Refresh
          </Button>
        </div>
        )}

        <div className={styles.body}>
          <div className={styles.side} style={{ width: sidebar.width }}>
            <ZoneBoundary title="The tree couldn’t be shown" zone="the storage tree">
              <StorageTree
                containers={containers}
                tables={info!.tableEndpoint ? tables : []}
                selection={selection}
                openBlob={openBlob}
                onSelect={(s) => setSelection(s)}
                onOpenBlob={(container, name) => {
                  const slash = name.lastIndexOf('/');
                  setSelection({ kind: 'folder', container, prefix: name.slice(0, slash + 1) });
                  setOpenBlob({ container, name });
                }}
                queues={info!.queues === 'open' && queues && !queues.error ? queues.entities?.map((q) => ({ id: q.id, name: q.name, count: q.counts?.active })) ?? null : undefined}
                queuesNote={
                  info!.queues === 'failed'
                    ? { text: 'Couldn’t be opened with this connection' }
                    : info!.queues === 'open' && queues?.error
                      ? { text: 'Couldn’t list them: click to try again', onClick: queues.onRetry }
                      : undefined
                }
                onOpenQueue={(id) => {
                  const q = queues?.entities?.find((e) => e.id === id);
                  if (q) queues?.open(q);
                }}
                onDeleteContainer={(name) => setDeleting({ kind: 'container', name })}
                onDeleteTable={(name) => setDeleting({ kind: 'table', name })}
                onCopy={copy}
              />
            </ZoneBoundary>
            <div className={styles.resizer} onMouseDown={sidebar.startResize} role="separator" aria-orientation="vertical" aria-label="Resize the tree" />
          </div>
          <main className={styles.main}>
            {selection.kind === 'queue' && queues ? (
              queues.view
            ) : (
            <div className={styles.split}>
              <div className={styles.splitMain}>
                <ZoneBoundary title="This view couldn’t be shown" zone="the storage view">
                  {selection.kind === 'overview' && (
                    <StorageOverview
                      containers={containers}
                      tables={info!.tableEndpoint ? tables : []}
                      queues={info!.queues === 'open' ? (queues?.entities ?? null) : undefined}
                      onSearch={(input) => {
                        setSelection({ kind: 'search' });
                        search.current?.search(input);
                      }}
                    />
                  )}
                  {selection.kind === 'folder' && (
                    <FolderView
                      key={`${selection.container}/${selection.prefix}`}
                      container={selection.container}
                      prefix={selection.prefix}
                      openBlob={openBlob?.container === selection.container ? openBlob.name : null}
                      onOpenFolder={(prefix) => setSelection({ kind: 'folder', container: selection.container, prefix })}
                      onOpenBlob={(name) => setOpenBlob({ container: selection.container, name })}
                      onDelete={(names) => setDeleting({ kind: 'blobs', container: selection.container, names })}
                      onDownload={(name) => void download(selection.container, name)}
                      onCopy={copy}
                      onPickUpload={() => void pickUpload()}
                      onDropUpload={(files) => void dropUpload(files)}
                    />
                  )}
                  <div style={{ display: selection.kind === 'search' ? 'contents' : 'none' }}>
                    <SearchView
                      containers={containers}
                      active={active && selection.kind === 'search'}
                      ref={search}
                      focusKey={focusKey}
                      openBlob={openBlob}
                      onOpenBlob={(container, name, lines) => setOpenBlob({ container, name, lines })}
                    />
                  </div>
                  {selection.kind === 'table' && <TableView key={selection.table} table={selection.table} />}
                </ZoneBoundary>
              </div>
              {showPanel && openBlob && (
                <div className={styles.panel}>
                  <ZoneBoundary title="The blob couldn’t be shown" zone="the blob panel">
                    <BlobPanel
                      key={`${openBlob.container}/${openBlob.name}`}
                      container={openBlob.container}
                      name={openBlob.name}
                      hitLines={openBlob.lines}
                      onClose={() => setOpenBlob(null)}
                      onChanged={() => {
                        folders.forget(openBlob.container);
                        if (folderOf) folders.ensure(folderOf.container, folderOf.prefix);
                      }}
                      onDelete={() => setDeleting({ kind: 'blobs', container: openBlob.container, names: [openBlob.name] })}
                      onDownload={(snapshot) => void download(openBlob.container, openBlob.name, snapshot)}
                      onCopy={copy}
                      onSas={() => setSas({ container: openBlob.container, blob: openBlob.name })}
                    />
                  </ZoneBoundary>
                </div>
              )}
            </div>
            )}
          </main>
        </div>

        <ConfirmDialog
          open={deleting !== null}
          title={
            deleting?.kind === 'blobs'
              ? deleting.names.length === 1
                ? `Delete ${baseName(deleting.names[0])}?`
                : `Delete ${deleting.names.length} blobs?`
              : deleting
                ? `Delete the ${deleting.kind} ${deleting.name}?`
                : ''
          }
          confirmLabel="Delete"
          confirmIcon={<Delete16Regular />}
          confirmName={deleting?.kind === 'blobs' ? deleting.container : deleting?.name}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        >
          {deleting?.kind === 'blobs' ? (
            <>
              {deleting.names.slice(0, 5).map((n) => (
                <div key={n} style={{ fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 }}>
                  {deleting.container}/{n}
                </div>
              ))}
              {deleting.names.length > 5 && <div>and {deleting.names.length - 5} more.</div>}
              <Text>They go with their snapshots, and can’t be brought back unless the account keeps deleted blobs.</Text>
            </>
          ) : deleting?.kind === 'container' ? (
            'The container goes with every blob in it. It can’t be brought back unless the account keeps deleted containers.'
          ) : (
            'The table goes with every entity in it. It can’t be brought back.'
          )}
        </ConfirmDialog>

        <Dialog open={creating !== null} onOpenChange={(_, d) => !d.open && setCreating(null)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>
                {creating === 'container' ? 'New container' : creating === 'table' ? 'New table' : creating === 'folder' ? 'New folder' : 'New blob'}
              </DialogTitle>
              <DialogContent>
                <Field
                  label="Name"
                  hint={
                    creating === 'container'
                      ? '3 to 63 lowercase letters, digits or single hyphens.'
                      : creating === 'table'
                        ? 'Starts with a letter; 3 to 63 letters or digits.'
                        : creating === 'folder'
                          ? 'A folder exists once a blob is in it: it opens, ready for files.'
                          : `In ${folderOf?.container}/${folderOf?.prefix}. A .json name starts it with {}.`
                  }
                >
                  <Input autoFocus value={newName} onChange={(_, d) => setNewName(d.value)} onKeyDown={(e) => e.key === 'Enter' && void create().catch((err: unknown) => report(err, { source: 'storage', message: 'Couldn’t create it', toast: { title: 'Couldn’t create it' } }))} />
                </Field>
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setCreating(null)}>
                  Cancel
                </Button>
                <Button
                  appearance="primary"
                  disabled={!newName.trim()}
                  onClick={() => void create().catch((err: unknown) => report(err, { source: 'storage', message: 'Couldn’t create it', toast: { title: 'Couldn’t create it' } }))}
                >
                  Create
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>

        <Dialog
          open={sas !== null}
          onOpenChange={(_, d) => {
            if (!d.open) {
              setSas(null);
              setSasResult(null);
            }
          }}
        >
          <DialogSurface>
            <DialogBody>
              <DialogTitle>Shared access signature</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <Text>
                  For <b>{sas?.blob ? `${sas.container}/${sas.blob}` : sas?.container}</b>, signed with the account key (it stays in Ridestack). Anyone with the URL gets these rights until it expires.
                </Text>
                <div className={styles.rights}>
                  {(sas?.blob ? [['r', 'Read'], ['w', 'Write'], ['d', 'Delete']] : [['r', 'Read'], ['l', 'List'], ['w', 'Write'], ['d', 'Delete']]).map(([c, label]) => (
                    <Checkbox
                      key={c}
                      label={label}
                      checked={sasRights.includes(c)}
                      disabled={writeLock !== undefined && c !== 'r' && c !== 'l'}
                      onChange={(_, d) => setSasRights((r) => (d.checked ? r + c : r.replace(c, '')))}
                    />
                  ))}
                </div>
                <Field label="Valid for (hours)" hint={writeLock ? 'Read-only here: an hour at most.' : 'A week at most.'}>
                  <Input type="number" min={0.25} max={writeLock ? 1 : 168} step={0.25} value={sasHours} onChange={(_, d) => setSasHours(d.value)} />
                </Field>
                {sasResult && (
                  <>
                    {sasResult.restricted && (
                      <MessageBar intent="warning">
                        <MessageBarBody>{sasResult.restricted}</MessageBarBody>
                      </MessageBar>
                    )}
                    <div className={styles.sasUrl}>{sasResult.url}</div>
                    <Text size={200}>Expires {new Date(sasResult.expiresOn).toLocaleString()}.</Text>
                  </>
                )}
              </DialogContent>
              <DialogActions>
                {sasResult ? (
                  <Button appearance="primary" icon={<Copy16Regular />} onClick={() => copy(sasResult.url, 'the SAS URL')}>
                    Copy the URL
                  </Button>
                ) : (
                  <Button appearance="primary" icon={<Key16Regular />} disabled={!sasRights} onClick={() => void makeSas()}>
                    Make the SAS
                  </Button>
                )}
                <Button
                  appearance="secondary"
                  onClick={() => {
                    setSas(null);
                    setSasResult(null);
                  }}
                >
                  Close
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      </div>
    </StorageTabContext.Provider>
  );
}

/** What the command bar's sign says of the page shown. */
function storagePlaceOf(s: StorageSelection): PlaceEntity | null {
  switch (s.kind) {
    case 'overview':
      return null;
    case 'folder':
      return { kind: 'Container', name: s.prefix ? `${s.container}/${s.prefix.replace(/\/$/, '')}` : s.container };
    case 'search':
      return { kind: '', name: 'Search' };
    case 'table':
      return { kind: 'Table', name: s.table };
    case 'queue':
      // The queue's own views report it (DetailPanel, through the tab's broker place).
      return null;
  }
}
