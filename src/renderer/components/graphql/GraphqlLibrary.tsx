// What a GraphQL connection keeps (design canvas « Ridestack — Module GraphQL », lot ②): the
// history of 30 days (14A: without the answers unless the connection keeps them), the journal of
// changes (10A: 30 days, encrypted, each line's rule, reason and what the API answered; Export), the
// values of {{vName}} (19A: never a secret) and the twins of the API (19A: a connection per
// environment, declared here, suggested when the names look alike).
import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Spinner,
  Switch,
  Tooltip,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Add12Regular, Delete16Regular, Dismiss12Regular } from '@fluentui/react-icons';
import type { GraphqlHistoryEntry, GraphqlJournalEntry, GraphqlLibrary, GraphqlTabRules, SavedConnection } from '../../../shared/types';
import { isValueName } from '../../../shared/gqlTwins';
import { useErrors } from '../../hooks/useErrors';
import { useSaveFile } from '../../hooks/useSaveFile';
import type { GraphqlApi } from './useGraphql';

const useStyles = makeStyles({
  surface: { width: '880px', maxWidth: 'calc(100vw - 48px)' },
  list: { display: 'flex', flexDirection: 'column', maxHeight: '60vh', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  item: { display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr) auto', gap: '4px 12px', alignItems: 'start', padding: '8px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, fontSize: tokens.fontSizeBase200 },
  when: { color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  main: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  mono: { fontFamily: tokens.fontFamilyMonospace, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  head: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', flexWrap: 'wrap' },
  spacer: { flex: 1 },
  empty: { padding: '18px', color: tokens.colorNeutralForeground3, textAlign: 'center' },
  values: { display: 'grid', gridTemplateColumns: '200px minmax(0, 1fr) auto', gap: '6px 10px', alignItems: 'center' },
  bad: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  twin: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
});

const when = (at: number): string => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const VERDICT = { complete: 'success', partial: 'warning', failed: 'danger' } as const;
const firstLine = (q: string): string => q.replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);

export function HistoryDialog({ open, library, onClose, onOpen, onClear, onKeepAnswers }: { open: boolean; library: GraphqlLibrary | null; onClose: () => void; onOpen: (h: GraphqlHistoryEntry) => void; onClear: () => void; onKeepAnswers: (on: boolean) => void }) {
  const styles = useStyles();
  const list = library?.history ?? [];
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>History</DialogTitle>
          <DialogContent>
            <div className={styles.head}>
              <span className={styles.muted}>Every run of this connection, 30 days, encrypted on this computer.</span>
              <span className={styles.spacer} />
              <Tooltip content="The answers too, cut at 256 KB: they may hold the API’s data." relationship="description">
                <Switch checked={library?.keepAnswers ?? false} label="Keep the answers" onChange={(_, d) => onKeepAnswers(d.checked)} />
              </Tooltip>
              <Button size="small" icon={<Delete16Regular />} disabled={!list.length} onClick={onClear}>
                Clear
              </Button>
            </div>
            {!library ? (
              <Spinner size="tiny" />
            ) : list.length === 0 ? (
              <div className={styles.empty}>Nothing run yet.</div>
            ) : (
              <div className={styles.list} role="list">
                {list.map((h) => (
                  <div key={h.id} className={styles.item} role="listitem">
                    <span className={styles.when}>{when(h.at)}</span>
                    <span className={styles.main}>
                      <span>
                        <b>{h.operationName ?? '(anonymous)'}</b> <span className={styles.muted}>{h.kind}</span>{' '}
                        {h.verdict && (
                          <Badge size="small" appearance="tint" color={VERDICT[h.verdict]}>
                            {h.verdict}
                          </Badge>
                        )}{' '}
                        {h.status !== undefined && <span className={styles.muted}>HTTP {h.status}</span>} {h.ms !== undefined && <span className={styles.muted}>· {h.ms} ms</span>}
                        {h.on && <span className={styles.muted}> · on {h.on}</span>}
                        {h.answer !== undefined && <span className={styles.muted}> · answer kept</span>}
                      </span>
                      <span className={styles.mono}>{firstLine(h.query)}</span>
                      {h.error && <span className={styles.bad}>{h.error}</span>}
                    </span>
                    <Button size="small" onClick={() => onOpen(h)}>
                      Open
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function JournalDialog({ open, api, name, onClose, onOpen }: { open: boolean; api: GraphqlApi; name: string; onClose: () => void; onOpen: (e: GraphqlJournalEntry) => void }) {
  const styles = useStyles();
  const { report } = useErrors();
  const saveFile = useSaveFile();
  const [entries, setEntries] = useState<GraphqlJournalEntry[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api.gqlJournal().then(
      (e) => live && setEntries(e),
      (err: unknown) => live && report(err, { source: 'graphql', message: 'Couldn’t read the journal', toast: { title: 'Couldn’t read the journal' } }),
    );
    return () => {
      live = false;
    };
  }, [open, api, report]);
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Journal of {name}</DialogTitle>
          <DialogContent>
            <div className={styles.head}>
              <span className={styles.muted}>Every change sent from this connection: 30 days, encrypted on this computer. No undo: GraphQL has none.</span>
              <span className={styles.spacer} />
              <Button size="small" disabled={!entries?.length} onClick={() => entries && void saveFile(`${name.replace(/[^\w-]+/g, '_')}-journal.json`, JSON.stringify(entries, null, 2), 'the journal')}>
                Export
              </Button>
            </div>
            {!entries ? (
              <Spinner size="tiny" />
            ) : entries.length === 0 ? (
              <div className={styles.empty}>No change sent from this connection yet.</div>
            ) : (
              <div className={styles.list} role="list">
                {entries.map((e) => (
                  <div key={e.id} className={styles.item} role="listitem">
                    <span className={styles.when}>
                      #{e.number} · {when(e.at)}
                    </span>
                    <span className={styles.main}>
                      <span>
                        <b>{e.fields.join(', ') || e.operationName || '(anonymous)'}</b>{' '}
                        {e.rehearsal ? (
                          <Badge size="small" appearance="tint" color="brand">
                            rehearsal
                          </Badge>
                        ) : (
                          e.verdict && (
                            <Badge size="small" appearance="tint" color={VERDICT[e.verdict]}>
                              {e.verdict}
                            </Badge>
                          )
                        )}{' '}
                        <span className={styles.muted}>
                          {e.environment ?? 'no environment'} · {e.how}
                          {e.rehearsed ? ` · rehearsed on ${e.rehearsed.connection}` : ''}
                        </span>
                      </span>
                      {e.reason && <span>Reason: « {e.reason} »</span>}
                      <span className={styles.mono} title={e.outcome}>
                        {e.outcome}
                      </span>
                    </span>
                    <Button size="small" onClick={() => onOpen(e)}>
                      Open
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function ValuesDialog({ open, library, onClose, onSave }: { open: boolean; library: GraphqlLibrary | null; onClose: () => void; onSave: (values: Record<string, string>) => Promise<void> }) {
  const styles = useStyles();
  const [rows, setRows] = useState<{ name: string; value: string }[]>([]);
  const [opened, setOpened] = useState(false);
  if (open !== opened) {
    setOpened(open);
    if (open) setRows(Object.entries(library?.values ?? {}).map(([name, value]) => ({ name, value })));
  }
  const bad = rows.filter((r) => r.name.trim() && !isValueName(r.name.trim()));
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Values of this connection</DialogTitle>
          <DialogContent>
            <p className={styles.muted}>
              Write {'{{vTenant}}'} in the variables: Ridestack fills in this connection’s value at each send, so the same operation runs on each twin with its own. Never a secret: tokens and keys stay in the connection, sealed by Windows.
            </p>
            <div className={styles.values}>
              {rows.map((r, i) => (
                <span key={i} style={{ display: 'contents' }}>
                  <Input value={r.name} placeholder="vTenant" onChange={(_, d) => setRows((x) => x.map((y, j) => (j === i ? { ...y, name: d.value } : y)))} />
                  <Input value={r.value} placeholder="contoso-eu" onChange={(_, d) => setRows((x) => x.map((y, j) => (j === i ? { ...y, value: d.value } : y)))} />
                  <Button size="small" appearance="subtle" icon={<Dismiss12Regular />} aria-label="Take it out" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} />
                </span>
              ))}
            </div>
            <Button size="small" appearance="subtle" icon={<Add12Regular />} onClick={() => setRows((x) => [...x, { name: '', value: '' }])}>
              Add a value
            </Button>
            {bad.length > 0 && <div className={styles.bad}>A value’s name is v then a capital: vTenant, vRegion.</div>}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              appearance="primary"
              disabled={bad.length > 0}
              onClick={() => void onSave(Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]))).then(onClose)}
            >
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function TwinsDialog({ open, tab, connections, onClose, onSave }: { open: boolean; tab: GraphqlTabRules | null; connections: SavedConnection[]; onClose: () => void; onSave: (ids: string[]) => Promise<void> }) {
  const styles = useStyles();
  const others = useMemo(() => connections.filter((c) => c.broker === 'graphql' && c.id !== tab?.savedId), [connections, tab]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState(false);
  if (open !== opened) {
    setOpened(open);
    if (open) setPicked(new Set((tab?.twins ?? []).map((t) => t.savedId)));
  }
  const suggested = new Set((tab?.twins ?? []).filter((t) => t.suggested).map((t) => t.savedId));
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Twins of {tab?.label ?? 'this API'}</DialogTitle>
          <DialogContent>
            <p className={styles.muted}>
              The same API on another environment, each with its own address, token and rules. Run on ▾ sends the same operation there, under that connection’s rules; nothing switches every tab at once.
            </p>
            <div className={styles.list}>
              {others.length === 0 && <div className={styles.empty}>No other GraphQL connection is saved.</div>}
              {others.map((c) => (
                <label key={c.id} className={styles.twin}>
                  <Checkbox
                    checked={picked.has(c.id)}
                    onChange={(_, d) =>
                      setPicked((s) => {
                        const n = new Set(s);
                        if (d.checked) n.add(c.id);
                        else n.delete(c.id);
                        return n;
                      })
                    }
                  />
                  <span>
                    <b>{c.label}</b> <span className={styles.muted}>{c.endpoint}</span>
                  </span>
                  {suggested.has(c.id) && (
                    <Badge size="small" appearance="tint" color="brand">
                      looks like a twin
                    </Badge>
                  )}
                </label>
              ))}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" onClick={() => void onSave([...picked]).then(onClose)}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
