// A container or one of its folders (decision 7A): the path as a breadcrumb, files dropped to
// upload them here, blobs checked for a bulk action, the folders then the blobs, a page at a time.
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  Button,
  Checkbox,
  Skeleton,
  SkeletonItem,
  makeStyles,
  shorthands,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDownload16Regular,
  ArrowUpload16Regular,
  Braces16Regular,
  ChevronRight12Regular,
  Copy16Regular,
  Delete16Regular,
  DocumentText16Regular,
  Folder16Regular,
  Image16Regular,
} from '@fluentui/react-icons';
import type { StorageBlobItem } from '../../../shared/types';
import { classifyBlobKind, formatBytes } from '../../../shared/storageSearch';
import { LoadError } from '../LoadError';
import { LockedTooltip } from '../Locked';
import { baseName, folderName, useStorageTab } from './useStorage';

const ROW = 'minmax(0, 1fr) 96px 170px 150px';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 },
  head: { display: 'flex', flexDirection: 'column', padding: '12px 20px 8px', gap: '2px' },
  crumbs: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  crumb: {
    border: 'none',
    background: 'transparent',
    padding: '2px 4px',
    borderRadius: tokens.borderRadiusMedium,
    color: tokens.colorNeutralForeground2,
    font: 'inherit',
    fontWeight: tokens.fontWeightSemibold,
    cursor: 'pointer',
    ':hover': { color: tokens.colorBrandForeground1, backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  kind: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  count: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  body: { flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: '10px' },
  drop: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    padding: '10px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
  dropOn: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  checkedBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    padding: '4px 8px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
  grow: { flex: 1 },
  table: { display: 'flex', flexDirection: 'column', minWidth: '560px' },
  thead: {
    display: 'grid',
    gridTemplateColumns: `36px ${ROW}`,
    alignItems: 'center',
    height: '32px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
  },
  tr: {
    display: 'grid',
    gridTemplateColumns: `36px ${ROW}`,
    alignItems: 'center',
    height: '36px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  checked: { backgroundColor: tokens.colorNeutralBackground1Selected },
  open: { backgroundColor: tokens.colorSubtleBackgroundSelected, fontWeight: tokens.fontWeightSemibold },
  cell: { minWidth: 0, padding: '0 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, fontVariantNumeric: 'tabular-nums' },
  end: { textAlign: 'right' },
  nameBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    minWidth: 0,
    padding: 0,
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    '& > svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, borderRadius: tokens.borderRadiusSmall },
  },
  folderIcon: { color: tokens.colorPaletteMarigoldForeground1 },
  nameText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  checkCell: { display: 'flex', justifyContent: 'center' },
  skelRow: { display: 'grid', gridTemplateColumns: `36px ${ROW}`, alignItems: 'center', height: '36px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  foot: { display: 'flex', justifyContent: 'center', padding: '8px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  empty: { padding: '32px', textAlign: 'center', color: tokens.colorNeutralForeground3 },
});

function blobIcon(b: StorageBlobItem) {
  const kind = classifyBlobKind(b.name, b.contentType);
  return kind === 'json' ? <Braces16Regular /> : kind === 'image' ? <Image16Regular /> : <DocumentText16Regular />;
}

function when(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const today = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  return `${d.toLocaleDateString()} ${time}`;
}

/** Fluent shimmer rows, the size of the list's rows. */
function SkeletonRows({ count }: { count: number }) {
  const styles = useStyles();
  const widths = [46, 58, 38, 52, 44];
  return (
    <Skeleton aria-label="Reading the folder">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skelRow}>
          <span className={styles.checkCell}>
            <SkeletonItem shape="square" size={16} />
          </span>
          <span className={styles.cell}>
            <SkeletonItem shape="rectangle" size={16} style={{ width: `${widths[i % widths.length]}%` }} />
          </span>
          <span className={styles.cell}>
            <SkeletonItem shape="rectangle" size={16} style={{ width: '44px', marginLeft: 'auto' }} />
          </span>
          <span className={styles.cell}>
            <SkeletonItem shape="rectangle" size={16} style={{ width: '110px' }} />
          </span>
          <span className={styles.cell}>
            <SkeletonItem shape="rectangle" size={16} style={{ width: '90px' }} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

interface Props {
  container: string;
  prefix: string;
  openBlob: string | null;
  onOpenFolder: (prefix: string) => void;
  onOpenBlob: (name: string) => void;
  onDelete: (names: string[]) => void;
  onDownload: (name: string) => void;
  onCopy: (text: string, what: string) => void;
  onPickUpload: () => void;
  onDropUpload: (files: File[]) => void;
}

export function FolderView({ container, prefix, openBlob, onOpenFolder, onOpenBlob, onDelete, onDownload, onCopy, onPickUpload, onDropUpload }: Props) {
  const styles = useStyles();
  const { folders, locks } = useStorageTab();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [dragging, setDragging] = useState(false);

  // The view is keyed by folder: what is checked goes with it.
  useEffect(() => {
    folders.ensure(container, prefix);
  }, [folders, container, prefix]);

  const listing = folders.get(container, prefix);
  const parts = prefix.split('/').filter(Boolean);
  const writeLock = locks.locked('write');
  const deleteLock = locks.locked('delete');
  const items = listing?.items ?? [];
  const allChecked = items.length > 0 && items.every((b) => checked.has(b.name));
  const checkedNames = useMemo(() => [...checked], [checked]);

  const toggle = (name: string): void =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDragging(false);
    if (writeLock) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onDropUpload(files);
  };

  return (
    <section className={styles.root} aria-label={`${container}/${prefix}`}>
      <div className={styles.head}>
        <nav className={styles.crumbs} aria-label="Path">
          <button type="button" className={styles.crumb} onClick={() => onOpenFolder('')}>
            {container}
          </button>
          {parts.map((p, i) => (
            <span key={i} style={{ display: 'inline-flex', alignItems: 'center' }}>
              <ChevronRight12Regular />
              <button type="button" className={styles.crumb} onClick={() => onOpenFolder(`${parts.slice(0, i + 1).join('/')}/`)}>
                {p}
              </button>
            </span>
          ))}
        </nav>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{prefix ? folderName(prefix) : container}</h1>
          <span className={styles.kind}>{prefix ? 'Folder' : 'Container'}</span>
          {listing?.state === 'read' && (
            <span className={styles.count}>
              {listing.prefixes.length > 0 && `${listing.prefixes.length} folder${listing.prefixes.length === 1 ? '' : 's'} · `}
              {listing.items.length}
              {listing.continuationToken ? '+' : ''} blob{listing.items.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>

      <div
        className={styles.body}
        onDragOver={(e) => {
          if (writeLock) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {writeLock ? null : (
          <div className={mergeClasses(styles.drop, dragging && styles.dropOn)}>
            <ArrowUpload16Regular />
            <span>
              Drop files here to upload them to <span className={styles.mono}>{`${container}/${prefix}`}</span>, or
            </span>
            <Button size="small" appearance="subtle" onClick={onPickUpload}>
              choose files…
            </Button>
          </div>
        )}

        {checked.size > 0 && (
          <div className={styles.checkedBar} role="toolbar" aria-label="Checked blobs">
            <b style={{ padding: '0 6px' }}>{checked.size} checked</b>
            <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => onCopy(checkedNames.map((n) => `${container}/${n}`).join('\n'), 'the paths')}>
              Copy paths
            </Button>
            {checked.size === 1 && (
              <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />} onClick={() => onDownload(checkedNames[0])}>
                Download
              </Button>
            )}
            {deleteLock ? (
              <LockedTooltip reason={deleteLock}>
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} disabled>
                  Delete…
                </Button>
              </LockedTooltip>
            ) : (
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onDelete(checkedNames)}>
                Delete…
              </Button>
            )}
            <span className={styles.grow} />
            <Button size="small" appearance="subtle" onClick={() => setChecked(new Set())}>
              Clear
            </Button>
          </div>
        )}

        {listing?.state === 'failed' && listing.error ? (
          <LoadError
            error={listing.error}
            title={
              listing.error.code === 'auth' && locks.readRole
                ? `Couldn’t list ${container}/${prefix}: your Azure account needs ${locks.readRole}`
                : `Couldn’t list ${container}/${prefix}`
            }
            size="section"
            onRetry={() => void folders.read(container, prefix)}
          />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div className={styles.table} role="table" aria-label="Blobs">
              <div className={styles.thead} role="row">
                <span className={styles.checkCell}>
                  {items.length > 0 && (
                    <Checkbox
                      aria-label="Check every blob shown"
                      checked={allChecked ? true : checked.size > 0 ? 'mixed' : false}
                      onChange={() => setChecked(allChecked ? new Set() : new Set(items.map((b) => b.name)))}
                    />
                  )}
                </span>
                <span className={styles.cell}>Name</span>
                <span className={mergeClasses(styles.cell, styles.end)}>Size</span>
                <span className={styles.cell}>Content type</span>
                <span className={styles.cell}>Modified</span>
              </div>
              {!listing || listing.state === 'reading' ? (
                <SkeletonRows count={6} />
              ) : (
                <>
                  {listing.prefixes.map((p) => (
                    <div key={p} className={styles.tr} role="row">
                      <span />
                      <span className={styles.cell}>
                        <button type="button" className={styles.nameBtn} onClick={() => onOpenFolder(p)} data-copy-value={p} data-copy-what="Folder">
                          <Folder16Regular className={styles.folderIcon} />
                          <span className={styles.nameText}>{folderName(p)}/</span>
                        </button>
                      </span>
                      <span className={mergeClasses(styles.cell, styles.small, styles.end)}>—</span>
                      <span className={mergeClasses(styles.cell, styles.small)}>Folder</span>
                      <span className={mergeClasses(styles.cell, styles.small)}>—</span>
                    </div>
                  ))}
                  {items.map((b) => (
                    <div key={b.name} className={mergeClasses(styles.tr, checked.has(b.name) && styles.checked, openBlob === b.name && styles.open)} role="row">
                      <span className={styles.checkCell}>
                        <Checkbox aria-label={`Check ${baseName(b.name)}`} checked={checked.has(b.name)} onChange={() => toggle(b.name)} />
                      </span>
                      <span className={styles.cell}>
                        <button type="button" className={styles.nameBtn} onClick={() => onOpenBlob(b.name)} data-copy-value={b.name} data-copy-what="Blob name">
                          {blobIcon(b)}
                          <span className={styles.nameText}>{baseName(b.name)}</span>
                        </button>
                      </span>
                      <span className={mergeClasses(styles.cell, styles.small, styles.end)}>{formatBytes(b.size)}</span>
                      <span className={mergeClasses(styles.cell, styles.small)}>{b.contentType ?? '—'}</span>
                      <span className={mergeClasses(styles.cell, styles.small)}>{when(b.lastModified)}</span>
                    </div>
                  ))}
                  {listing.prefixes.length === 0 && items.length === 0 && <div className={styles.empty}>This folder is empty.</div>}
                  {listing.continuationToken && (
                    <div className={styles.foot}>
                      <Button size="small" disabled={listing.more} onClick={() => void folders.read(container, prefix, true)}>
                        {listing.more ? 'Reading…' : 'Read the next 500'}
                      </Button>
                    </div>
                  )}
                  {listing.more && <SkeletonRows count={3} />}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
