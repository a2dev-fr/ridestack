// The console's Chart tab (decision 11A, lot 3): a chart of the result, suggested by Ridestack
// from its shape, made by an AI assistant through MCP (marked "by" it, with its request and its
// SQL), or changed by hand: the mark, x, y and its aggregate, the series, the filter, the spec
// itself in Ridestack's grammar. Ask Claude sends the request and the spec (never the rows) to
// the connected assistant through MCP sampling, or makes it ready to paste. Pin keeps the read
// and the spec on the connection's board.
import { useMemo, useState } from 'react';
import {
  Button,
  Dropdown,
  Input,
  MessageBar,
  MessageBarBody,
  Option,
  Spinner,
  ToggleButton,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Bookmark16Regular, Braces16Regular, Sparkle16Regular, Table16Regular } from '@fluentui/react-icons';
import type { SqlResultSet } from '../../../shared/types';
import {
  buildChart,
  CHART_AGGREGATES,
  checkSpec,
  measureText,
  parseFilter,
  parseMeasure,
  specText,
  type ChartAggregate,
  type ChartData,
  type ChartMark,
  type SqlChartSpec,
} from '../../../shared/sqlChart';
import { electronAPI } from '../../electronApi';
import { FEATURE_STANDBY } from '../../../shared/features';
import { useMcpState } from '../../hooks/useMcp';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { CodeEditor } from '../CodeEditor';
import { ChartView } from './SqlChart';
import { isSqlCancelled, useSqlTab } from './useSql';

/** The chart of a console's result: its spec and who made it. */
export interface ChartState {
  spec: SqlChartSpec;
  /** Suggested by Ridestack, made by an assistant, changed by an assistant (Ask Claude), or by hand. */
  by: 'ridestack' | 'assistant' | 'assistantChanged' | 'you';
  /** The assistant's name ("Claude Desktop"). */
  client?: string;
  /** The user's request, in the assistant's words. */
  request?: string;
  /** The assistant's chart (its id in main), for its reading and Ask Claude. */
  itemId?: string;
  reading?: string;
  /** The assistant got its aggregates only (a locked connection). */
  aggregatesOnly?: boolean;
}

const useStyles = makeStyles({
  root: { padding: '10px 12px 16px', display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px' },
  group: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  label: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  pick: { minWidth: '110px' },
  agg: { minWidth: '78px' },
  filter: { width: '260px' },
  spacer: { flex: 1 },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground1, minWidth: 0 },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' },
  title: { fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
  by: { display: 'inline-flex', alignItems: 'center', gap: '4px', height: '20px', padding: '0 8px', borderRadius: tokens.borderRadiusCircular, fontSize: tokens.fontSizeBase200, color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  byYou: { color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground3 },
  sub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  asked: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  sql: { margin: 0, padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', whiteSpace: 'pre-wrap', maxHeight: '140px', overflow: 'auto' },
  notes: { margin: 0, paddingLeft: '18px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  spec: { height: '220px', display: 'flex', flexDirection: 'column', gap: '6px' },
  ask: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  askInput: { flex: 1, minWidth: '200px' },
  meta: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, margin: 0 },
  reading: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2, fontSize: tokens.fontSizeBase300, whiteSpace: 'pre-wrap' },
  empty: { padding: '24px 12px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

const MARKS: { id: ChartMark; label: string }[] = [
  { id: 'bar', label: 'Bars' },
  { id: 'line', label: 'Lines' },
  { id: 'area', label: 'Areas' },
  { id: 'point', label: 'Points' },
  { id: 'histogram', label: 'Histogram' },
];

/** Who made the chart, as its chip says. */
export function byText(c: Pick<ChartState, 'by' | 'client'>): string {
  const who = c.client ?? 'Claude';
  return c.by === 'assistant' ? `by ${who}` : c.by === 'assistantChanged' ? `changed by ${who}` : c.by === 'you' ? 'edited by you' : 'suggested by Ridestack';
}

/** The chart's title when its spec has none. */
export function autoTitle(spec: SqlChartSpec): string {
  if (spec.title) return spec.title;
  if (spec.mark === 'histogram') return `Distribution of ${spec.x}`;
  let y = 'Rows';
  try {
    const m = parseMeasure(spec.y, spec.mark);
    y = m.aggregate === 'count' && m.column === null ? 'Rows' : measureText(m);
  } catch {
    y = spec.y ?? 'Rows';
  }
  return `${y} by ${spec.x}${spec.color ? ` and ${spec.color}` : ''}`;
}

type Built = { data: ChartData; error: null } | { data: null; error: string };

/** The chart a spec makes of a result, built once: coming back to the tab, or any other change of the pane, doesn't build it again. */
const builtCharts = new WeakMap<SqlResultSet, WeakMap<SqlChartSpec, Built>>();

function builtFor(set: SqlResultSet, spec: SqlChartSpec): Built {
  let bySpec = builtCharts.get(set);
  if (!bySpec) {
    bySpec = new WeakMap();
    builtCharts.set(set, bySpec);
  }
  let built = bySpec.get(spec);
  if (!built) {
    try {
      built = { data: buildChart(spec, set.columns, set.rows), error: null };
    } catch (err) {
      built = { data: null, error: (err as Error).message };
    }
    bySpec.set(spec, built);
  }
  return built;
}

interface Props {
  set: SqlResultSet | null;
  chart: ChartState | null;
  onChange: (c: ChartState) => void;
  database: string;
  sql: string;
  dark: boolean;
  /** The tab is on a saved connection: it has a board. */
  canPin: boolean;
}

export function SqlChartPane({ set, chart, onChange, database, sql, dark, canPin }: Props) {
  const styles = useStyles();
  const { api, runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const [showSpec, setShowSpec] = useState(false);
  const [specDraft, setSpecDraft] = useState<string | null>(null);
  const [specError, setSpecError] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [filterDraft, setFilterDraft] = useState<{ for: string | undefined; text: string } | null>(null);
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [askNote, setAskNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const mcp = useMcpState();
  // Send to Claude Code (the assistant on standby): where AI access is on, on a saved connection.
  const standby = FEATURE_STANDBY && mcp.status?.enabled ? mcp.status.standby : undefined;

  const built = useMemo(() => (set && chart ? builtFor(set, chart.spec) : null), [set, chart]);

  if (!set || set.columns.length === 0) {
    return <div className={styles.empty}>Run a read to chart it: charts come from a result with a text, date or number column.</div>;
  }
  if (!chart) {
    return <div className={styles.empty}>Nothing to chart: this result has no text, date or number column to draw.</div>;
  }
  const spec = chart.spec;
  const names = set.columns.map((c) => c.name).filter(Boolean);
  const edit = (patch: Partial<SqlChartSpec>): void => {
    const next: SqlChartSpec = { ...spec, ...patch };
    for (const k of Object.keys(patch) as (keyof SqlChartSpec)[]) if (patch[k] === undefined) delete next[k];
    onChange({ ...chart, spec: next, by: 'you' });
  };
  let measure: ReturnType<typeof parseMeasure> | null = null;
  try {
    measure = parseMeasure(spec.y, spec.mark);
  } catch {
    measure = null;
  }
  const setMark = (mark: ChartMark): void => {
    if (mark === 'point') {
      const col = measure?.column ?? names.find((n) => n !== spec.x) ?? spec.x;
      edit({ mark, y: col, color: spec.color, stack: undefined });
    } else if (spec.mark === 'point') {
      edit({ mark, y: spec.y ? `sum(${spec.y})` : 'count(*)' });
    } else edit({ mark });
  };
  const setMeasure = (aggregate: ChartAggregate | null, column: string | null): void => {
    edit({ y: measureText({ aggregate, column }) });
  };

  const filterText = filterDraft && filterDraft.for === spec.filter ? filterDraft.text : (spec.filter ?? '');
  let filterError: string | null = null;
  try {
    parseFilter(filterText);
  } catch (err) {
    filterError = (err as Error).message;
  }
  const applyFilter = (): void => {
    if (filterError) return;
    if ((filterText.trim() || undefined) !== spec.filter) edit({ filter: filterText.trim() || undefined });
    setFilterDraft(null);
  };

  const applySpec = (): void => {
    try {
      const next = checkSpec(JSON.parse(specDraft ?? specText(spec)));
      onChange({ ...chart, spec: next, by: 'you' });
      setSpecError(null);
      setSpecDraft(null);
    } catch (err) {
      setSpecError(err instanceof SyntaxError ? `Not JSON: ${err.message}` : (err as Error).message);
    }
  };

  const title = autoTitle(spec);
  const pin = (): void => {
    api
      .sqlPin({ title, database, sql, spec, ...(chart.by === 'assistant' || chart.by === 'assistantChanged' ? { by: chart.client ?? 'Claude' } : {}), ...(chart.request ? { request: chart.request } : {}) })
      .then(
        () => notify.done('Pinned to the connection’s board', 'It shows on the overview, read again when the board is open.'),
        (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t pin the chart', toast: { title: 'Couldn’t pin it' } }),
      );
  };

  const sendAsk = (): void => {
    const text = ask.trim();
    if (!text || asking) return;
    setAsking(true);
    setAskNote(null);
    runOp(
      { verb: 'Asking assistant', label: database, abortImmediately: true },
      (opApi) =>
        opApi.sqlAskAssistant({
          request: text,
          database,
          sql,
          spec,
          columns: set.columns.map((c) => ({ name: c.name, ...(c.type ? { type: c.type } : {}) })),
          ...(chart.itemId ? { itemId: chart.itemId } : {}),
        }),
    )
      .then(
        (r) => {
          if (r.mode === 'sampled') {
            onChange({ ...chart, spec: r.spec, by: 'assistantChanged', client: r.client, request: text });
            setAsk('');
            setAskNote(`${r.client} changed the chart (its spec, not the query)${r.said ? `: « ${r.said} »` : '.'}`);
          } else {
            void electronAPI.copyText(r.text).then(
              () => setAskNote(`${r.reason} The request is copied: paste it into your assistant, and its chart comes here.`),
              () => setAskNote(r.reason),
            );
          }
        },
        (err: unknown) => {
          if (isSqlCancelled(err)) {
            setAskNote('Stopped.');
            return;
          }
          const e = report(err, { source: 'sql', message: 'Ask Claude failed' });
          setAskNote(e.message);
        },
      )
      .finally(() => setAsking(false));
  };

  const sendToStandby = (): void => {
    const text = ask.trim();
    if (!text || sending || !standby) return;
    setSending(true);
    setAskNote(null);
    api
      .sqlSendToStandby({ request: text, database, sql, spec, columns: set.columns.map((c) => ({ name: c.name, ...(c.type ? { type: c.type } : {}) })), ...(chart.itemId ? { itemId: chart.itemId } : {}) })
      .then(
        (r) => {
          setAsk('');
          const who = standby.client ?? 'the assistant';
          setAskNote(
            standby.state === 'off' || standby.state === 'notTaking'
              ? `${r.id} is queued. No assistant is on standby: start it in Settings › AI assistants › Assistant on standby, and it takes the request at once (it waits 2 hours).`
              : standby.state === 'working' || standby.state === 'needsYou'
                ? `${r.id} is queued behind the request ${who} is on: one at a time. Its chart comes here.`
                : `Sent ${r.id} to ${who}: its chart comes here, by Ridestack’s chart tool. Follow it in the AI menu.`,
          );
        },
        (err: unknown) => {
          const e = report(err, { source: 'sql', message: 'Couldn’t send it to the assistant' });
          setAskNote(e.message);
        },
      )
      .finally(() => setSending(false));
  };

  const data = built?.data ?? null;
  const subParts = [
    data ? `${data.rows.toLocaleString('en-US')} row${data.rows === 1 ? '' : 's'}${set.truncated ? ` of ${set.rowCount.toLocaleString('en-US')} (the first ones)` : ''}` : null,
    database,
  ].filter(Boolean);
  const fromAssistant = chart.by === 'assistant' || chart.by === 'assistantChanged';

  return (
    <div className={styles.root}>
      <div className={styles.bar} role="group" aria-label="Chart">
        <div className={styles.group} role="group" aria-label="Mark">
          {MARKS.map((m) => (
            <ToggleButton key={m.id} size="small" checked={spec.mark === m.id} onClick={() => setMark(m.id)}>
              {m.label}
            </ToggleButton>
          ))}
        </div>
        <span className={styles.group}>
          <span className={styles.label}>X</span>
          <Dropdown size="small" className={styles.pick} value={spec.x} selectedOptions={[spec.x]} onOptionSelect={(_, d) => d.optionValue && edit({ x: d.optionValue })} aria-label="X column">
            {names.map((n) => (
              <Option key={n} value={n}>
                {n}
              </Option>
            ))}
          </Dropdown>
        </span>
        {spec.mark !== 'histogram' && (
          <span className={styles.group}>
            <span className={styles.label}>Y</span>
            {spec.mark !== 'point' && (
              <Dropdown
                size="small"
                className={styles.agg}
                value={measure?.aggregate ?? 'sum'}
                selectedOptions={[measure?.aggregate ?? 'sum']}
                onOptionSelect={(_, d) => {
                  const a = d.optionValue as ChartAggregate;
                  setMeasure(a, a === 'count' ? (measure?.column ?? null) : (measure?.column ?? names.find((n) => n !== spec.x) ?? null));
                }}
                aria-label="Aggregate"
              >
                {CHART_AGGREGATES.map((a) => (
                  <Option key={a} value={a}>
                    {a}
                  </Option>
                ))}
              </Dropdown>
            )}
            <Dropdown
              size="small"
              className={styles.pick}
              value={measure?.column ?? '(rows)'}
              selectedOptions={[measure?.column ?? '*']}
              onOptionSelect={(_, d) => {
                const col = d.optionValue === '*' ? null : (d.optionValue ?? null);
                if (spec.mark === 'point') edit({ y: col ?? undefined });
                else setMeasure(col === null ? 'count' : (measure?.aggregate ?? 'sum'), col);
              }}
              aria-label="Y column"
            >
              {spec.mark !== 'point' && (measure?.aggregate ?? 'count') === 'count' && <Option value="*">(rows)</Option>}
              {names.map((n) => (
                <Option key={n} value={n}>
                  {n}
                </Option>
              ))}
            </Dropdown>
          </span>
        )}
        {spec.mark !== 'histogram' && (
          <span className={styles.group}>
            <span className={styles.label}>Series</span>
            <Dropdown size="small" className={styles.pick} value={spec.color ?? 'None'} selectedOptions={[spec.color ?? '']} onOptionSelect={(_, d) => edit({ color: d.optionValue || undefined })} aria-label="Series column">
              <Option value="">None</Option>
              {names.map((n) => (
                <Option key={n} value={n}>
                  {n}
                </Option>
              ))}
            </Dropdown>
          </span>
        )}
        {(spec.mark === 'bar' || spec.mark === 'area') && spec.color && (
          <ToggleButton size="small" checked={data?.stacked ?? false} onClick={() => edit({ stack: !(data?.stacked ?? false) })}>
            Stacked
          </ToggleButton>
        )}
        <Tooltip relationship="description" content={filterError ?? "Conditions joined by AND: Status = 'Shipped' AND Total > 10, Country IN ('FR', 'DE'), Email IS NULL"}>
          <Input
            size="small"
            className={styles.filter}
            value={filterText}
            placeholder="Filter: Status = 'Shipped'"
            aria-label="Filter"
            aria-invalid={!!filterError}
            onChange={(_, d) => setFilterDraft({ for: spec.filter, text: d.value })}
            onBlur={applyFilter}
            onKeyDown={(e) => e.key === 'Enter' && applyFilter()}
          />
        </Tooltip>
        <span className={styles.spacer} />
        <ToggleButton size="small" appearance="subtle" icon={<Table16Regular />} checked={asTable} onClick={() => setAsTable((t) => !t)}>
          Table view
        </ToggleButton>
        <ToggleButton size="small" appearance="subtle" icon={<Braces16Regular />} checked={showSpec} onClick={() => setShowSpec((t) => !t)}>
          Spec
        </ToggleButton>
        <Tooltip relationship="description" content={canPin ? 'Keeps the query and the spec (never the rows) on the connection’s board' : 'A board belongs to a saved connection: save this one first'}>
          <Button size="small" appearance="subtle" icon={<Bookmark16Regular />} disabled={!canPin || !data} onClick={pin}>
            Pin to the board
          </Button>
        </Tooltip>
      </div>

      <div className={styles.card}>
        <div className={styles.head}>
          <span className={styles.title}>{title}</span>
          <span className={mergeClasses(styles.by, !fromAssistant && styles.byYou)}>
            {fromAssistant && <Sparkle16Regular />}
            {byText(chart)}
          </span>
          <span className={styles.sub}>{subParts.join(' · ')}</span>
        </div>
        {fromAssistant && chart.request && <span className={styles.asked}>Asked: « {chart.request} »</span>}
        {fromAssistant && chart.aggregatesOnly && <span className={styles.sub}>The assistant got aggregates only (this connection is locked for it): groups of at least 5 rows, never a row.</span>}
        {built?.error ? (
          <MessageBar intent="warning">
            <MessageBarBody>{built.error}</MessageBarBody>
          </MessageBar>
        ) : data ? (
          <ChartView data={data} dark={dark} table={asTable} title={title} />
        ) : null}
        {data && data.notes.length > 0 && (
          <ul className={styles.notes}>
            {data.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}
        {fromAssistant && (
          <details>
            <summary className={styles.sub}>Its SQL</summary>
            <pre className={styles.sql}>{sql.trim()}</pre>
          </details>
        )}
        {showSpec && (
          <div className={styles.spec}>
            <div style={{ flex: 1, minHeight: 0 }}>
              <CodeEditor value={specDraft ?? specText(spec)} onChange={setSpecDraft} json dark={dark} ariaLabel="Chart spec" />
            </div>
            <div className={styles.ask}>
              <Button size="small" appearance="primary" disabled={specDraft === null} onClick={applySpec}>
                Apply the spec
              </Button>
              {specError ? <span className={styles.sub} style={{ color: tokens.colorPaletteRedForeground1 }}>{specError}</span> : <span className={styles.sub}>Ridestack’s grammar: mark, x, y (count(*), sum(col)…), color, filter, stack, bins, top, title.</span>}
            </div>
          </div>
        )}
      </div>

      {chart.reading && (
        <div className={styles.reading}>
          <span className={styles.head}>
            <b>What {chart.client ?? 'the assistant'} reads in it</b>
            <span className={styles.by}>
              <Sparkle16Regular />
              by {chart.client ?? 'Claude'}
            </span>
          </span>
          <span>{chart.reading}</span>
          <span className={styles.sub}>Written from {chart.aggregatesOnly ? 'the aggregates' : 'the numbers'} Ridestack sent, not by Ridestack. An assistant can be wrong: the numbers are in Table view and Results.</span>
        </div>
      )}

      <div className={styles.ask}>
        <Sparkle16Regular style={{ color: tokens.colorBrandForeground1 }} />
        <Input
          className={styles.askInput}
          size="small"
          value={ask}
          onChange={(_, d) => setAsk(d.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendAsk()}
          placeholder="Ask Claude: « revenue as lines », « only Shipped »…"
          aria-label="Ask Claude to change this chart"
        />
        <Button size="small" appearance="primary" disabled={!ask.trim() || asking} onClick={sendAsk} icon={asking ? <Spinner size="extra-tiny" /> : undefined}>
          Ask
        </Button>
        {standby && canPin && (
          <Button size="small" disabled={!ask.trim() || sending || standby.state === 'stopped'} onClick={sendToStandby} icon={sending ? <Spinner size="extra-tiny" /> : undefined}>
            Send to {standby.client ?? 'Claude Code'}
          </Button>
        )}
      </div>
      <p className={styles.meta}>
        {askNote ??
          'Goes to your assistant through Ridestack’s MCP connection (sampling) where its client allows it; otherwise Ridestack copies the request for you to paste. It changes the chart, never the data: the same query, the same rules.'}
      </p>
    </div>
  );
}
