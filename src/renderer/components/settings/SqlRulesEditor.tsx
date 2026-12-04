// Settings › Environments › an environment › Database changes (decision 17A, the Prod board): a
// rule per kind of statement (Never, Asks, Yes), its row limit, what it needs, whether it waits
// for the change window; exceptions by object; the window and its freezes; the write login; and
// Try a statement, which says what the rules would answer, light by light, before anything runs
// (the rows the plan counts come only in a tab). Saved in main (ConnectionsStore.saveSqlRules).
import { useEffect, useMemo, useState } from 'react';
import { Button, Dropdown, Input, Option, Switch, Textarea, ToggleButton, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, Delete16Regular } from '@fluentui/react-icons';
import type { SqlAllow, SqlChangeKind, SqlEngine, SqlRules } from '../../../shared/types';
import { assessChange, KIND_NEEDS, KIND_WORDS, MAX_ROWS_STEPS, NEED_WORDS, ROW_KINDS, SQL_CHANGE_KINDS, windowWords } from '../../../shared/sqlRules';
import { classifySql } from '../../../shared/sqlClassify';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px 0', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  title: { fontWeight: tokens.fontWeightSemibold },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  grid: { display: 'grid', gridTemplateColumns: 'minmax(150px, 1.1fr) auto 110px minmax(200px, 2fr) auto', gap: '6px 10px', alignItems: 'center', fontSize: tokens.fontSizeBase200 },
  gridHead: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100, textTransform: 'uppercase', letterSpacing: '0.04em' },
  kind: { display: 'flex', flexDirection: 'column' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold },
  seg: { display: 'inline-flex', gap: '2px' },
  needs: { display: 'flex', gap: '4px', flexWrap: 'wrap' },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  section: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300, marginTop: '6px' },
  small: { width: '100px', minWidth: 0 },
  lamp: { width: '9px', height: '9px', borderRadius: '50%', flexShrink: 0, marginTop: '4px' },
  go: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  wait: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  stop: { backgroundColor: tokens.colorPaletteRedForeground1 },
  info: { backgroundColor: tokens.colorPaletteBlueForeground2 },
  check: { display: 'flex', gap: '8px', fontSize: tokens.fontSizeBase200 },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

const ALLOW_WORDS: Record<SqlAllow, string> = { never: 'Never', asks: 'Asks', yes: 'Yes' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SqlRulesEditor({ environmentId, name }: { environmentId: string; name: string }) {
  const styles = useStyles();
  const [rules, setRules] = useState<SqlRules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tryText, setTryText] = useState("UPDATE dbo.Orders SET Status = N'Cancelled' WHERE Id = 10998;");
  const [tryEngine, setTryEngine] = useState<SqlEngine>('sqlserver');
  const [freeze, setFreeze] = useState({ from: '', to: '', label: '' });

  useEffect(() => {
    let live = true;
    electronAPI.sqlRules().then(
      (all) => live && setRules(all[environmentId] ?? null),
      (e: unknown) => live && setError((e as Error)?.message ?? String(e)),
    );
    return () => {
      live = false;
    };
  }, [environmentId]);

  const save = (next: SqlRules): void => {
    setRules(next);
    setError(null);
    electronAPI.sqlSaveRules(environmentId, next).then(setRules, (e: unknown) => setError((e as Error)?.message ?? String(e)));
  };
  const setKind = (k: SqlChangeKind, patch: Partial<SqlRules['kinds'][SqlChangeKind]>): void => {
    if (rules) save({ ...rules, kinds: { ...rules.kinds, [k]: { ...rules.kinds[k], ...patch } } });
  };

  const verdict = useMemo(() => {
    if (!rules) return null;
    const c = classifySql(tryEngine, tryText);
    const statements = c.statements.filter((s) => (s.kinds ?? []).length > 0 || s.kind === 'unknown').map((s) => ({ kinds: s.kinds ?? ['other' as const], tables: s.tables, ...(s.noWhere ? { noWhere: true } : {}) }));
    return assessChange(
      { ...rules, on: true },
      {
        statements,
        rows: null,
        rowsHow: 'unknown',
        defaultSchema: tryEngine === 'postgres' ? 'public' : 'dbo',
        name: statements[0]?.tables[0]?.split('.').pop() ?? 'the database',
        index: /\bCREATE\s+(UNIQUE\s+)?(CLUSTERED\s+|NONCLUSTERED\s+)?INDEX\b/i.test(tryText),
        online: /\bCONCURRENTLY\b|\bONLINE\s*=\s*ON\b/i.test(tryText),
      },
      // As if every step were taken: what is left are the rules themselves.
      { now: new Date(), dryRunRows: 0, reason: 'a reason', askReady: true, named: true, writeLoginReady: true },
    );
  }, [rules, tryText, tryEngine]);

  if (!rules) return error ? <p className={styles.error}>{error}</p> : null;

  return (
    <div className={styles.root} aria-label={`Database changes on ${name}`}>
      <div className={styles.head}>
        <span className={styles.title}>Database changes</span>
        <Switch checked={rules.on} label={rules.on ? 'Rules on: every change of a SQL tab goes through them' : 'Off: the level above and the console’s seat belt decide'} onChange={(_, d) => save({ ...rules, on: d.checked })} />
      </div>
      {rules.on && (
        <>
          <span className={styles.note}>The console, a table’s ticket and a definition’s Edit all go through these rules. Reads stay free.</span>
          <div className={styles.grid} role="table" aria-label="Rules by statement">
            <span className={styles.gridHead}>Statement</span>
            <span className={styles.gridHead}>Allowed</span>
            <span className={styles.gridHead}>At most</span>
            <span className={styles.gridHead}>Needs</span>
            <span className={styles.gridHead}>When</span>
            {SQL_CHANGE_KINDS.map((k) => {
              const r = rules.kinds[k];
              const off = r.allow === 'never';
              return (
                <div key={k} role="row" style={{ display: 'contents' }}>
                  <span className={styles.kind}>
                    <span className={styles.mono}>{KIND_WORDS[k][0]}</span>
                    <span className={styles.note}>{KIND_WORDS[k][1]}</span>
                  </span>
                  <span className={styles.seg} role="group" aria-label={`${KIND_WORDS[k][0]}: allowed`}>
                    {(['never', 'asks', 'yes'] as const).map((a) => (
                      <ToggleButton key={a} size="small" checked={r.allow === a} appearance={r.allow === a ? 'primary' : 'secondary'} onClick={() => setKind(k, { allow: a })}>
                        {ALLOW_WORDS[a]}
                      </ToggleButton>
                    ))}
                  </span>
                  <span>
                    {ROW_KINDS.includes(k) ? (
                      <Dropdown
                        size="small"
                        className={styles.small}
                        disabled={off}
                        aria-label={`${KIND_WORDS[k][0]}: rows at most`}
                        value={r.maxRows ? r.maxRows.toLocaleString('en-US') : 'No limit'}
                        selectedOptions={[String(r.maxRows ?? '')]}
                        onOptionSelect={(_, d) => setKind(k, { maxRows: d.optionValue ? Number(d.optionValue) : null })}
                      >
                        <Option value="">No limit</Option>
                        {MAX_ROWS_STEPS.map((m) => (
                          <Option key={m} value={String(m)}>
                            {m.toLocaleString('en-US')}
                          </Option>
                        ))}
                      </Dropdown>
                    ) : (
                      <span className={styles.note}>—</span>
                    )}
                  </span>
                  <span className={styles.needs}>
                    {KIND_NEEDS[k].map((n) => (
                      <ToggleButton
                        key={n}
                        size="small"
                        disabled={off}
                        title={NEED_WORDS[n][1]}
                        checked={r.needs.includes(n)}
                        appearance={r.needs.includes(n) ? 'primary' : 'secondary'}
                        onClick={() => setKind(k, { needs: r.needs.includes(n) ? r.needs.filter((x) => x !== n) : [...r.needs, n] })}
                      >
                        {NEED_WORDS[n][0]}
                      </ToggleButton>
                    ))}
                  </span>
                  <ToggleButton size="small" disabled={off} checked={r.inWindow} appearance={r.inWindow && !off ? 'primary' : 'secondary'} title="Any time, or only in the change window" onClick={() => setKind(k, { inWindow: !r.inWindow })}>
                    {r.inWindow ? 'In the window' : 'Any time'}
                  </ToggleButton>
                </div>
              );
            })}
          </div>

          <span className={styles.section}>Exceptions by object</span>
          <span className={styles.note}>Stronger than the rules above, in both directions: “dbo.AuditLog” never written, “products” up to 5,000 rows…</span>
          {rules.exceptions.map((x, i) => {
            const set = (patch: Partial<typeof x>): void => save({ ...rules, exceptions: rules.exceptions.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
            return (
              <div key={i} className={styles.row}>
                <Input size="small" value={x.object} aria-label="Object" onChange={(_, d) => set({ object: d.value })} />
                <span className={styles.seg}>
                  {(['never', 'asks', 'yes'] as const).map((a) => (
                    <ToggleButton key={a} size="small" checked={x.allow === a} appearance={x.allow === a ? 'primary' : 'secondary'} onClick={() => set({ allow: x.allow === a ? undefined : a })}>
                      {ALLOW_WORDS[a]}
                    </ToggleButton>
                  ))}
                </span>
                <Input
                  size="small"
                  className={styles.small}
                  type="number"
                  value={x.maxRows ? String(x.maxRows) : ''}
                  placeholder="rows"
                  aria-label="Rows at most"
                  onChange={(_, d) => set({ maxRows: d.value ? Number(d.value) : undefined })}
                />
                <Input size="small" value={x.note ?? ''} placeholder="Why (shown in the verdict)" aria-label="Why" onChange={(_, d) => set({ note: d.value || undefined })} />
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove the exception for ${x.object}`} onClick={() => save({ ...rules, exceptions: rules.exceptions.filter((_, j) => j !== i) })} />
              </div>
            );
          })}
          <div>
            <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => save({ ...rules, exceptions: [...rules.exceptions, { object: 'dbo.AuditLog', allow: 'never' }] })}>
              Add an exception
            </Button>
          </div>

          <span className={styles.section}>Change window</span>
          <div className={styles.row}>
            <Switch checked={!!rules.window} label={rules.window ? windowWords(rules.window) : 'Any time'} onChange={(_, d) => save({ ...rules, window: d.checked ? { days: [1, 2, 3, 4, 5], from: '07:00', to: '19:00' } : null })} />
          </div>
          {rules.window && (
            <div className={styles.row}>
              {DAYS.map((d, i) => (
                <ToggleButton
                  key={d}
                  size="small"
                  appearance={rules.window!.days.includes(i) ? 'primary' : 'secondary'}
                  checked={rules.window!.days.includes(i)}
                  onClick={() => save({ ...rules, window: { ...rules.window!, days: rules.window!.days.includes(i) ? rules.window!.days.filter((x) => x !== i) : [...rules.window!.days, i].sort() } })}
                >
                  {d}
                </ToggleButton>
              ))}
              <Input size="small" className={styles.small} type="time" value={rules.window.from} aria-label="From" onChange={(_, d) => d.value && save({ ...rules, window: { ...rules.window!, from: d.value } })} />
              <Input size="small" className={styles.small} type="time" value={rules.window.to} aria-label="To" onChange={(_, d) => d.value && save({ ...rules, window: { ...rules.window!, to: d.value } })} />
              <span className={styles.note}>This computer’s time.</span>
            </div>
          )}
          {rules.freezes.map((f, i) => (
            <div key={i} className={styles.row}>
              <span>
                Freeze {f.from} – {f.to}
                {f.label ? `: ${f.label}` : ''}, the glass only
              </span>
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Remove the freeze" onClick={() => save({ ...rules, freezes: rules.freezes.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <div className={styles.row}>
            <Input size="small" type="date" value={freeze.from} aria-label="Freeze from" onChange={(_, d) => setFreeze({ ...freeze, from: d.value })} />
            <Input size="small" type="date" value={freeze.to} aria-label="Freeze to" onChange={(_, d) => setFreeze({ ...freeze, to: d.value })} />
            <Input size="small" value={freeze.label} placeholder="Black Friday" aria-label="Freeze name" onChange={(_, d) => setFreeze({ ...freeze, label: d.value })} />
            <Button
              size="small"
              disabled={!freeze.from || !freeze.to || freeze.to < freeze.from}
              onClick={() => {
                save({ ...rules, freezes: [...rules.freezes, freeze] });
                setFreeze({ from: '', to: '', label: '' });
              }}
            >
              Add a freeze
            </Button>
          </div>

          <span className={styles.section}>Logins</span>
          <Switch
            checked={rules.writeLogin}
            label="The tab reads with its saved login; a change asks once for a login that writes (kept in memory, opened per statement)"
            onChange={(_, d) => save({ ...rules, writeLogin: d.checked })}
          />
          <span className={styles.note}>Ridestack’s rules hold Ridestack; the server holds everyone: give the saved login reading rights only (db_datareader, or a role with default_transaction_read_only).</span>

          <span className={styles.section}>Try a statement</span>
          <div className={styles.row}>
            {(['sqlserver', 'postgres'] as const).map((e) => (
              <ToggleButton key={e} size="small" checked={tryEngine === e} appearance={tryEngine === e ? 'primary' : 'secondary'} onClick={() => setTryEngine(e)}>
                {e === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'}
              </ToggleButton>
            ))}
            <span className={styles.note}>What {name} would say, as if every step were taken; the rows come from the plan, in a tab.</span>
          </div>
          <Textarea value={tryText} onChange={(_, d) => setTryText(d.value)} aria-label="A statement to try" style={{ fontFamily: tokens.fontFamilyMonospace }} />
          {verdict?.checks.map((c, i) => (
            <div key={i} className={styles.check}>
              <span className={mergeClasses(styles.lamp, styles[c.light])} />
              <span>
                <strong>{c.title}</strong> <span className={styles.note}>{c.text}</span>
              </span>
            </div>
          ))}
        </>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
