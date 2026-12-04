// A view's or routine's definition and its versions (decision 16A, the Object board): Definition
// (as the server keeps it), Edit (CodeEditor, the changed lines marked; Dry run in a transaction
// rolled back; Apply as ALTER or CREATE OR REPLACE, the current version kept first), Diff (the
// edit, or a kept version, against the current one) and Versions (kept on this computer by main,
// sql/versions.ts: before each Apply and by hand with Keep the current version).
import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Skeleton, SkeletonItem, Spinner, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowUndo16Regular, BeakerRegular, CheckmarkCircle16Regular, History16Regular, Edit16Regular, Warning16Regular, Save16Regular } from '@fluentui/react-icons';
import type { SqlAssessment, SqlChangeResult, SqlConsent, SqlEngine, SqlObjectKind, SqlObjectVersion } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { useAllowed } from '../../hooks/useTabEnvironment';
import { diffLines, type DiffLine } from '../../lineDiff';
import { CodeEditor } from '../CodeEditor';
import { LoadError } from '../LoadError';
import { useNameConfirmation } from '../NameConfirmation';
import { SqlProdPanel } from './SqlProdPanel';
import { sqlLanguage } from './sqlLanguage';
import { isSqlCancelled, useSqlTab } from './useSql';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: '8px' },
  bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  line: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
  },
  ok: { ...shorthands.borderColor(tokens.colorPaletteGreenBorder1), backgroundColor: tokens.colorPaletteGreenBackground1 },
  dry: { ...shorthands.borderColor(tokens.colorPaletteTealBorderActive) },
  bad: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2), backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  diff: { flex: 1, minHeight: 0, overflow: 'auto', margin: 0, fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}` },
  dl: { display: 'flex', whiteSpace: 'pre', minHeight: '18px' },
  dn: { width: '42px', flexShrink: 0, textAlign: 'right', paddingRight: '8px', color: tokens.colorNeutralForeground4, userSelect: 'none' },
  add: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteGreenBackground2} 80%, transparent)` },
  del: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedBackground2} 80%, transparent)`, textDecorationLine: 'line-through' },
  versions: { display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto' },
  version: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
  },
  when: { fontVariantNumeric: 'tabular-nums', minWidth: '140px' },
  vnote: { color: tokens.colorNeutralForeground3, flex: 1 },
});

export type DefinitionView = 'ddl' | 'edit' | 'diff' | 'versions';

interface Props {
  engine: SqlEngine;
  database: string;
  schema: string;
  name: string;
  kind: SqlObjectKind;
  view: DefinitionView;
  onView: (v: DefinitionView) => void;
}

const when = (at: number): string => {
  const d = new Date(at);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

function DiffView({ lines }: { lines: DiffLine[] | null }) {
  const styles = useStyles();
  if (!lines) return <div className={styles.note}>Too far apart to compare line by line.</div>;
  return (
    <pre className={styles.diff} aria-label="Differences">
      {lines.map((l, i) => (
        <div key={i} className={mergeClasses(styles.dl, l.kind === 'add' && styles.add, l.kind === 'del' && styles.del)}>
          <span className={styles.dn}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : (l.now ?? '')}</span>
          {l.text}
        </div>
      ))}
    </pre>
  );
}

export function SqlDefinition({ engine, database, schema, name, kind, view, onView }: Props) {
  const styles = useStyles();
  const { api, runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const dark = useResolvedTheme() === 'dark';
  const allowed = useAllowed();
  const lock = allowed.locked('manage');
  const language = useMemo(() => sqlLanguage(engine, null), [engine]);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState<'dry' | 'apply' | 'keep' | null>(null);
  const [outcome, setOutcome] = useState<{ result?: SqlChangeResult; error?: string } | null>(null);
  const [versions, setVersions] = useState<SqlObjectVersion[] | null>(null);
  const [against, setAgainst] = useState<SqlObjectVersion | null>(null);
  // The environment's rules for database changes (17A): their panel replaces the name to type.
  const [consent, setConsent] = useState<SqlConsent>({});
  const [rules, setRules] = useState<SqlAssessment | null>(null);
  const [refresh, setRefresh] = useState(0);
  const prod = rules?.on === true;
  const confirm = useNameConfirmation(prod ? undefined : name, view === 'edit');

  useEffect(() => {
    let live = true;
    runOp({ verb: 'Reading definition', label: `${schema}.${name}` }, (opApi) => opApi.sqlDdl(database, schema, name, kind)).then(
      (t) => {
        if (!live) return;
        setCurrent(t);
        setDraft((d) => d ?? t);
      },
      (err: unknown) => {
        if (!live) return;
        setError(isSqlCancelled(err) ? asAppError(err, 'sqlDdl') : report(err, { source: 'sql', message: `Couldn’t read the definition of ${schema}.${name}` }));
      },
    );
    return () => {
      live = false;
    };
  }, [runOp, database, schema, name, kind, report, attempt]);

  const readVersions = (): void => {
    api.sqlVersions(database, schema, name).then(setVersions, (err: unknown) => {
      report(err, { source: 'sql', message: 'Couldn’t read the versions kept', toast: { title: 'Couldn’t read the versions' } });
      setVersions([]);
    });
  };
  useEffect(() => {
    if (view === 'versions' || view === 'diff') readVersions();
    // readVersions reads the same inputs as the effect's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, database, schema, name]);

  if (error) return <LoadError size="page" title="Couldn’t read the definition" error={error} onRetry={() => { setError(null); setAttempt((a) => a + 1); }} />;
  if (current === null || draft === null) {
    return (
      <div className={styles.root}>
        <Skeleton aria-label="Reading the definition" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {[50, 70, 64, 40].map((w, i) => (
            <SkeletonItem key={i} shape="rectangle" size={16} style={{ width: `${w}%` }} />
          ))}
        </Skeleton>
      </div>
    );
  }

  const changed = draft !== current;

  const keepNow = (): void => {
    setBusy('keep');
    runOp({ verb: 'Saving version', label: `${schema}.${name}` }, (opApi) => opApi.sqlKeepVersion(database, schema, name, kind)).then(
      (v) => {
        setBusy(null);
        notify.done('The current version is kept', `${when(v.at)}, on this computer: Versions puts it back.`);
        if (versions) readVersions();
      },
      (err: unknown) => {
        setBusy(null);
        if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t keep the version', toast: { title: 'Couldn’t keep the version' } });
      },
    );
  };

  const go = (dryRun: boolean): void => {
    setBusy(dryRun ? 'dry' : 'apply');
    setOutcome(null);
    runOp(
      { verb: dryRun ? 'Dry run' : 'Applying definition', label: `${schema}.${name}` },
      (opApi) => opApi.sqlApplyDefinition({ database, schema, name, kind, text: draft, dryRun, keep, consent: { ...consent, ...(confirm.required ? { typedName: name } : {}) } }),
    ).then(
      (r) => {
        setBusy(null);
        setOutcome({ result: r });
        if (r.mode === 'dryRun' && r.dryRunId) {
          setConsent((c) => ({ ...c, dryRunId: r.dryRunId }));
          setRefresh((x) => x + 1);
        }
        if (r.mode === 'applied') setConsent({});
        if (r.mode === 'applied') {
          notify.done(`${name} is changed`, keep ? 'The version before is kept: Versions puts it back.' : undefined);
          setDraft(null);
          setCurrent(null);
          setAttempt((a) => a + 1);
          setVersions(null);
        }
      },
      (err: unknown) => {
        setBusy(null);
        if (isSqlCancelled(err)) {
          setOutcome({ error: 'Stopped.' });
          return;
        }
        setOutcome({ error: report(err, { source: 'sql', message: dryRun ? `The dry run of ${name} failed` : `${name} wasn’t changed` }).message });
      },
    );
  };

  const lockText = lock ? `${lock.title}: ${lock.detail}` : undefined;

  if (view === 'ddl') {
    return (
      <div className={styles.root}>
        <div className={styles.bar}>
          <Tooltip relationship="description" content={lockText ?? 'Change the definition: tried first, the current version kept'}>
            <Button size="small" icon={<Edit16Regular />} disabled={!!lock} onClick={() => onView('edit')}>
              Edit
            </Button>
          </Tooltip>
          <Tooltip relationship="description" content="Keeps this definition on this computer: Versions puts it back">
            <Button size="small" icon={busy === 'keep' ? <Spinner size="tiny" /> : <Save16Regular />} disabled={!!busy} onClick={keepNow}>
              Keep the current version
            </Button>
          </Tooltip>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <CodeEditor value={current} onChange={() => undefined} json={false} language={language} dark={dark} ariaLabel={`Definition of ${name}`} disabled />
        </div>
        <span className={styles.note}>As the server keeps it.</span>
      </div>
    );
  }

  if (view === 'edit') {
    return (
      <div className={styles.root}>
        {confirm.bar}
        <div className={styles.bar}>
          <Button size="small" icon={busy === 'dry' ? <Spinner size="tiny" /> : <BeakerRegular />} disabled={!!busy || !changed || !!lock} onClick={() => go(true)}>
            Dry run
          </Button>
          <Tooltip relationship="description" content={lockText ?? (engine === 'sqlserver' ? 'Sent as ALTER, in one transaction' : 'Sent as CREATE OR REPLACE, in one transaction')}>
            <Button
              size="small"
              appearance="primary"
              icon={busy === 'apply' ? <Spinner size="tiny" /> : <CheckmarkCircle16Regular />}
              disabled={!!busy || !changed || !!lock || !confirm.satisfied || (prod && rules?.verdict !== 'go')}
              onClick={() => go(false)}
            >
              Apply
            </Button>
          </Tooltip>
          <Checkbox label="Keep the current version first" checked={keep} onChange={(_, d) => setKeep(!!d.checked)} />
          <span style={{ flex: 1 }} />
          <Button size="small" appearance="subtle" disabled={!changed} onClick={() => onView('diff')}>
            Diff
          </Button>
          <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} disabled={!changed || !!busy} onClick={() => setDraft(current)}>
            Revert
          </Button>
        </div>
        {outcome?.result?.mode === 'dryRun' && (
          <div className={mergeClasses(styles.line, styles.dry)} role="status">
            <ArrowUndo16Regular />
            Dry run: the server takes it · rolled back in {outcome.result.ms} ms
          </div>
        )}
        {outcome?.result?.mode === 'applied' && (
          <div className={mergeClasses(styles.line, styles.ok)} role="status">
            <CheckmarkCircle16Regular />
            Applied in {outcome.result.ms} ms
          </div>
        )}
        {outcome?.error && (
          <div className={mergeClasses(styles.line, styles.bad)} role="alert">
            <Warning16Regular />
            {outcome.error}
          </div>
        )}
        <div style={{ flex: 1, minHeight: 0 }}>
          <CodeEditor value={draft} onChange={setDraft} original={current} json={false} language={language} dark={dark} ariaLabel={`New definition of ${name}`} />
        </div>
        {changed && (
          <SqlProdPanel
            req={{ kind: 'definition', change: { database, schema, name, kind, text: draft, dryRun: false, keep } }}
            consent={consent}
            onConsent={setConsent}
            onAssessment={setRules}
            refresh={refresh}
          />
        )}
        {confirm.field}
      </div>
    );
  }

  if (view === 'diff') {
    const base = against?.definition ?? current;
    const other = against ? current : draft;
    return (
      <div className={styles.root}>
        <div className={styles.bar}>
          <span className={styles.note}>{against ? `The version of ${when(against.at)} (−) against the current one (+)` : changed ? 'The current definition (−) against your edit (+)' : 'Nothing is edited yet: pick a version to compare it with the current one.'}</span>
          <span style={{ flex: 1 }} />
          {against && (
            <Button size="small" appearance="subtle" onClick={() => setAgainst(null)}>
              Against my edit
            </Button>
          )}
        </div>
        <DiffView lines={diffLines(base, other)} />
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <History16Regular />
        <span className={styles.note}>Kept on this computer, before each Apply and when you keep the current version: 50 per object.</span>
        <span style={{ flex: 1 }} />
        <Button size="small" icon={busy === 'keep' ? <Spinner size="tiny" /> : <Save16Regular />} disabled={!!busy} onClick={keepNow}>
          Keep the current version
        </Button>
      </div>
      {versions === null ? (
        <Spinner size="tiny" label="Reading the versions…" />
      ) : versions.length === 0 ? (
        <div className={styles.note}>No version kept yet.</div>
      ) : (
        <div className={styles.versions}>
          {versions.map((v) => (
            <div key={v.id} className={styles.version}>
              <span className={styles.when}>{when(v.at)}</span>
              <span className={styles.vnote}>
                {v.note}
                {v.definition === current ? ' · the current one' : ''}
              </span>
              <Button
                size="small"
                appearance="subtle"
                disabled={v.definition === current}
                onClick={() => {
                  setAgainst(v);
                  onView('diff');
                }}
              >
                Diff
              </Button>
              <Tooltip relationship="description" content={lockText ?? 'Into Edit, to try and apply'}>
                <Button
                  size="small"
                  appearance="subtle"
                  disabled={v.definition === current || !!lock}
                  onClick={() => {
                    setDraft(v.definition);
                    onView('edit');
                  }}
                >
                  Put it back…
                </Button>
              </Tooltip>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
