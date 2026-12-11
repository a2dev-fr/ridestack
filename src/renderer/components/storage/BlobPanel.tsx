// A blob open at the right (decision 6A): Preview (a JSON tree, text, an image, bytes), Edit in
// Ridestack's code editor, Diff with what is in Azure or with a version, Versions (snapshots, and
// versions where the account keeps them) to compare, download or restore, and Metadata. Save keeps
// the version replaced as a snapshot when "Keep the current version" is on, and is refused if the
// blob changed since it was read (ETag).
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Input,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarBody,
  Skeleton,
  SkeletonItem,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDownload16Regular,
  ArrowUndo16Regular,
  CheckmarkCircle16Regular,
  Copy16Regular,
  Delete16Regular,
  Dismiss16Regular,
  DocumentSearch16Regular,
  Edit16Regular,
  Eye16Regular,
  History16Regular,
  Key16Regular,
  LockClosed16Regular,
  MoreHorizontal20Regular,
  Save16Regular,
  TagMultiple16Regular,
  TextAlignLeft16Regular,
} from '@fluentui/react-icons';
import type { StorageBlobPreview, StorageBlobVersion } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import { checkJsonText, formatJsonText, parseJsonText } from '../../../shared/jsonText';
import { formatBytes } from '../../../shared/storageSearch';
import { diffLines, countChanges } from '../../lineDiff';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { LoadError } from '../LoadError';
import { LockedTooltip } from '../Locked';
import { ConfirmDialog } from '../ConfirmDialog';
import { JsonTree } from './JsonTree';
import { baseName, useStorageTab } from './useStorage';

const CodeEditor = lazy(() => import('../CodeEditor').then((m) => ({ default: m.CodeEditor })));
const PdfPreview = lazy(() => import('./PdfPreview').then((m) => ({ default: m.PdfPreview })));

type PanelTab = 'preview' | 'edit' | 'diff' | 'versions' | 'metadata';

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    minWidth: 0,
    height: '100%',
    // Nothing in the panel may widen the window (a long name, the tab row on a narrow panel).
    overflow: 'hidden',
    backgroundColor: tokens.colorNeutralBackground2,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  tabs: { overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', flexShrink: 0 },
  top: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px 0' },
  titleRow: { display: 'flex', alignItems: 'flex-start', gap: '4px' },
  titleText: { flex: 1, minWidth: 0 },
  name: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { margin: '2px 0 0', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  body: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  code: {
    margin: 0,
    padding: '10px 12px',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  image: { maxWidth: '100%', maxHeight: '420px', objectFit: 'contain', alignSelf: 'flex-start', border: `1px solid ${tokens.colorNeutralStroke3}`, borderRadius: '6px', backgroundColor: tokens.colorNeutralBackground3 },
  editor: { minHeight: '320px', flex: 1, display: 'flex', flexDirection: 'column' },
  tools: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' },
  grow: { flex: 1 },
  ok: { color: tokens.colorPaletteGreenForeground1, fontSize: tokens.fontSizeBase200 },
  bad: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  diff: { display: 'flex', flexDirection: 'column', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, lineHeight: '20px', border: `1px solid ${tokens.colorNeutralStroke3}`, borderRadius: '6px', backgroundColor: tokens.colorNeutralBackground3, overflow: 'auto' },
  dl: { display: 'grid', gridTemplateColumns: '44px 44px 16px minmax(0, 1fr)', whiteSpace: 'pre' },
  dlNum: { textAlign: 'right', paddingRight: '8px', color: tokens.colorNeutralForeground4 },
  add: { backgroundColor: 'rgba(84, 176, 84, 0.18)' },
  del: { backgroundColor: 'rgba(227, 125, 128, 0.18)' },
  list: { display: 'flex', flexDirection: 'column', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, overflow: 'hidden' },
  versionRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px', minHeight: '48px', padding: '8px 12px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, ':first-child': { borderTop: 'none' } },
  versionText: { flex: '1 1 160px', minWidth: 0 },
  kvRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr) 32px', gap: '6px', alignItems: 'center' },
  foot: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 12px',
    padding: '10px 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  hitLine: { backgroundColor: 'rgba(255, 196, 0, 0.28)' },
});

function when(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `Today ${time}` : `${d.toLocaleDateString()} ${time}`;
}

function PanelSkeleton() {
  return (
    <Skeleton aria-label="Reading the blob" style={{ display: 'flex', flexDirection: 'column', gap: '9px', padding: '4px 0' }}>
      {[12, 55, 48, 70, 42, 30, 64, 12].map((w, i) => (
        <SkeletonItem key={i} shape="rectangle" size={16} style={{ width: `${w}%`, marginLeft: i > 0 && i < 7 ? '16px' : 0 }} />
      ))}
    </Skeleton>
  );
}

interface Props {
  container: string;
  name: string;
  /** Lines a content search found in it. */
  hitLines?: number[];
  onClose: () => void;
  /** Something changed in Azure: the folder's listing is read again. */
  onChanged: () => void;
  onDelete: () => void;
  onDownload: (snapshot?: string) => void;
  onCopy: (text: string, what: string) => void;
  onSas: () => void;
}

export function BlobPanel({ container, name, hitLines, onClose, onChanged, onDelete, onDownload, onCopy, onSas }: Props) {
  const styles = useStyles();
  const { api, info, locks } = useStorageTab();
  const { report } = useErrors();
  const notify = useNotify();
  const dark = useResolvedTheme() === 'dark';
  // The panel is keyed by blob: a search hit opens it on the lines found.
  const [tab, setTab] = useState<PanelTab>(() => (hitLines?.length ? 'edit' : 'preview'));
  const [preview, setPreview] = useState<StorageBlobPreview | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [keepVersion, setKeepVersion] = useState(true);
  const [saveOpen, setSaveOpen] = useState(false);
  const [versions, setVersions] = useState<StorageBlobVersion[] | null>(null);
  const [versionsError, setVersionsError] = useState<AppError | null>(null);
  const [compare, setCompare] = useState<{ label: string; text: string } | null>(null);
  const [restore, setRestore] = useState<StorageBlobVersion | null>(null);
  const [meta, setMeta] = useState<[string, string][] | null>(null);
  // pdf.js couldn't read the PDF: why, in its words.
  const [pdfProblem, setPdfProblem] = useState<string | null>(null);

  const read = useCallback(
    (live: () => boolean = () => true): Promise<void> =>
      api.storagePreviewBlob(container, name).then(
        (p) => {
          if (!live()) return;
          setPreview(p);
          setDraft(null);
          setMeta(null);
          setPdfProblem(null);
        },
        (err: unknown) => {
          if (live()) setError(report(err, { source: 'storage', message: `Couldn’t read ${container}/${name}` }));
        },
      ),
    [api, container, name, report],
  );

  useEffect(() => {
    let live = true;
    void read(() => live);
    return () => {
      live = false;
    };
  }, [read]);
  const retry = (): void => {
    setPreview(null);
    setError(null);
    void read();
  };

  const readVersions = useCallback(
    (): Promise<void> =>
      api.storageListVersions(container, name).then(setVersions, (err: unknown) => {
        setVersionsError(report(err, { source: 'storage', message: `Couldn’t list the versions of ${name}` }));
      }),
    [api, container, name, report],
  );
  // Versions are listed when their tab first shows (and again after a save or a restore).
  const wantVersions = tab === 'versions' && versions === null && !versionsError;
  useEffect(() => {
    if (wantVersions) void readVersions();
  }, [wantVersions, readVersions]);

  const writeLock = locks.locked('write');
  const deleteLock = locks.locked('delete');
  const text = preview?.text ?? '';
  const current = draft ?? text;
  const changed = draft !== null && draft !== text;
  const isJson = preview?.kind === 'json';
  const check = useMemo(() => (isJson && changed ? checkJsonText(current) : null), [isJson, changed, current]);
  const jsonError = check && 'error' in check ? check.error : null;
  const tree = useMemo(() => (isJson && preview?.text && !preview.truncated ? parseJsonText(preview.text) : null), [isJson, preview]);
  const diff = useMemo(() => {
    if (compare) return diffLines(compare.text, current);
    return changed ? diffLines(text, current) : null;
  }, [compare, changed, text, current]);
  const changes = diff ? countChanges(diff) : 0;

  const save = async (): Promise<void> => {
    if (!preview?.etag) return;
    const res = await api.storageSaveBlob({ container, name, content: current, etag: preview.etag, keepVersion });
    notify.done(`Saved ${baseName(name)}`, `${formatBytes(res.item.size)} in ${container}${res.snapshot ? ' · the version replaced is kept as a snapshot (Versions)' : ''}.`);
    setVersions(null);
    onChanged();
    await read();
  };

  const doRestore = async (): Promise<void> => {
    if (!restore?.snapshot || !preview?.etag) return;
    const res = await api.storageRestoreVersion(container, name, restore.snapshot, preview.etag);
    notify.done(`Restored ${baseName(name)}`, `From the snapshot of ${when(restore.snapshot)}${res.snapshot ? '; the version it replaced is kept as a snapshot' : ''}.`);
    setRestore(null);
    setVersions(null);
    onChanged();
    await read();
  };

  const openCompare = async (v: StorageBlobVersion): Promise<void> => {
    try {
      const p = await api.storagePreviewBlob(container, name, v.snapshot);
      setCompare({ label: `Snapshot of ${when(v.snapshot)}`, text: p.text ?? '' });
      setTab('diff');
    } catch (err) {
      report(err, { source: 'storage', message: `Couldn’t read a version of ${name}`, toast: { title: 'Couldn’t read that version' } });
    }
  };

  const saveMeta = async (): Promise<void> => {
    if (!meta || !preview?.etag) return;
    try {
      const clean = Object.fromEntries(meta.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));
      await api.storageSetBlobMetadata(container, name, clean, preview.etag);
      notify.done(`Saved the metadata of ${baseName(name)}`);
      onChanged();
      await read();
    } catch (err) {
      report(err, { source: 'storage', message: `Couldn’t save the metadata of ${name}`, toast: { title: 'Couldn’t save the metadata' } });
    }
  };

  const format = (): void => {
    const formatted = formatJsonText(current);
    if (formatted !== null) setDraft(formatted);
  };

  const blobUrl = `${info.blobEndpoint}/${encodeURIComponent(container)}/${name.split('/').map(encodeURIComponent).join('/')}`;
  const readOnly = preview ? !preview.editable : true;

  return (
    <aside className={styles.root} aria-label={baseName(name)}>
      <div className={styles.top}>
        <div className={styles.titleRow}>
          <div className={styles.titleText}>
            <div className={styles.name} title={`${container}/${name}`}>
              {baseName(name)}
            </div>
            <p className={styles.meta}>
              {container}/{name.slice(0, name.length - baseName(name).length)}
              {preview && ` · ${formatBytes(preview.size)} · ${preview.contentType ?? 'no content type'} · ${when(preview.lastModified)}${preview.accessTier ? ` · ${preview.accessTier}` : ''}`}
            </p>
          </div>
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button appearance="subtle" icon={<MoreHorizontal20Regular />} aria-label="More actions" />
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<ArrowDownload16Regular />} onClick={() => onDownload()}>
                  Download…
                </MenuItem>
                <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(`${container}/${name}`, 'the path')}>
                  Copy the path
                </MenuItem>
                <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(blobUrl, 'the URL')}>
                  Copy the URL
                </MenuItem>
                {info.canGenerateSas && (
                  <MenuItem icon={<Key16Regular />} onClick={onSas}>
                    Shared access signature…
                  </MenuItem>
                )}
                <MenuDivider />
                {deleteLock ? (
                  <LockedTooltip reason={deleteLock}>
                    <MenuItem icon={<Delete16Regular />} disabled>
                      Delete…
                    </MenuItem>
                  </LockedTooltip>
                ) : (
                  <MenuItem icon={<Delete16Regular />} onClick={onDelete} style={{ color: tokens.colorPaletteRedForeground1 }}>
                    Delete…
                  </MenuItem>
                )}
              </MenuList>
            </MenuPopover>
          </Menu>
          <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
        </div>
        <TabList className={styles.tabs} size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as PanelTab)}>
          <Tab value="preview" icon={<Eye16Regular />}>
            Preview
          </Tab>
          <Tab value="edit" icon={<Edit16Regular />}>
            Edit
          </Tab>
          <Tab value="diff" icon={<DocumentSearch16Regular />}>
            Diff
          </Tab>
          <Tab value="versions" icon={<History16Regular />}>
            Versions{versions ? ` ${versions.length}` : ''}
          </Tab>
          <Tab value="metadata" icon={<TagMultiple16Regular />}>
            Metadata{preview ? ` ${Object.keys(preview.metadata).length}` : ''}
          </Tab>
        </TabList>
      </div>

      <div className={styles.body}>
        {error ? (
          <LoadError error={error} title={`Couldn’t read ${baseName(name)}`} size="section" onRetry={retry} />
        ) : !preview ? (
          <PanelSkeleton />
        ) : tab === 'preview' ? (
          preview.kind === 'image' && preview.dataUrl ? (
            <img className={styles.image} src={preview.dataUrl} alt={baseName(name)} />
          ) : preview.kind === 'pdf' && preview.bytes ? (
            pdfProblem ? (
              <MessageBar intent="warning" layout="multiline">
                <MessageBarBody>
                  Ridestack couldn’t draw this PDF ({pdfProblem.replace(/\.+$/, '')}). Download it to open it elsewhere.
                </MessageBarBody>
              </MessageBar>
            ) : (
              <Suspense fallback={<PanelSkeleton />}>
                <PdfPreview bytes={preview.bytes} name={baseName(name)} onUnreadable={setPdfProblem} />
              </Suspense>
            )
          ) : preview.kind === 'binary' ? (
            <pre className={styles.code}>{preview.hexPreview}</pre>
          ) : tree ? (
            <JsonTree root={tree} text={preview.text ?? ''} onCopy={onCopy} />
          ) : (
            <>
              {preview.truncated && <p className={styles.note}>Only its first {formatBytes((preview.text ?? '').length)} are shown.</p>}
              <pre className={styles.code}>
                {(preview.text ?? '').split('\n').map((l, i) => (
                  <span key={i} className={hitLines?.includes(i + 1) ? styles.hitLine : undefined}>
                    {l}
                    {'\n'}
                  </span>
                ))}
              </pre>
            </>
          )
        ) : tab === 'edit' ? (
          readOnly || writeLock ? (
            <>
              <MessageBar intent="info" layout="multiline">
                <MessageBarBody>
                  <LockClosed16Regular /> {writeLock ? `${writeLock.title}: ${writeLock.detail}` : `Read-only: ${preview.readOnlyReason ?? 'this blob isn’t edited here.'}`}
                </MessageBarBody>
              </MessageBar>
              {preview.text !== undefined && <pre className={styles.code}>{preview.text}</pre>}
            </>
          ) : (
            <>
              <div className={styles.tools}>
                {isJson && (
                  <Button size="small" appearance="subtle" icon={<TextAlignLeft16Regular />} onClick={format}>
                    Format
                  </Button>
                )}
                <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} disabled={!changed} onClick={() => setDraft(null)}>
                  Revert
                </Button>
                <span className={styles.grow} />
                {jsonError ? (
                  <span className={styles.bad}>
                    Line {jsonError.line}, column {jsonError.column}: {jsonError.message}
                  </span>
                ) : changed ? (
                  <span className={styles.ok}>{changes} line{changes === 1 ? '' : 's'} changed</span>
                ) : (
                  <span className={styles.note}>{hitLines?.length ? `Found on line ${hitLines.join(', ')}` : 'No change'}</span>
                )}
              </div>
              <div className={styles.editor}>
                <Suspense fallback={<PanelSkeleton />}>
                  <CodeEditor
                    value={current}
                    onChange={(t) => setDraft(t)}
                    json={isJson}
                    original={text}
                    error={jsonError ? { offset: jsonError.offset, message: jsonError.message } : null}
                    dark={dark}
                    ariaLabel={`Content of ${baseName(name)}`}
                  />
                </Suspense>
              </div>
            </>
          )
        ) : tab === 'diff' ? (
          diff ? (
            <>
              <p className={styles.note}>
                {compare ? `${compare.label} → ${changed ? 'your edit' : 'the current version'}` : 'In Azure → your edit'} · {changes} line{changes === 1 ? '' : 's'} changed
                {compare && (
                  <Button size="small" appearance="subtle" onClick={() => setCompare(null)} style={{ marginLeft: '8px' }}>
                    Compare your edit instead
                  </Button>
                )}
              </p>
              <div className={styles.diff}>
                {diff.map((l, i) => (
                  <div key={i} className={mergeClasses(styles.dl, l.kind === 'add' && styles.add, l.kind === 'del' && styles.del)}>
                    <span className={styles.dlNum}>{l.old ?? ''}</span>
                    <span className={styles.dlNum}>{l.now ?? ''}</span>
                    <span>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                    <span>{l.text}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className={styles.note}>No change yet: edit the blob, or compare it with a version (Versions › Compare).</p>
          )
        ) : tab === 'versions' ? (
          versionsError ? (
            <LoadError error={versionsError} title="Couldn’t list the versions" size="section" onRetry={() => {
              setVersionsError(null);
              void readVersions();
            }}
          />
          ) : versions === null ? (
            <Skeleton aria-label="Listing the versions" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {[0, 1, 2].map((i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <SkeletonItem shape="rectangle" size={16} style={{ width: '40%' }} />
                  <SkeletonItem shape="rectangle" size={12} style={{ width: '65%' }} />
                </div>
              ))}
            </Skeleton>
          ) : (
            <>
              <div className={styles.list}>
                {versions.map((v, i) => (
                  <div key={v.snapshot ?? v.versionId ?? `current-${i}`} className={styles.versionRow}>
                    {v.current ? <CheckmarkCircle16Regular /> : <History16Regular />}
                    <div className={styles.versionText}>
                      <div style={{ fontWeight: tokens.fontWeightSemibold }}>{v.current ? 'Current' : v.snapshot ? `Snapshot of ${when(v.snapshot)}` : `Version of ${when(v.lastModified)}`}</div>
                      <p className={styles.meta}>
                        {formatBytes(v.size)} · {when(v.lastModified)}
                      </p>
                    </div>
                    {!v.current && v.snapshot && (
                      <>
                        <Button size="small" appearance="subtle" onClick={() => void openCompare(v)}>
                          Compare
                        </Button>
                        <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />} onClick={() => onDownload(v.snapshot)}>
                          Download
                        </Button>
                        {writeLock ? (
                          <LockedTooltip reason={writeLock}>
                            <Button size="small" icon={<ArrowUndo16Regular />} disabled>
                              Restore…
                            </Button>
                          </LockedTooltip>
                        ) : (
                          <Button size="small" icon={<ArrowUndo16Regular />} onClick={() => setRestore(v)}>
                            Restore…
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
              <p className={styles.note}>Snapshots are read-only copies kept beside the blob; Azure bills only the blocks that differ. Where the account keeps blob versions, they show here too.</p>
            </>
          )
        ) : (
          <>
            {(meta ?? Object.entries(preview.metadata)).map(([k, v], i) => (
              <div key={i} className={styles.kvRow}>
                <Input size="small" aria-label="Key" value={k} disabled={!!writeLock} onChange={(_, d) => setMeta((m) => (m ?? Object.entries(preview.metadata)).map((row, j) => (j === i ? [d.value, row[1]] : row)))} />
                <Input size="small" aria-label="Value" value={v} disabled={!!writeLock} onChange={(_, d) => setMeta((m) => (m ?? Object.entries(preview.metadata)).map((row, j) => (j === i ? [row[0], d.value] : row)))} />
                <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Remove" disabled={!!writeLock} onClick={() => setMeta((m) => (m ?? Object.entries(preview.metadata)).filter((_, j) => j !== i))} />
              </div>
            ))}
            <div className={styles.tools}>
              <Button size="small" appearance="subtle" disabled={!!writeLock} onClick={() => setMeta((m) => [...(m ?? Object.entries(preview.metadata)), ['', '']])}>
                Add a key
              </Button>
              <span className={styles.grow} />
              <Button size="small" appearance="primary" disabled={meta === null || !!writeLock} onClick={() => void saveMeta()}>
                Save the metadata
              </Button>
            </div>
          </>
        )}
      </div>

      {preview && !readOnly && !writeLock && tab !== 'metadata' && (
        <div className={styles.foot}>
          <Checkbox
            label={
              <span>
                <b>Keep the current version</b> <span className={styles.note}>a snapshot before saving</span>
              </span>
            }
            checked={keepVersion}
            onChange={(_, d) => setKeepVersion(d.checked === true)}
          />
          <span className={styles.grow} />
          <span className={styles.note}>{jsonError ? 'Fix the JSON to save' : changed ? `${changes} line${changes === 1 ? '' : 's'} changed · ETag checked` : 'Nothing to save'}</span>
          <Button appearance="primary" icon={<Save16Regular />} disabled={!changed || !!jsonError} onClick={() => setSaveOpen(true)}>
            Save…
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={saveOpen}
        title={`Save ${baseName(name)}?`}
        confirmLabel="Save"
        confirmIcon={<Save16Regular />}
        confirmName={baseName(name)}
        onCancel={() => setSaveOpen(false)}
        onConfirm={async () => {
          await save();
          setSaveOpen(false);
        }}
      >
        {changes} line{changes === 1 ? '' : 's'} change in {container}/{name}; its content type, headers and metadata stay.{' '}
        {keepVersion ? 'The version it replaces is kept as a snapshot (Versions › Restore brings it back).' : 'No snapshot is kept: the version it replaces is gone.'} If someone changed it since it was
        read, Ridestack refuses to save.
      </ConfirmDialog>
      <ConfirmDialog
        open={restore !== null}
        title={`Restore ${baseName(name)}?`}
        confirmLabel="Restore"
        confirmIcon={<ArrowUndo16Regular />}
        confirmName={baseName(name)}
        onCancel={() => setRestore(null)}
        onConfirm={doRestore}
      >
        Its content goes back to the snapshot of {when(restore?.snapshot)}. The current version is kept as a snapshot first.
      </ConfirmDialog>
    </aside>
  );
}
