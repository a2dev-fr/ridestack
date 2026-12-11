// The labels of an integer column (design canvas « Ridestack — Mapping des colonnes entières (SQL) », all A):
// a panel beside the Data tab, with the three kinds. Custom: value → label typed (the values seen already in
// lines), or pasted from CSV. Join: the label read from another table (table, key, label, an optional filter),
// guessed on a foreign key, possible without one; its preview says how many values seen find their row.
// Enum: an int of code, whose labels are in the application's code: an assistant finds it (on standby:
// « Find the enum with Claude Code »; connected: ask it), or a prompt is copied to any LLM and its answer
// pasted back (JSON, an enum, value,label lines), read as data only. A proposal (an assistant's, or a
// pasted answer) is compared to the values seen before it is accepted. The mapping is kept by Ridestack for
// database · schema · table · column, shared by the twins; « Open in the console » writes the query.
import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Dropdown, Field, Input, Option, Switch, Tab, TabList, Textarea, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, Copy16Regular, Delete16Regular, Dismiss16Regular, Sparkle16Regular } from '@fluentui/react-icons';
import type { SqlColumn, SqlEngine, SqlTableDetails } from '../../../shared/types';
import { PROD_ENVIRONMENT_ID } from '../../../shared/types';
import {
  compareToSeen,
  foreignKeyOf,
  guessLabelColumn,
  intText,
  mappingPrompt,
  parsePasted,
  queryWithLabel,
  type MapComparison,
  type SqlJoinMap,
  type SqlValueMap,
  type SqlValueMapEntry,
  type SqlValueMapKind,
  type SqlValueMapTarget,
  type Suggestion,
} from '../../../shared/sqlValueMap';
import { FEATURE_STANDBY } from '../../../shared/features';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useMcpState } from '../../hooks/useMcp';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { useSqlObjects, useSqlTab } from './useSql';
import { dropProposal, type MapProposal } from './valueMaps';

const useStyles = makeStyles({
  panel: { width: '400px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0, backgroundColor: tokens.colorNeutralBackground2 },
  head: { padding: '12px 14px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', gap: '4px' },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  title: { flex: 1, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  body: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '12px' },
  foot: { padding: '10px 14px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  grid: { display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr) 44px 24px', gap: '6px', alignItems: 'center' },
  gridHead: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  seen: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  unmapped: { color: tokens.colorPaletteMarigoldForeground1 },
  section: { display: 'flex', flexDirection: 'column', gap: '8px' },
  label: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3, letterSpacing: '0.04em' },
  hint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  two: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' },
  proposal: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorBrandStroke2}`, backgroundColor: tokens.colorBrandBackground2 },
  proposalHead: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorBrandForeground2 },
  diff: { display: 'grid', gridTemplateColumns: '18px 56px minmax(0, 1fr) auto', gap: '4px 8px', alignItems: 'center', fontSize: tokens.fontSizeBase200 },
  dot: { width: '16px', height: '16px', borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: tokens.fontWeightBold },
  ok: { backgroundColor: tokens.colorPaletteGreenBackground2, color: tokens.colorPaletteGreenForeground2 },
  never: { backgroundColor: tokens.colorNeutralBackground6, color: tokens.colorNeutralForeground2 },
  warn: { backgroundColor: tokens.colorPaletteMarigoldBackground2, color: tokens.colorPaletteMarigoldForeground2 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: '12px' },
  error: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

interface Row {
  value: string;
  label: string;
}

interface Props {
  target: SqlValueMapTarget;
  column: SqlColumn | undefined;
  details: SqlTableDetails;
  engine: SqlEngine;
  entry: SqlValueMapEntry | undefined;
  suggestion: Suggestion;
  proposal: MapProposal | undefined;
  /** The column's values in the rows read, with how many rows have each. */
  seen: ReadonlyMap<string, number>;
  onClose: () => void;
  /** Opens a query in the console. */
  onQuery: (text: string) => void;
}

const rowsOf = (values: Record<string, string> | undefined, seen: ReadonlyMap<string, number>): Row[] => {
  const out: Row[] = Object.entries(values ?? {}).map(([value, label]) => ({ value, label }));
  for (const v of seen.keys()) if (!(v in (values ?? {}))) out.push({ value: v, label: '' });
  return out.sort((a, b) => Number(a.value) - Number(b.value));
};

export function SqlValueMapPanel({ target, column, details, engine, entry, suggestion, proposal, seen, onClose, onQuery }: Props) {
  const styles = useStyles();
  const { api, table } = useSqlTab();
  const lists = useSqlObjects();
  const { report } = useErrors();
  const notify = useNotify();
  const mcp = useMcpState();
  const { environment } = useTabEnvironment();
  const start = proposal?.map ?? entry?.map;
  const fk = foreignKeyOf(details, target.column);
  const [kind, setKind] = useState<SqlValueMapKind>(start?.kind ?? (suggestion?.kind === 'join' ? 'join' : suggestion?.kind === 'enum' ? 'enum' : 'custom'));
  const [rows, setRows] = useState<Row[]>(() => rowsOf(start?.kind !== 'join' ? start?.values : undefined, seen));
  const [flags, setFlags] = useState(!!start?.flags);
  const [labelOnly, setLabelOnly] = useState(!!start?.labelOnly);
  const [name, setName] = useState(start?.name ?? '');
  const [source, setSource] = useState(start?.source ?? '');
  const [join, setJoin] = useState<SqlJoinMap>(() => start?.join ?? (fk ? { schema: fk.refSchema, table: fk.refTable, key: fk.refColumns[0], label: '' } : { schema: target.schema, table: '', key: '', label: '' }));
  const [joinColumns, setJoinColumns] = useState<SqlColumn[] | null>(null);
  const [preview, setPreview] = useState<{ of: SqlJoinMap; found: number; asked: number; samples: [string, string][] } | null>(null);
  const [pasted, setPasted] = useState('');
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const [withValues, setWithValues] = useState(environment?.id !== PROD_ENVIRONMENT_ID);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The table of a join: its columns, and the label guessed where none is chosen.
  useEffect(() => {
    if (kind !== 'join' || !join.table) return;
    let live = true;
    table(target.database, join.schema, join.table).then(
      (d) => {
        if (!live) return;
        setJoinColumns(d.columns);
        setJoin((j) => ({
          ...j,
          key: j.key && d.columns.some((c) => c.name === j.key) ? j.key : (d.key?.[0] ?? d.columns[0]?.name ?? ''),
          label: j.label && d.columns.some((c) => c.name === j.label) ? j.label : (guessLabelColumn(d.columns) ?? ''),
        }));
      },
      () => live && setJoinColumns([]),
    );
    return () => {
      live = false;
    };
  }, [kind, join.schema, join.table, table, target.database]);

  // The preview: the values seen looked up in the joined table.
  const seenValues = useMemo(() => [...seen.keys()].slice(0, 200), [seen]);
  useEffect(() => {
    if (kind !== 'join' || !join.table || !join.key || !join.label || seenValues.length === 0) return;
    let live = true;
    const t = window.setTimeout(() => {
      api.sqlJoinLabels(target.database, join, seenValues).then(
        (found) => {
          if (!live) return;
          const hits = Object.entries(found).filter((e): e is [string, string] => e[1] !== null);
          setPreview({ of: join, found: hits.length, asked: seenValues.length, samples: hits.slice(0, 6) });
          setError(null);
        },
        (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [api, kind, join, seenValues, target.database]);

  const tables = useMemo(() => {
    const l = lists[target.database];
    return l?.state === 'read' ? l.objects.filter((o) => o.kind === 'table' || o.kind === 'view') : [];
  }, [lists, target.database]);

  const values = useMemo(() => {
    const out: Record<string, string> = {};
    for (const r of rows) {
      const v = intText(r.value);
      if (v !== null && r.label.trim()) out[v] = r.label.trim();
    }
    return out;
  }, [rows]);

  const draft: Omit<SqlValueMap, 'at'> | null = useMemo(() => {
    const base = { ...(labelOnly ? { labelOnly: true } : {}), ...(name.trim() ? { name: name.trim() } : {}), ...(source.trim() ? { source: source.trim() } : {}), by: proposal?.client ?? entry?.map.by ?? 'You' };
    if (kind === 'join') return join.table && join.key && join.label ? { kind, join, ...base } : null;
    return Object.keys(values).length ? { kind, values, ...(flags ? { flags: true } : {}), ...base } : null;
  }, [kind, join, values, flags, labelOnly, name, source, proposal, entry]);

  const comparison: MapComparison[] = useMemo(() => (proposal?.map.values ? compareToSeen(proposal.map, seen) : []), [proposal, seen]);

  const save = (): void => {
    if (!draft) return;
    setSaving(true);
    api.sqlSaveValueMap(target, draft).then(
      () => {
        setSaving(false);
        if (proposal) dropProposal(target);
        // The grid showing the labels says it: a toast would sit over the next panel's buttons.
        onClose();
      },
      (err: unknown) => {
        setSaving(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };
  const remove = (): void => {
    api.sqlDeleteValueMap(target).then(onClose, (err: unknown) => report(err, { source: 'SQL', message: 'Couldn’t remove the labels', toast: { title: 'Couldn’t remove the labels' } }));
  };

  // The enum's three ways in (8A): standby, the assistant connected, the prompt to copy and the answer pasted.
  const standby = FEATURE_STANDBY && mcp.status?.enabled ? mcp.status.standby : undefined;
  const clients = mcp.status?.enabled ? (mcp.status.clients ?? []) : [];
  const findWithStandby = (): void => {
    api.sqlMappingToStandby(target, column?.type).then(
      (r) => notify.done(`Sent to the assistant on standby (${r.id})`, 'Its answer comes back here as a proposal: nothing is kept before you accept it.'),
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  };
  const askText = `Find the enum behind ${target.schema}.${target.table}.${target.column} (database ${target.database}) in the code and propose it to Ridestack with propose_value_mapping.`;
  const copy = (text: string, what: string): void => {
    electronAPI.copyText(text).then(
      () => notify.done(`${what} copied`, 'Paste it into your assistant.'),
      (err: unknown) => report(err, { source: 'SQL', message: 'Couldn’t copy', toast: { title: 'Couldn’t copy' } }),
    );
  };
  const readPasted = (): void => {
    try {
      const p = parsePasted(pasted);
      if (p.column && p.column.toLowerCase() !== target.column.toLowerCase()) {
        setPasteNote(`This answer is for ${p.column}, not ${target.column}: read it anyway, check it before you keep it.`);
      } else setPasteNote(p.read === 'json' ? 'Read as the JSON asked for.' : p.read === 'enum' ? 'Read as an enum.' : 'Read as value,label lines.');
      setKind(p.map.kind);
      if (p.map.kind === 'join' && p.map.join) setJoin(p.map.join);
      else {
        setRows(rowsOf(p.map.values, seen));
        setFlags(!!p.map.flags);
      }
      if (p.map.name) setName(p.map.name);
      setSource(p.map.source && p.map.source !== 'Pasted' ? p.map.source : 'Pasted');
      setError(null);
    } catch (err) {
      setPasteNote(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const setRow = (i: number, patch: Partial<Row>): void => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const dot = (state: MapComparison['state']): string => mergeClasses(styles.dot, state === 'ok' ? styles.ok : state === 'never' ? styles.never : styles.warn);

  return (
    <aside className={styles.panel} aria-label={`Labels of ${target.column}`}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <span className={styles.title}>Labels · {target.column}</span>
          <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
        </div>
        <span className={styles.sub}>
          {target.database} · {target.schema}.{target.table}.{target.column}
          {column ? ` · ${column.type}` : ''} · shared by every connection to {target.database}
        </span>
        {suggestion && !entry && <span className={styles.hint}>{suggestion.why}</span>}
        <TabList size="small" selectedValue={kind} onTabSelect={(_e, d) => setKind(d.value as SqlValueMapKind)}>
          <Tab value="custom">Custom</Tab>
          <Tab value="join">Join</Tab>
          <Tab value="enum">Enum</Tab>
        </TabList>
      </div>
      <div className={styles.body}>
        {proposal && (
          <div className={styles.proposal}>
            <span className={styles.proposalHead}>
              PROPOSED BY {proposal.client.toUpperCase()}
              {proposal.map.source ? ` · ${proposal.map.source}` : ''}
            </span>
            {proposal.why && <span className={styles.hint}>« {proposal.why} »</span>}
            {comparison.length > 0 && (
              <div className={styles.diff}>
                {comparison.map((c) => (
                  <span key={c.value} style={{ display: 'contents' }}>
                    <span className={dot(c.state)} aria-hidden="true">
                      {c.state === 'ok' ? '✓' : c.state === 'never' ? '+' : '!'}
                    </span>
                    <span className={styles.mono}>{c.value}</span>
                    <span className={c.state === 'unmapped' ? styles.unmapped : undefined}>{c.label ?? 'in the rows read, not in the proposal'}</span>
                    <span className={styles.seen}>{c.seen ? `${c.seen} row${c.seen === 1 ? '' : 's'}` : 'never seen'}</span>
                  </span>
                ))}
              </div>
            )}
            <span className={styles.hint}>Compared here to the rows this tab read: nothing of the database was sent to the assistant for it.</span>
            <div className={styles.row}>
              <Button size="small" appearance="subtle" onClick={() => dropProposal(target)}>
                Discard
              </Button>
            </div>
          </div>
        )}

        {kind !== 'join' && (
          <>
            <div className={styles.grid}>
              <span className={styles.gridHead}>Value</span>
              <span className={styles.gridHead}>Label</span>
              <span className={mergeClasses(styles.gridHead, styles.seen)}>Seen</span>
              <span />
              {rows.map((r, i) => {
                const n = seen.get(intText(r.value) ?? '') ?? 0;
                return (
                  <span key={i} style={{ display: 'contents' }}>
                    <Input size="small" value={r.value} aria-label="Value" className={styles.mono} onChange={(_e, d) => setRow(i, { value: d.value })} />
                    <Input size="small" value={r.label} aria-label={`Label of ${r.value}`} placeholder={n ? 'No label yet' : ''} onChange={(_e, d) => setRow(i, { label: d.value })} />
                    <span className={mergeClasses(styles.seen, n > 0 && !r.label.trim() && styles.unmapped)}>{n || '—'}</span>
                    <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${r.value}`} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))} />
                  </span>
                );
              })}
            </div>
            <div className={styles.row}>
              <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setRows((rs) => [...rs, { value: '', label: '' }])}>
                Add a value
              </Button>
              <Checkbox label="Flags: a label per bit ([Flags])" checked={flags} onChange={(_e, d) => setFlags(!!d.checked)} />
            </div>
            {kind === 'enum' && (
              <div className={styles.two}>
                <Field label="Enum" size="small">
                  <Input size="small" value={name} placeholder="OrderStatus" onChange={(_e, d) => setName(d.value)} />
                </Field>
                <Field label="Source" size="small">
                  <Input size="small" value={source} placeholder="src/Orders/OrderStatus.cs:4" onChange={(_e, d) => setSource(d.value)} />
                </Field>
              </div>
            )}
          </>
        )}

        {kind === 'join' && (
          <div className={styles.section}>
            <span className={styles.hint}>
              {fk ? `A foreign key (${fk.name}) to ${fk.refSchema}.${fk.refTable}: guessed from it.` : 'Without a foreign key: choose the table and its key column.'} The label is read by key, for the rows shown only.
            </span>
            <Field label="Table" size="small">
              <Dropdown
                size="small"
                value={join.table ? `${join.schema}.${join.table}` : ''}
                selectedOptions={join.table ? [`${join.schema}.${join.table}`] : []}
                placeholder="Choose a table"
                onOptionSelect={(_e, d) => {
                  const o = tables.find((t) => `${t.schema}.${t.name}` === d.optionValue);
                  if (o) setJoin({ schema: o.schema, table: o.name, key: '', label: '' });
                }}
              >
                {tables.map((t) => (
                  <Option key={`${t.schema}.${t.name}`} value={`${t.schema}.${t.name}`}>
                    {`${t.schema}.${t.name}`}
                  </Option>
                ))}
              </Dropdown>
            </Field>
            <div className={styles.two}>
              <Field label="Key" size="small">
                <Dropdown size="small" value={join.key} selectedOptions={[join.key]} onOptionSelect={(_e, d) => setJoin((j) => ({ ...j, key: d.optionValue ?? '' }))}>
                  {(joinColumns ?? []).map((c) => (
                    <Option key={c.name} value={c.name} text={c.name}>
                      {`${c.name} · ${c.type}`}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
              <Field label="Label" size="small">
                <Dropdown size="small" value={join.label} selectedOptions={[join.label]} onOptionSelect={(_e, d) => setJoin((j) => ({ ...j, label: d.optionValue ?? '' }))}>
                  {(joinColumns ?? []).map((c) => (
                    <Option key={c.name} value={c.name} text={c.name}>
                      {`${c.name} · ${c.type}`}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
            </div>
            <div className={styles.two}>
              <Field label="Filter column (optional)" size="small">
                <Dropdown
                  size="small"
                  value={join.filter?.column ?? ''}
                  selectedOptions={join.filter ? [join.filter.column] : []}
                  placeholder="None"
                  onOptionSelect={(_e, d) => setJoin((j) => (d.optionValue ? { ...j, filter: { column: d.optionValue, value: j.filter?.value ?? '' } } : { schema: j.schema, table: j.table, key: j.key, label: j.label }))}
                >
                  <Option value="">None</Option>
                  {(joinColumns ?? []).map((c) => (
                    <Option key={c.name} value={c.name}>
                      {c.name}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
              <Field label="Is" size="small">
                <Input size="small" disabled={!join.filter} value={join.filter?.value ?? ''} placeholder="fr" onChange={(_e, d) => setJoin((j) => (j.filter ? { ...j, filter: { ...j.filter, value: d.value } } : j))} />
              </Field>
            </div>
            {preview && preview.of === join && (
              <div className={styles.section}>
                <span className={styles.label}>
                  PREVIEW · {preview.asked} VALUE{preview.asked === 1 ? '' : 'S'} SEEN, {preview.found} FOUND
                </span>
                {preview.samples.map(([v, l]) => (
                  <span key={v} className={styles.hint}>
                    <span className={styles.mono}>{v}</span> · {l}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {kind !== 'custom' && (
          <div className={styles.section}>
            <span className={styles.label}>ASK AN ASSISTANT</span>
            {standby && (
              <Tooltip relationship="description" content="Ridestack names the column to Claude Code (never its values); its answer comes back here as a proposal.">
                <Button size="small" icon={<Sparkle16Regular />} onClick={findWithStandby}>
                  Find the enum with Claude Code
                </Button>
              </Tooltip>
            )}
            {!standby && clients.length > 0 && (
              <div className={styles.row}>
                <span className={styles.hint}>
                  {clients[0].name} is connected: ask it « {askText} »
                </span>
                <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => copy(askText, 'The request')}>
                  Copy the request
                </Button>
              </div>
            )}
            <span className={styles.hint}>Without an assistant connected: copy the prompt into any LLM, then paste its answer here.</span>
            <div className={styles.row}>
              <Button size="small" icon={<Copy16Regular />} onClick={() => copy(mappingPrompt(target, column, engine, withValues ? [...seen.keys()] : null), 'The prompt')}>
                Copy the prompt
              </Button>
              <Checkbox label="With the values seen" checked={withValues} onChange={(_e, d) => setWithValues(!!d.checked)} />
            </div>
            <Textarea resize="vertical" value={pasted} placeholder="Paste the answer: the JSON, an enum (C#, TypeScript, Java, Python) or value,label lines" onChange={(_e, d) => setPasted(d.value)} />
            <div className={styles.row}>
              <Button size="small" disabled={!pasted.trim()} onClick={readPasted}>
                Read the answer
              </Button>
              {pasteNote && <span className={styles.hint}>{pasteNote}</span>}
            </div>
          </div>
        )}

        <Switch label="The label alone in the cell (the value on hover)" checked={labelOnly} onChange={(_e, d) => setLabelOnly(d.checked)} />
        {error && <span className={styles.error}>{error}</span>}
      </div>
      <div className={styles.foot}>
        <Button appearance="primary" disabled={!draft || saving} onClick={save}>
          {proposal ? 'Accept' : 'Save'}
        </Button>
        <Button disabled={!draft} onClick={() => draft && onQuery(queryWithLabel(engine, target, { ...draft, at: 0 }))}>
          Open in the console
        </Button>
        <span style={{ flex: 1 }} />
        {entry && (
          <Button appearance="subtle" icon={<Delete16Regular />} onClick={remove}>
            Remove
          </Button>
        )}
      </div>
    </aside>
  );
}
