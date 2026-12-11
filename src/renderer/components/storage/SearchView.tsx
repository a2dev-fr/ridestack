// Searching a storage account (decision 4A): one box of tokens, the Filters chips that are those
// tokens too, nothing read until asked. Names are matched while main lists the blobs, page by
// page, up to a budget, with a Stop; the chips then filter what was listed at once; text in
// quotes is looked for inside the blobs the rest keeps. Results show the path first, grouped by
// container, with the matching line under it.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type Ref } from 'react';
import {
  Button,
  Input,
  ProgressBar,
  Skeleton,
  SkeletonItem,
  ToggleButton,
  makeStyles,
  shorthands,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Dismiss12Regular, Dismiss16Regular, Filter16Regular, Folder16Regular, Search16Regular } from '@fluentui/react-icons';
import type { StorageBlobItem, StorageContainer, StorageContentMatch, StorageSearchEnd } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import { classifyBlobKind, formatBytes, parseStorageSearchQuery } from '../../../shared/storageSearch';
import {
  AGES,
  SIZES,
  TYPES,
  addTokens,
  applyChips,
  allChipCounts,
  contentText,
  hasToken,
  listingFilter,
  parseSearchInput,
  sameListing,
  toggleToken,
  tokenLabel,
  type SearchToken,
} from '../../../shared/storageSearchModel';
import { LoadError } from '../LoadError';
import { useErrors } from '../../hooks/useErrors';
import { useStorageTab } from './useStorage';

/** Blobs listed by a search, unless the user asks to go further. */
const BUDGET = 50_000;
const BUDGET_MORE = 500_000;
/** Results drawn at once (Show more draws the next ones). */
const SHOWN = 300;

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 },
  top: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 20px 8px' },
  boxRow: { display: 'flex', alignItems: 'flex-start', gap: '8px' },
  box: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
    minHeight: '40px',
    padding: '4px 6px 4px 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderBottom: `2px solid ${tokens.colorCompoundBrandStroke}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    '& > svg': { color: tokens.colorNeutralForeground3 },
  },
  input: {
    flex: '1 1 160px',
    minWidth: '120px',
    height: '30px',
    border: 'none',
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase300,
    outline: 'none',
    '::placeholder': { color: tokens.colorNeutralForeground4 },
  },
  token: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    height: '24px',
    padding: '0 2px 0 8px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorBrandStroke2}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
  },
  tokenText: { backgroundColor: tokens.colorPaletteDarkOrangeBackground1, color: tokens.colorPaletteDarkOrangeForeground1, ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1) },
  tokenScope: { backgroundColor: tokens.colorPaletteGreenBackground1, color: tokens.colorPaletteGreenForeground1, ...shorthands.borderColor(tokens.colorPaletteGreenBorder1) },
  tokenX: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '18px',
    height: '18px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  filters: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 12px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  facet: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  facetLabel: { width: '96px', flexShrink: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  chipCount: { marginLeft: '4px', color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular, fontVariantNumeric: 'tabular-nums' },
  metaInput: { width: '200px' },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  status: { display: 'flex', alignItems: 'center', gap: '8px' },
  grow: { flex: 1, minWidth: 0 },
  results: { flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px 20px' },
  groupHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '32px',
    padding: '0 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
    '& > svg': { color: tokens.colorNeutralForeground3 },
  },
  groupCount: { fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  hit: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 80px 120px',
    columnGap: '12px',
    rowGap: '2px',
    alignItems: 'center',
    width: '100%',
    padding: '7px 8px 7px 12px',
    border: 'none',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  hitOpen: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    '::before': {
      content: '""',
      position: 'absolute',
      left: '2px',
      top: '50%',
      width: '3px',
      height: '16px',
      marginTop: '-8px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
  },
  path: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  pathName: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  line: { gridColumn: '1 / -1', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  mark: { padding: '0 2px', borderRadius: tokens.borderRadiusSmall, backgroundColor: 'rgba(255, 196, 0, 0.32)', color: 'inherit' },
  num: { textAlign: 'right', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, fontVariantNumeric: 'tabular-nums' },
  skelHit: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '9px 8px 9px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  empty: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '32px', textAlign: 'center', color: tokens.colorNeutralForeground3 },
  emptyTitle: { margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  more: { display: 'flex', justifyContent: 'center', padding: '10px' },
});

const TYPE_IDS = TYPES.map((t) => t.id);
const AGE_IDS = AGES.map((a) => a.id);
const SIZE_IDS = SIZES.map((s) => s.id);

/** Blobs read for text at most (the first the chips keep). */
const CONTENT_MAX = 1000;

function contentKeyOf(scanId: string, tokens: SearchToken[]): string {
  return `${scanId}|${tokens.map(tokenLabel).join(' ')}`;
}

/**
 * What a search gathers, kept outside React's state: batches come by the thousand, and the view
 * draws them at most every 150 ms (`snapshot`, read with useSyncExternalStore).
 */
class SearchBuffer {
  private blobs: StorageBlobItem[] = [];
  private found = new Map<string, StorageContentMatch>();
  private shownTokens: SearchToken[] | null = null;
  private stopScan: { id: string; stop: () => void } | null = null;
  private stopContent: { id: string; stop: () => void } | null = null;
  private version = 0;
  private timer: number | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): number => this.version;

  /** The blobs the listing kept by name, in the order they came. */
  get listed(): readonly StorageBlobItem[] {
    return this.blobs;
  }
  /** What the content search found, by `container/name`. */
  get matches(): ReadonlyMap<string, StorageContentMatch> {
    return this.found;
  }
  /** The tokens shown, for a listing that ends after they changed. */
  get tokens(): SearchToken[] | null {
    return this.shownTokens;
  }
  setTokens(tokens: SearchToken[]): void {
    this.shownTokens = tokens;
  }

  /** A new listing: whatever ran stops, what it had found goes. */
  listing(tokens: SearchToken[]): void {
    this.stop();
    this.blobs = [];
    this.found = new Map();
    this.shownTokens = tokens;
    this.changed(true);
  }
  scanning(id: string, stop: () => void): void {
    this.stopScan = { id, stop };
  }
  addListed(items: StorageBlobItem[]): void {
    this.blobs.push(...items);
    this.changed();
  }
  listingEnded(id: string): void {
    if (this.stopScan?.id === id) this.stopScan = null;
    this.changed(true);
  }

  /** A new content search (or none): the last one stops, its matches go. */
  reading(): void {
    this.stopContent?.stop();
    this.stopContent = null;
    this.found = new Map();
  }
  readingWith(id: string, stop: () => void): void {
    this.stopContent = { id, stop };
  }
  addMatches(items: StorageContentMatch[]): void {
    for (const m of items) this.found.set(`${m.container}/${m.name}`, m);
    this.changed();
  }
  readingEnded(id: string): void {
    if (this.stopContent?.id === id) this.stopContent = null;
    this.changed(true);
  }

  stop(): void {
    this.stopScan?.stop();
    this.stopContent?.stop();
    this.stopScan = null;
    this.stopContent = null;
  }

  /** Something arrived: drawn within 150 ms, or at once. */
  changed(now = false): void {
    if (now) {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      this.emit();
      return;
    }
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.emit();
    }, 150);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.stop();
  }

  private emit(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function when(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `Today ${time}` : `${d.toLocaleDateString()} ${time}`;
}

/** The matching line, its first match marked. */
function MatchLine({ text, query }: { text: string; query: string }) {
  const styles = useStyles();
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0 || query.startsWith('/')) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className={styles.mark}>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

interface Scan {
  id: string;
  /** The tokens it listed with. */
  tokens: SearchToken[];
  state: 'listing' | 'done' | 'stopped' | 'failed';
  scanned: number;
  current?: string;
  truncated: boolean;
  budget: number;
  /** When it started: ages (modified:24h) count from there. */
  now: number;
  error?: AppError;
}

interface ContentScan {
  key: string;
  state: 'reading' | 'done' | 'stopped' | 'failed';
  checked: number;
  total: number;
  readBytes: number;
  error?: AppError;
}

export interface SearchHandle {
  search: (text: string) => void;
}

interface Props {
  containers: StorageContainer[] | null;
  /** Shown: the box takes the focus (Ctrl Shift F, a click in the command bar). */
  active: boolean;
  /** `search(text)`: the overview's examples. */
  ref?: Ref<SearchHandle>;
  focusKey: number;
  openBlob: { container: string; name: string } | null;
  onOpenBlob: (container: string, name: string, lines?: number[]) => void;
}

export function SearchView({ ref, containers, active, focusKey, openBlob, onOpenBlob }: Props) {
  const styles = useStyles();
  const { api } = useStorageTab();
  const { report } = useErrors();
  const [tokens, setTokens] = useState<SearchToken[]>([]);
  const [input, setInput] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [metaInput, setMetaInput] = useState('');
  const [scan, setScan] = useState<Scan | null>(null);
  const [content, setContent] = useState<ContentScan | null>(null);
  const [shown, setShown] = useState(SHOWN);
  const [buf] = useState(() => new SearchBuffer());
  const version = useSyncExternalStore(buf.subscribe, buf.snapshot);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => buf.dispose(), [buf]);
  useEffect(() => {
    if (active) inputRef.current?.focus();
  }, [active, focusKey]);

  /** Text in quotes: the blobs the chips keep (the first 1,000) are read for it. */
  const startContent = useCallback(
    (next: SearchToken[], s: Pick<Scan, 'id' | 'now'>): void => {
      const query = contentText(next);
      const key = contentKeyOf(s.id, next);
      if (!query) {
        buf.reading();
        setContent(null);
        return;
      }
      const blobs = applyChips(buf.listed, next, classifyBlobKind, s.now)
        .slice(0, CONTENT_MAX)
        .map((b) => ({ container: b.container, name: b.name, size: b.size, contentType: b.contentType }));
      setContent({ key, state: 'reading', checked: 0, total: blobs.length, readBytes: 0 });
      buf.reading();
      const readId = newId();
      const stop = api.storageSearchContent(readId, { query, blobs }, {
        onBatch: (items) => buf.addMatches(items),
        onProgress: (p) => setContent((c) => (c && c.key === key ? { ...c, checked: p.checkedBlobs, readBytes: p.readBytes ?? c.readBytes } : c)),
        onEnd: (end) => {
          const error = end.failure ? report(new AppError(end.failure), { source: 'storage', message: 'Couldn’t search inside the blobs' }) : undefined;
          setContent((c) => (c && c.key === key ? { ...c, state: error ? 'failed' : end.cancelled ? 'stopped' : 'done', error } : c));
          buf.readingEnded(readId);
        },
      });
      buf.readingWith(readId, stop);
    },
    [api, buf, report],
  );

  const startListing = useCallback(
    (next: SearchToken[], budget = BUDGET): void => {
      setContent(null);
      setShown(SHOWN);
      const id = newId();
      const now = Date.now();
      setScan({ id, tokens: next, state: 'listing', scanned: 0, truncated: false, budget, now });
      buf.listing(next);
      const stop = api.storageSearchBlobs(id, listingFilter(next, budget), {
        onBatch: (items) => buf.addListed(items),
        onProgress: (p) => setScan((s) => (s && s.id === id ? { ...s, scanned: p.scannedBlobs, current: p.currentContainer } : s)),
        onEnd: (end: StorageSearchEnd) => {
          const error = end.failure ? report(new AppError(end.failure), { source: 'storage', message: 'Couldn’t search the storage account' }) : undefined;
          setScan((s) => (s && s.id === id ? { ...s, state: error ? 'failed' : end.cancelled ? 'stopped' : 'done', truncated: !!end.truncated, error } : s));
          buf.listingEnded(id);
          // Once listed, the text is looked for in what the chips keep (the tokens as they are now).
          if (!error && buf.tokens && contentText(buf.tokens)) startContent(buf.tokens, { id, now });
        },
      });
      buf.scanning(id, stop);
    },
    [api, buf, report, startContent],
  );

  /** New tokens: a new listing when the names changed, else the chips filter again (and the text is looked for again). */
  const apply = useCallback(
    (next: SearchToken[]): void => {
      setTokens(next);
      setShown(SHOWN);
      buf.setTokens(next);
      if (!scan || !sameListing(scan.tokens, next) || scan.state === 'failed') startListing(next);
      else if (scan.state !== 'listing' && content?.key !== contentKeyOf(scan.id, next)) startContent(next, scan);
    },
    [buf, scan, content, startListing, startContent],
  );

  useImperativeHandle(
    ref,
    () => ({
      search: (text: string) => {
        setInput('');
        apply(addTokens([], parseSearchInput(text)));
      },
    }),
    [apply],
  );

  const now = scan?.now ?? 0;
  const kept = useMemo(
    () => applyChips(buf.listed, tokens, classifyBlobKind, now),
    // buf.listed grows in place: `version` says when.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buf, tokens, now, version],
  );
  const text = contentText(tokens);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const added = parseSearchInput(input);
      setInput('');
      apply(addTokens(tokens, added));
    } else if (e.key === 'Backspace' && !input && tokens.length > 0) {
      apply(tokens.slice(0, -1));
    } else if (e.key === 'Escape' && input) {
      setInput('');
    }
  };

  const stop = (): void => {
    buf.stop();
  };

  // The results: what the chips keep, and with text, only the blobs it was found in.
  const { matches, listed } = buf;
  const results = useMemo(
    () => (text && content ? kept.filter((b) => (buf.matches.get(`${b.container}/${b.name}`)?.matches.length ?? 0) > 0) : kept),
    // buf.matches grows in place: `version` says when.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buf, kept, text, content, version],
  );
  const groups = useMemo(() => {
    const byContainer = new Map<string, StorageBlobItem[]>();
    for (const b of results.slice(0, shown)) {
      const list = byContainer.get(b.container) ?? [];
      list.push(b);
      byContainer.set(b.container, list);
    }
    return [...byContainer.entries()];
  }, [results, shown]);
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of results) m.set(b.container, (m.get(b.container) ?? 0) + 1);
    return m;
  }, [results]);
  const skipped = text ? [...matches.values()].filter((m) => m.skippedReason) : [];

  const containerNames = useMemo(() => (containers ?? []).map((c) => c.name), [containers]);
  const counts = useMemo(
    () =>
      allChipCounts(
        buf.listed,
        tokens,
        { in: containerNames, type: TYPE_IDS, modified: AGE_IDS, size: SIZE_IDS },
        classifyBlobKind,
        now,
      ),
    // buf.listed grows in place: `version` says when.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buf, tokens, containerNames, now, version],
  );
  const activeFilters = tokens.filter((t) => t.kind === 'in' || t.kind === 'type' || t.kind === 'modified' || t.kind === 'size' || t.kind === 'meta').length;
  const regexError = parseStorageSearchQuery(listingFilter(tokens, BUDGET)).regexError;
  const listing = scan?.state === 'listing';
  const reading = content?.state === 'reading';

  const statusText = !scan
    ? 'Type a name, a glob (*.json), in:container, modified:24h, size:>1mb, or "text" to look inside, then Enter.'
    : listing
      ? `Listing${scan.current ? ` ${scan.current}` : ''}… ${scan.scanned.toLocaleString()} blobs listed, ${listed.length.toLocaleString()} match the names`
      : [
          `${scan.scanned.toLocaleString()} blobs listed${scan.truncated ? ` (stopped at ${scan.budget.toLocaleString()})` : ''}`,
          `${kept.length.toLocaleString()} kept by the filters`,
          text && content
            ? `${content.checked.toLocaleString()} of ${content.total.toLocaleString()} read for “${text}” (${formatBytes(content.readBytes)})${reading ? '…' : ''} · ${results.length.toLocaleString()} with a match`
            : null,
          scan.state === 'stopped' ? 'stopped' : null,
        ]
          .filter(Boolean)
          .join(' · ');

  return (
    <section className={styles.root} aria-label="Search">
      <div className={styles.top}>
        <div className={styles.boxRow}>
          <div className={styles.box} role="search">
            <Search16Regular />
            {tokens.map((t, i) => (
              <span key={`${t.kind}:${t.value}:${i}`} className={mergeClasses(styles.token, t.kind === 'text' && styles.tokenText, t.kind === 'in' && styles.tokenScope)}>
                {tokenLabel(t)}
                <button type="button" className={styles.tokenX} aria-label={`Remove ${tokenLabel(t)}`} onClick={() => apply(tokens.filter((_, j) => j !== i))}>
                  <Dismiss12Regular />
                </button>
              </span>
            ))}
            <input
              ref={inputRef}
              className={styles.input}
              aria-label="Search the storage account"
              placeholder={tokens.length ? 'Add: in: modified: size: /regex/ or "text"' : 'Search names and paths: *.json, order-, /order-\\d+/, "text" inside'}
              value={input}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
          </div>
          <ToggleButton checked={filtersOpen} icon={<Filter16Regular />} onClick={() => setFiltersOpen((v) => !v)} style={{ minHeight: '40px' }}>
            Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}
          </ToggleButton>
          {listing || reading ? (
            <Button icon={<Dismiss16Regular />} style={{ minHeight: '40px' }} onClick={stop}>
              Stop
            </Button>
          ) : (
            <Button appearance="primary" style={{ minHeight: '40px' }} onClick={() => {
              const added = parseSearchInput(input);
              setInput('');
              const next = addTokens(tokens, added);
              setTokens(next);
              startListing(next);
            }}>
              Search
            </Button>
          )}
        </div>

        {filtersOpen && (
          <div className={styles.filters}>
            <div className={styles.facet}>
              <span className={styles.facetLabel}>Container</span>
              {containerNames.slice(0, 12).map((c) => (
                <ToggleButton key={c} size="small" shape="circular" checked={hasToken(tokens, 'in', c)} onClick={() => apply(toggleToken(tokens, { kind: 'in', value: c }))}>
                  {c}
                  {scan && <span className={styles.chipCount}>{counts.in[c] ?? 0}</span>}
                </ToggleButton>
              ))}
            </div>
            <div className={styles.facet}>
              <span className={styles.facetLabel}>Type</span>
              {TYPES.map((t) => (
                <ToggleButton key={t.id} size="small" shape="circular" checked={hasToken(tokens, 'type', t.id)} onClick={() => apply(toggleToken(tokens, { kind: 'type', value: t.id }))}>
                  {t.label}
                  {scan && <span className={styles.chipCount}>{counts.type[t.id] ?? 0}</span>}
                </ToggleButton>
              ))}
            </div>
            <div className={styles.facet}>
              <span className={styles.facetLabel}>Modified</span>
              {AGES.map((a) => (
                <ToggleButton key={a.id} size="small" shape="circular" checked={hasToken(tokens, 'modified', a.id)} onClick={() => apply(toggleToken(tokens, { kind: 'modified', value: a.id }))}>
                  {a.label}
                  {scan && <span className={styles.chipCount}>{counts.modified[a.id] ?? 0}</span>}
                </ToggleButton>
              ))}
            </div>
            <div className={styles.facet}>
              <span className={styles.facetLabel}>Size</span>
              {SIZES.map((s) => (
                <ToggleButton key={s.id} size="small" shape="circular" checked={hasToken(tokens, 'size', s.id)} onClick={() => apply(toggleToken(tokens, { kind: 'size', value: s.id }))}>
                  {s.label}
                  {scan && <span className={styles.chipCount}>{counts.size[s.id] ?? 0}</span>}
                </ToggleButton>
              ))}
            </div>
            <div className={styles.facet}>
              <span className={styles.facetLabel}>Metadata</span>
              <Input
                size="small"
                className={styles.metaInput}
                placeholder="key=value, then Enter"
                aria-label="Metadata to look for"
                value={metaInput}
                onChange={(_, d) => setMetaInput(d.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && /^[^=\s]+=\S*$/.test(metaInput.trim())) {
                    apply(addTokens(tokens, [{ kind: 'meta', value: metaInput.trim() }]));
                    setMetaInput('');
                  }
                }}
              />
              {activeFilters > 0 && (
                <Button size="small" appearance="subtle" onClick={() => apply(tokens.filter((t) => t.kind === 'name' || t.kind === 'text'))}>
                  Clear the filters
                </Button>
              )}
            </div>
            <p className={styles.note}>Each chip is a part of the search: it shows in the box, and the box’s parts light the chips. Counts come from what was listed.</p>
          </div>
        )}

        {regexError ? (
          <p className={styles.note} style={{ color: 'var(--colorPaletteRedForeground1)' }}>
            {regexError}
          </p>
        ) : (
          <div className={styles.status} role="status">
            <span className={styles.grow}>
              <span className={styles.note}>{statusText}</span>
            </span>
            {scan?.truncated && !listing && (
              <Button size="small" onClick={() => startListing(tokens, BUDGET_MORE)} disabled={scan.budget >= BUDGET_MORE}>
                List further (up to {BUDGET_MORE.toLocaleString()})
              </Button>
            )}
          </div>
        )}
        {(listing || reading) && <ProgressBar thickness="medium" value={listing ? undefined : content && content.total ? content.checked / content.total : undefined} />}
      </div>

      <div className={styles.results}>
        {scan?.state === 'failed' && scan.error ? (
          <LoadError error={scan.error} title="Couldn’t search the storage account" size="section" onRetry={() => startListing(tokens, scan.budget)} />
        ) : content?.state === 'failed' && content.error ? (
          <LoadError error={content.error} title="Couldn’t search inside the blobs" size="section" />
        ) : (
          <>
            {groups.map(([container, blobs]) => (
              <div key={container}>
                <div className={styles.groupHead}>
                  <Folder16Regular />
                  {container}
                  <span className={styles.groupCount}>{totals.get(container)?.toLocaleString()}</span>
                </div>
                {blobs.map((b) => {
                  const found = matches.get(`${b.container}/${b.name}`);
                  const slash = b.name.lastIndexOf('/');
                  const isOpen = openBlob?.container === b.container && openBlob.name === b.name;
                  return (
                    <button
                      key={b.name}
                      type="button"
                      className={mergeClasses(styles.hit, isOpen && styles.hitOpen)}
                      onClick={() => onOpenBlob(b.container, b.name, found?.matches.map((m) => m.line))}
                    >
                      <span className={styles.path} title={`${b.container}/${b.name}`}>
                        {b.name.slice(0, slash + 1)}
                        <span className={styles.pathName}>{b.name.slice(slash + 1)}</span>
                      </span>
                      <span className={styles.num}>{formatBytes(b.size)}</span>
                      <span className={styles.num}>{when(b.lastModified)}</span>
                      {text && found?.matches[0] && (
                        <span className={styles.line}>
                          L{found.matches[0].line}{' '}
                          <MatchLine text={found.matches[0].preview} query={text} />
                          {found.matches.length > 1 ? `  (+${found.matches.length - 1})` : ''}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
            {(listing || reading) && (
              <Skeleton aria-label="Searching">
                {[62, 48, 56].map((w, i) => (
                  <div key={i} className={styles.skelHit}>
                    <SkeletonItem shape="rectangle" size={16} style={{ width: `${w}%` }} />
                    <SkeletonItem shape="rectangle" size={12} style={{ width: `${w - 14}%` }} />
                  </div>
                ))}
              </Skeleton>
            )}
            {results.length > shown && (
              <div className={styles.more}>
                <Button onClick={() => setShown((n) => n + SHOWN)}>Show {Math.min(SHOWN, results.length - shown)} more</Button>
              </div>
            )}
            {scan && !listing && !reading && results.length === 0 && (
              <div className={styles.empty}>
                <p className={styles.emptyTitle}>No blob matches</p>
                <span>{activeFilters > 0 ? 'Remove a filter, or search in every container.' : 'Try another name, or a glob like *.json.'}</span>
                {activeFilters > 0 && <Button onClick={() => apply(tokens.filter((t) => t.kind === 'name' || t.kind === 'text'))}>Clear the filters</Button>}
              </div>
            )}
            {skipped.length > 0 && !reading && (
              <p className={styles.note} style={{ padding: '8px' }}>
                Not searched inside: {skipped.filter((m) => m.skippedReason === 'too_large').length} too large, {skipped.filter((m) => m.skippedReason === 'binary').length} not text,{' '}
                {skipped.filter((m) => m.skippedReason === 'unreadable').length} unreadable, {skipped.filter((m) => m.skippedReason === 'slow_regex').length} where the expression took too long.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
