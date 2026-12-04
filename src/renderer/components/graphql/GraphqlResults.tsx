// The answer at the counter (decision 9A): the verdict, HTTP and GraphQL apart (200 with errors is
// Partial, never a misleading green), each error pinned to its path (the tree) and its line (the
// text), then Table (a Relay connection's nodes as rows), Tree, Raw (exact: big numbers keep every
// digit), Headers and Timing; Load all pages with its budget, Export CSV and JSON.
// Lot ③: an answer in parts (@defer, @stream) shows as it arrives, and Arrivals says what each part
// brought and when; Timing gives the trace's id (Copy, Open the trace, 21A) and the resolvers'
// cascade when the server tells their time, the slowest first; APQ, a trusted document and the
// files sent are said in the verdict's line.
import { memo, useMemo, useState } from 'react';
import { Badge, Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Tab, TabList, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowDownload16Regular, ArrowRepeatAll16Regular, Copy16Regular, Open16Regular, Stop16Regular } from '@fluentui/react-icons';
import type { GraphqlRunResult } from '../../../shared/types';
import type { JsonNode, JsonPathStep } from '../../../shared/jsonText';
import { defaultResultView, type PagingPlan, type ResultTable, type VerdictInfo } from '../../../shared/gqlResult';
import { serverCostOf, serverCostWords } from '../../../shared/gqlCost';
import { arrivalText, mergeIncremental } from '../../../shared/gqlIncremental';
import { cascadeSummary, resolverCascade, shortTraceId } from '../../../shared/gqlTrace';
import { gatewayPlanText, type GatewayPlan } from '../../../shared/gqlNetwork';
import { JsonTree } from '../storage/JsonTree';
import { RawCode } from '../CodeView';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%', backgroundColor: tokens.colorNeutralBackground1 },
  verdict: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '6px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  title: { fontWeight: tokens.fontWeightSemibold },
  detail: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 200px' },
  tools: { display: 'flex', gap: '4px', alignItems: 'center', marginLeft: 'auto' },
  errors: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '4px 12px 6px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, maxHeight: '120px', overflowY: 'auto' },
  error: { display: 'flex', alignItems: 'baseline', gap: '8px', fontSize: tokens.fontSizeBase200 },
  errMsg: { color: tokens.colorPaletteRedForeground1, overflowWrap: 'anywhere' },
  tabs: { padding: '0 6px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  body: { flex: 1, minHeight: 0, overflow: 'auto', padding: '8px 12px' },
  table: { borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200, fontFamily: tokens.fontFamilyMonospace },
  th: { position: 'sticky', top: '-8px', textAlign: 'left', padding: '4px 10px', backgroundColor: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap', resize: 'horizontal', overflow: 'hidden' },
  td: { padding: '3px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, whiteSpace: 'nowrap', maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis' },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  null: { color: tokens.colorNeutralForeground4, fontStyle: 'italic' },
  rowNum: { color: tokens.colorNeutralForeground4, textAlign: 'right' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  kv: { display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '3px 14px', fontSize: tokens.fontSizeBase200, margin: '0 0 14px' },
  k: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace },
  v: { fontFamily: tokens.fontFamilyMonospace, overflowWrap: 'anywhere', margin: 0 },
  h: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, margin: '4px 0 6px' },
  bar: { height: '10px', borderRadius: '3px', backgroundColor: tokens.colorBrandBackground, minWidth: '2px' },
  timing: { display: 'grid', gridTemplateColumns: '160px minmax(0, 1fr) 80px', gap: '6px 10px', alignItems: 'center', fontSize: tokens.fontSizeBase200, maxWidth: '720px' },
  empty: { padding: '18px', color: tokens.colorNeutralForeground3 },
  receipt: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, backgroundColor: tokens.colorNeutralBackground2 },
  stamp: {
    padding: '4px 10px',
    border: `2px solid ${tokens.colorPaletteGreenForeground1}`,
    borderRadius: '6px',
    color: tokens.colorPaletteGreenForeground1,
    fontWeight: tokens.fontWeightBold,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    fontSize: '12px',
    transform: 'rotate(-4deg)',
    whiteSpace: 'nowrap',
    '@media (prefers-reduced-motion: reduce)': { transform: 'none' },
  },
  stampDry: { ...shorthands.borderStyle('dashed'), ...shorthands.borderColor(tokens.colorBrandForeground1), color: tokens.colorBrandForeground1 },
  stampFail: { ...shorthands.borderColor(tokens.colorPaletteRedForeground1), color: tokens.colorPaletteRedForeground1 },
  rcptText: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 320px', minWidth: 0, fontSize: tokens.fontSizeBase200 },
  cost: { display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
});

/** The receipt as text (Copy as text): what was done, where, what the API answered, the journal's line. */
export function receiptText(result: ShownResult): string {
  const r = result.run.receipt;
  if (!r) return '';
  return [
    `${stampOf(result)} · ${r.connection}${r.environment ? ` (${r.environment})` : ''}`,
    `${result.verdict.title}: ${result.verdict.detail}`,
    `Rule: ${r.how}${r.reason ? ` · reason: ${r.reason}` : ''}${r.rehearsed ? ` · rehearsed on ${r.rehearsed.connection} at ${new Date(r.rehearsed.at).toLocaleTimeString()}` : ''}`,
    r.journal ? `Journal entry ${r.journal.number}, kept 30 days, encrypted on this computer. No undo: GraphQL has none.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function stampOf(result: ShownResult): string {
  const r = result.run.receipt!;
  const where = r.environment ?? r.connection;
  return r.stamp === 'rehearsed' ? `Rehearsed on ${where}` : r.stamp === 'failed' || result.verdict.verdict === 'failed' ? `Failed on ${where}` : `Done on ${where}`;
}

export type ResultView = 'table' | 'tree' | 'raw' | 'headers' | 'timing' | 'arrivals' | 'plan';

export interface ShownResult {
  run: GraphqlRunResult;
  /** The answer's text: one page, or the pages merged. */
  text: string;
  root: JsonNode | null;
  verdict: VerdictInfo;
  table: ResultTable | null;
  plan: PagingPlan | null;
  /** Pages read by Load all pages (1 for a plain run). */
  pages: number;
  objects: number;
  /** Parts are still coming (@defer, @stream). */
  receiving?: boolean;
}

interface Props {
  result: ShownResult | null;
  running: boolean;
  paging: { page: number; objects: number; budget: number } | null;
  onLoadAll: () => void;
  onStopPages: () => void;
  onRevealLine: (line: number, column: number) => void;
  onExport: (kind: 'csv' | 'json' | 'answer') => void;
  onCopy: (text: string, what: string) => void;
  /** Open the trace in the connection's tool (21A). */
  onOpenTrace: (trace: { traceId: string; spanId: string }) => void;
  /** Lot ④ (20A): a federated gateway's plan of this answer; the Map's network draws it. */
  gateway?: GatewayPlan | null;
  onShowGateway?: () => void;
}

const VERDICT_COLOR = { complete: 'success', partial: 'warning', failed: 'danger' } as const;

export const GraphqlResults = memo(function GraphqlResults({ result, running, paging, onLoadAll, onStopPages, onRevealLine, onExport, onCopy, onOpenTrace, gateway, onShowGateway }: Props) {
  const styles = useStyles();
  const [view, setView] = useState<ResultView>('table');
  const [picked, setPicked] = useState<JsonPathStep[]>([]);
  // A new answer opens where it reads best: Table for a list, Tree for an object (Raw when it isn't JSON);
  // the same one merged page by page stays where it is.
  const exchangeId = result?.run.exchangeId;
  const [shownId, setShownId] = useState(exchangeId);
  if (result && exchangeId !== shownId) {
    setShownId(exchangeId);
    setPicked([]);
    setView((v) => (v === 'headers' || v === 'timing' || (v === 'arrivals' && result.run.parts?.length) || (v === 'plan' && gateway) ? v : !result.root ? 'raw' : defaultResultView(result.table)));
  }
  const parts = result?.run.parts;
  const arrivals = useMemo(() => (parts?.length ? mergeIncremental(parts).arrivals : null), [parts]);

  const tableRows = useMemo(() => result?.table?.rows.slice(0, 5000) ?? [], [result?.table]);

  if (!result) {
    return (
      <div className={styles.root}>
        <div className={styles.empty}>{running ? <Spinner size="tiny" label="Waiting for the answer…" /> : 'Run the operation (Ctrl Enter): its answer shows here.'}</div>
      </div>
    );
  }
  const { verdict, table, plan } = result;
  const canPage = plan?.ok === true && !paging;
  const receipt = result.run.receipt;
  let cost: ReturnType<typeof serverCostOf> = null;
  try {
    cost = serverCostOf(JSON.parse(result.run.text) as unknown, result.run.headers);
  } catch {
    cost = serverCostOf(null, result.run.headers);
  }

  return (
    <div className={styles.root}>
      <div className={styles.verdict}>
        <Badge appearance="filled" color={VERDICT_COLOR[verdict.verdict]}>
          {verdict.title}
        </Badge>
        <Badge appearance="outline" color={verdict.httpOk ? 'informative' : 'danger'}>
          HTTP {result.run.status}
        </Badge>
        {result.run.on && (
          <Badge appearance="tint" color="brand">
            on {result.run.on.connection}
            {result.run.on.environment ? ` · ${result.run.on.environment}` : ''}
          </Badge>
        )}
        {result.receiving && (
          <Badge appearance="tint" color="warning">
            receiving · {result.run.parts?.length ?? 0} part{result.run.parts?.length === 1 ? '' : 's'}
          </Badge>
        )}
        {!result.receiving && result.run.parts && result.run.parts.length > 1 && (
          <Badge appearance="tint" color="brand">
            {result.run.parts.length} parts
          </Badge>
        )}
        {result.run.persisted && (
          <Tooltip
            content={
              result.run.persisted.mode === 'apq'
                ? result.run.persisted.textAfter
                  ? 'APQ: the hash went first; the server didn’t know it yet, so the text followed (PersistedQueryNotFound).'
                  : 'APQ: only the hash went; the server knew the operation.'
                : `A trusted document of the manifest, sent by its id ${result.run.persisted.id ?? ''}.`
            }
            relationship="description"
          >
            <Badge appearance="outline" color="informative">
              {result.run.persisted.mode === 'apq' ? (result.run.persisted.textAfter ? 'APQ · hash, then text' : 'APQ · hash') : `Trusted · ${result.run.persisted.name ?? 'by id'}`}
            </Badge>
          </Tooltip>
        )}
        {result.run.uploads && result.run.uploads.length > 0 && (
          <Badge appearance="outline" color="informative">
            {result.run.uploads.length} file{result.run.uploads.length === 1 ? '' : 's'} sent
          </Badge>
        )}
        <span className={styles.detail} title={verdict.detail}>
          {verdict.detail}
          {result.pages > 1 ? ` · ${result.pages} pages, ${result.objects.toLocaleString()} objects` : ''}
          {result.run.truncated ? ' · the answer was cut at 20 MB' : ''}
        </span>
        <span className={styles.tools}>
          {running && <Spinner size="tiny" />}
          {paging ? (
            <>
              <span className={styles.muted}>
                Page {paging.page} · {paging.objects.toLocaleString()} / {paging.budget.toLocaleString()} objects
              </span>
              <Button size="small" icon={<Stop16Regular />} onClick={onStopPages}>
                Stop
              </Button>
            </>
          ) : (
            <Tooltip content={plan?.ok ? `Reads the next pages of ${plan.connection.keys.join('.')} with $${plan.variable}, up to 1,000 objects.` : (plan?.reason ?? 'No Relay connection to page.')} relationship="description">
              <Button size="small" appearance="subtle" icon={<ArrowRepeatAll16Regular />} disabled={!canPage} onClick={onLoadAll}>
                Load all pages
              </Button>
            </Tooltip>
          )}
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />}>
                Export
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem disabled={!table} onClick={() => onExport('csv')}>
                  The table as CSV
                </MenuItem>
                <MenuItem disabled={!table} onClick={() => onExport('json')}>
                  The table as JSON
                </MenuItem>
                <MenuItem onClick={() => onExport('answer')}>The answer as received (.json)</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
          <Tooltip content="Copy the answer" relationship="label">
            <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => onCopy(result.text, 'the answer')} />
          </Tooltip>
        </span>
      </div>
      {receipt && (
        <div className={styles.receipt} role="status">
          <span className={mergeClasses(styles.stamp, receipt.stamp === 'rehearsed' && styles.stampDry, (receipt.stamp === 'failed' || verdict.verdict === 'failed') && styles.stampFail)}>{stampOf(result)}</span>
          <span className={styles.rcptText}>
            <b>
              {verdict.verdict === 'failed' ? 'The API refused it' : receipt.stamp === 'rehearsed' ? `It works on ${receipt.connection}` : `${receipt.connection} took it`} · {verdict.detail}
            </b>
            <span className={styles.muted}>
              {receipt.stamp === 'rehearsed'
                ? 'Same operation, an object of DEV: it proves the shape, your rights and the userErrors path, not PROD’s data. Now type the name and run it on PROD.'
                : 'Read back from the API’s answer, not assumed.'}
              {receipt.rehearsed && receipt.stamp !== 'rehearsed' ? ` Rehearsed on ${receipt.rehearsed.connection} first.` : ''}
            </span>
            <span>
              {receipt.journal ? `Journal of ${receipt.connection} · entry ${receipt.journal.number} · kept 30 days, encrypted` : ''} · rule: {receipt.how}
              {receipt.reason ? ` · reason: “${receipt.reason}”` : ''} · no undo: GraphQL has none.
            </span>
          </span>
          <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => onCopy(receiptText(result), 'the receipt')}>
            Copy as text
          </Button>
        </div>
      )}
      {cost && (
        <div className={styles.cost} title={`Read from ${cost.source.join(', ')}`}>
          <b>Cost</b> {serverCostWords(cost) || 'announced'}
          <span className={styles.muted}>· from {cost.source.join(', ')}</span>
        </div>
      )}
      {verdict.errors.length > 0 && (
        <div className={styles.errors} role="list" aria-label="Errors">
          {verdict.errors.map((e, i) => (
            <div key={i} className={styles.error} role="listitem">
              <span className={styles.errMsg}>{e.message}</span>
              {e.code && (
                <Badge appearance="tint" color="danger" size="small">
                  {e.code}
                </Badge>
              )}
              {e.path && (
                <Button
                  size="small"
                  appearance="transparent"
                  onClick={() => {
                    setPicked(['data', ...e.path!]);
                    setView('tree');
                  }}
                >
                  {e.path.join('.')}
                </Button>
              )}
              {e.locations?.map((l, j) => (
                <Button key={j} size="small" appearance="transparent" onClick={() => onRevealLine(l.line, l.column)}>
                  line {l.line}
                </Button>
              ))}
            </div>
          ))}
        </div>
      )}
      <TabList className={styles.tabs} size="small" selectedValue={view} onTabSelect={(_, d) => setView(d.value as ResultView)}>
        <Tab value="table" disabled={!table}>
          Table{table ? ` ${table.rows.length.toLocaleString()}` : ''}
        </Tab>
        <Tab value="tree" disabled={!result.root}>
          Tree
        </Tab>
        <Tab value="raw">Raw</Tab>
        <Tab value="headers">Headers</Tab>
        <Tab value="timing">Timing</Tab>
        {arrivals && <Tab value="arrivals">Arrivals {arrivals.length}</Tab>}
        {gateway && <Tab value="plan">Plan · {gateway.subgraphs.length} subgraphs</Tab>}
      </TabList>
      <div className={styles.body}>
        {view === 'table' && table && (
          <>
            <div className={styles.muted} style={{ marginBottom: '6px' }}>
              {table.label}
              {table.connection ? ' · a Relay connection, one row per node' : ''}
              {table.rows.length > tableRows.length ? ` · the first ${tableRows.length.toLocaleString()} rows drawn` : ''}
            </div>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.th}>#</th>
                  {table.columns.map((c) => (
                    <th key={c.name} className={styles.th}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row, i) => (
                  <tr key={i}>
                    <td className={mergeClasses(styles.td, styles.rowNum)}>{i + 1}</td>
                    {row.map((cell, j) => (
                      <td key={j} className={mergeClasses(styles.td, table.columns[j].type === 'numeric' && styles.num, cell === null && styles.null)} title={cell === null ? 'null' : String(cell)}>
                        {cell === null ? 'null' : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {view === 'tree' && result.root && (
          <JsonTree root={result.root} text={result.text} onCopy={onCopy} selection={{ path: picked, onPick: (p) => setPicked(p) }} />
        )}
        {view === 'raw' && <RawCode text={result.text} needle="" />}
        {view === 'headers' && (
          <>
            <h4 className={styles.h}>Response · HTTP {result.run.status} {result.run.statusText}</h4>
            <dl className={styles.kv}>
              {result.run.headers.map(([k, v], i) => (
                <FragmentKv key={i} k={k} v={v} />
              ))}
            </dl>
            <h4 className={styles.h}>Request · the token and secret headers masked</h4>
            <dl className={styles.kv}>
              {result.run.requestHeaders.map(([k, v], i) => (
                <FragmentKv key={i} k={k} v={v} />
              ))}
            </dl>
            {result.run.uploads && result.run.uploads.length > 0 && (
              <>
                <h4 className={styles.h}>Files · multipart/form-data</h4>
                <dl className={styles.kv}>
                  {result.run.uploads.map((u, i) => (
                    <FragmentKv key={i} k={u.path} v={`${u.name} · ${u.bytes.toLocaleString()} bytes`} />
                  ))}
                </dl>
              </>
            )}
          </>
        )}
        {view === 'timing' && <Timing run={result.run} text={result.text} onCopy={onCopy} onOpenTrace={onOpenTrace} />}
        {view === 'plan' && gateway && (
          <>
            <p className={styles.muted}>
              The gateway’s own plan of this answer ({gateway.format === 'apollo' ? 'Apollo Router' : 'Fusion'}): which subgraph was called, in which order.{' '}
              {onShowGateway && (
                <Button size="small" appearance="transparent" onClick={onShowGateway}>
                  Show it on the map
                </Button>
              )}
            </p>
            <RawCode text={gateway.text ? `${gatewayPlanText(gateway)}\n\n${gateway.text}` : gatewayPlanText(gateway)} needle="" />
          </>
        )}
        {view === 'arrivals' && arrivals && (
          <>
            <p className={styles.muted}>Each part as it arrived, after the request left: what came late, and when.</p>
            <div className={styles.timing}>
              {arrivals.map((a) => (
                <FragmentTiming key={a.index} name={`${a.index + 1}. ${arrivalText(a)}${a.errors ? ` · ${a.errors} error${a.errors === 1 ? '' : 's'}` : ''}`} ms={Math.max(1, a.ms - (a.index > 0 ? (arrivals[a.index - 1]?.ms ?? 0) : 0))} from={a.index > 0 ? (arrivals[a.index - 1]?.ms ?? 0) : 0} total={Math.max(1, arrivals[arrivals.length - 1].ms)} label={`+${a.ms.toLocaleString()} ms`} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
});

function FragmentKv({ k, v }: { k: string; v: string }) {
  const styles = useStyles();
  return (
    <>
      <dt className={styles.k}>{k}</dt>
      <dd className={styles.v}>{v}</dd>
    </>
  );
}

function Timing({ run, text, onCopy, onOpenTrace }: { run: GraphqlRunResult; text: string; onCopy: (t: string, w: string) => void; onOpenTrace: (t: { traceId: string; spanId: string }) => void }) {
  const styles = useStyles();
  const cascade = useMemo(() => {
    let answer: unknown = null;
    try {
      answer = JSON.parse(text) as unknown;
    } catch {
      answer = null;
    }
    return resolverCascade(answer, run.timing.serverTiming);
  }, [text, run.timing.serverTiming]);
  const total = Math.max(1, run.timing.totalMs);
  const rows: { name: string; ms: number; from?: number }[] = [
    { name: 'Until the headers', ms: run.timing.headersMs, from: 0 },
    { name: 'The body', ms: Math.max(0, run.timing.totalMs - run.timing.headersMs), from: run.timing.headersMs },
    { name: 'In all', ms: run.timing.totalMs, from: 0 },
  ];
  return (
    <>
      <div className={styles.timing}>
        {rows.map((r) => (
          <FragmentTiming key={r.name} name={r.name} ms={r.ms} from={r.from ?? 0} total={total} />
        ))}
      </div>
      <p className={styles.muted}>
        {run.bytes.toLocaleString()} bytes · sent {new Date(run.timing.startedAt).toLocaleTimeString()}
      </p>
      {run.trace && (
        <p className={styles.muted} style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span title={run.trace.traceId}>
            trace <code>{shortTraceId(run.trace.traceId)}</code> (traceparent sent)
          </span>
          <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => onCopy(run.trace!.traceId, 'the trace id')}>
            Copy
          </Button>
          <Button size="small" appearance="subtle" icon={<Open16Regular />} onClick={() => onOpenTrace(run.trace!)}>
            Open the trace
          </Button>
        </p>
      )}
      {cascade?.source === 'apollo-tracing' && (
        <>
          <h4 className={styles.h}>The resolvers, the slowest first · {cascadeSummary(cascade)}</h4>
          <div className={styles.timing}>
            {cascade.rows.slice(0, 40).map((r, i) => (
              <FragmentTiming key={i} name={`${r.field}${r.path ? ` · ${r.path}` : ''}`} ms={r.durMs} from={r.startMs} total={Math.max(1, cascade.totalMs ?? total)} />
            ))}
          </div>
          {cascade.rows.length > 40 || cascade.hidden ? <p className={styles.muted}>The 40 slowest of {(cascade.rows.length + cascade.hidden).toLocaleString()} resolvers.</p> : null}
        </>
      )}
      {run.timing.serverTiming.length > 0 ? (
        <>
          <h4 className={styles.h}>Server-Timing, as the server tells it</h4>
          <div className={styles.timing}>
            {[...run.timing.serverTiming]
              .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))
              .map((s, i) => (
                <FragmentTiming key={i} name={s.desc ? `${s.name} · ${s.desc}` : s.name} ms={s.dur ?? 0} from={0} total={total} />
              ))}
          </div>
        </>
      ) : (
        <p className={styles.muted}>The server sent no Server-Timing: only the total is known.</p>
      )}
    </>
  );
}

function FragmentTiming({ name, ms, from, total, label }: { name: string; ms: number; from: number; total: number; label?: string }) {
  const styles = useStyles();
  return (
    <>
      <span>{name}</span>
      <span style={{ position: 'relative', height: '10px' }}>
        <span className={styles.bar} style={{ position: 'absolute', left: `${(from / total) * 100}%`, width: `${Math.min(100, (ms / total) * 100)}%` }} />
      </span>
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{label ?? `${ms < 10 ? ms.toFixed(1) : Math.round(ms).toLocaleString()} ms`}</span>
    </>
  );
}
