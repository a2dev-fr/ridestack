// The Model's migration ticket as a script (lot 4, decision 12A): each change with its risk and
// why, the script Ridestack writes for the engine (one transaction; ONLINE / CONCURRENTLY and a
// large table's key checks after it), a dry run (the transaction rolled back), Apply on this
// connection (through the environment's rules, SqlProdPanel, where it has them: "from a
// migration only" holds an ALTER back until it comes from a workspace's file), Save as a
// migration (plain SQL, Flyway, Liquibase, or beside EF Core) into an open workspace or a file,
// and Compare with another connection (DEV ↔ PROD): the script that aligns it, its drift (what
// only it has) never dropped unless ticked. Ridestack changes the other connection only through
// that connection's own tab.
import { useEffect, useMemo, useState } from 'react';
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
  Radio,
  RadioGroup,
  Select,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { ArrowUndo16Regular, BeakerRegular, Bot16Regular, CheckmarkCircle16Regular, Copy16Regular, Open16Regular, Save16Regular, Warning16Regular } from '@fluentui/react-icons';
import type {
  SavedConnection,
  SqlAssessment,
  SqlCompareResult,
  SqlConsent,
  SqlEngine,
  SqlMigrationHistory,
  SqlMigrationResult,
  SqlModel,
  SqlModelChange,
  SqlWorkspacesState,
} from '../../../shared/types';
import { alignChanges, changeKey, changeText, FORMAT_WORDS, migrationFiles, nextFlywayVersion, planMigration, RISKS, type MigrationFormat, type MigrationPlan } from '../../../shared/sqlModel';
import { flywayMigration } from '../../../shared/sqlWorkspace';
import { allows, lockedMessage } from '../../../shared/environmentRules';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { useSaveFile } from '../../hooks/useSaveFile';
import { CodeEditor } from '../CodeEditor';
import { SqlProdPanel } from './SqlProdPanel';
import { RiskChip } from './SqlRiskChip';
import { runOnConnection } from './sqlRequests';
import { sqlLanguage } from './sqlLanguage';
import { isSqlCancelled, useSqlTab } from './useSql';

const useStyles = makeStyles({
  root: { display: 'flex', flex: 1, minHeight: 0 },
  list: { width: '44%', minWidth: '320px', overflow: 'auto', borderRight: `1px solid ${tokens.colorNeutralStroke2}`, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '8px', '& > *': { flexShrink: 0 } },
  side: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, padding: '12px 14px', gap: '10px', overflow: 'auto' },
  editor: { flex: 1, minHeight: '200px', display: 'flex', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden', '& > *': { flex: 1, minWidth: 0 } },
  title: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  step: { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1 },
  sign: { fontWeight: tokens.fontWeightBold, width: '14px', textAlign: 'center', flexShrink: 0 },
  add: { color: tokens.colorPaletteGreenForeground1 },
  mod: { color: tokens.colorPaletteMarigoldForeground1 },
  drop: { color: tokens.colorPaletteRedForeground1 },
  stepBody: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '3px', fontSize: tokens.fontSizeBase200 },
  stepHead: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontWeight: tokens.fontWeightSemibold },
  actions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  note: { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, fontSize: tokens.fontSizeBase200 },
  noteWarn: { backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  noteOk: { backgroundColor: tokens.colorPaletteGreenBackground1 },
  noteFail: { backgroundColor: tokens.colorPaletteRedBackground1, color: tokens.colorPaletteRedForeground1 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  drift: { color: tokens.colorNeutralForeground3, fontSize: '11px' },
  pre: { margin: 0, whiteSpace: 'pre-wrap', fontFamily: tokens.fontFamilyMonospace, fontSize: '11px' },
});

const SIGN: Record<SqlModelChange['kind'], ['+' | '~' | '−', 'add' | 'mod' | 'drop']> = {
  addTable: ['+', 'add'],
  addColumn: ['+', 'add'],
  addIndex: ['+', 'add'],
  addForeignKey: ['+', 'add'],
  alterColumn: ['~', 'mod'],
  dropTable: ['−', 'drop'],
  dropColumn: ['−', 'drop'],
  dropIndex: ['−', 'drop'],
  dropForeignKey: ['−', 'drop'],
};

interface Props {
  engine: SqlEngine;
  database: string;
  view: 'script' | 'compare';
  changes: SqlModelChange[];
  plan: MigrationPlan;
  factsRead: boolean;
  base: SqlModel;
  edited: SqlModel;
  history: SqlMigrationHistory | null;
  byAssistant: Record<string, string>;
  environmentName?: string;
  savedId?: string;
  onTakeBack: (c: SqlModelChange) => void;
  onApplied: () => void;
}

export function SqlModelScript(props: Props) {
  return props.view === 'compare' ? <Compare {...props} /> : <Script {...props} />;
}

function StepRow({ change, risk, text, by, onTakeBack, picked, onPick, drift }: { change: SqlModelChange; risk: (typeof RISKS)[number]; text: string; by?: string; onTakeBack?: () => void; picked?: boolean; onPick?: (on: boolean) => void; drift?: boolean }) {
  const styles = useStyles();
  const [sign, kind] = SIGN[change.kind];
  return (
    <div className={styles.step}>
      {onPick && <Checkbox aria-label={`Bring ${changeText(change)}`} checked={!!picked} onChange={(_, d) => onPick(!!d.checked)} />}
      <span className={mergeClasses(styles.sign, styles[kind])} aria-hidden="true">
        {drift ? '◂' : sign}
      </span>
      <div className={styles.stepBody}>
        <span className={styles.stepHead}>
          {changeText(change)}
          <RiskChip risk={risk} />
          {by && (
            <Tooltip relationship="description" content={`Proposed by ${by} through Ridestack’s MCP connection: nothing applied`}>
              <span className={styles.muted}>
                <Bot16Regular /> {by}
              </span>
            </Tooltip>
          )}
        </span>
        <span className={styles.muted}>{text}</span>
        {drift && <span className={styles.drift}>Only on the other side: someone may have made it there by hand. Tick it to take it back.</span>}
      </div>
      {onTakeBack && (
        <Tooltip relationship="label" content={`Take « ${changeText(change)} » out of the ticket`}>
          <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} onClick={onTakeBack} />
        </Tooltip>
      )}
    </div>
  );
}

/** The script, read only, coloured. */
function ScriptView({ engine, script }: { engine: SqlEngine; script: string }) {
  const styles = useStyles();
  const dark = useResolvedTheme() === 'dark';
  const language = useMemo(() => sqlLanguage(engine, null), [engine]);
  return (
    <div className={styles.editor}>
      <CodeEditor value={script} onChange={() => undefined} json={false} dark={dark} ariaLabel="The migration script" disabled language={language} />
    </div>
  );
}

function Script({ engine, database, changes, plan, factsRead, history, byAssistant, environmentName, onTakeBack, onApplied }: Props) {
  const styles = useStyles();
  const { api, runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const { rules } = useTabEnvironment();
  const may = allows(rules.allow, 'manage');
  const [prodOn, setProdOn] = useState(false);
  const [consent, setConsent] = useState<SqlConsent>({});
  const [assessment, setAssessment] = useState<SqlAssessment | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<'dry' | 'apply' | null>(null);
  const [dry, setDry] = useState<{ for: string; result: SqlMigrationResult } | null>(null);
  const [typed, setTyped] = useState('');
  const [saving, setSaving] = useState(false);
  const key = JSON.stringify(changes);
  useEffect(() => {
    let live = true;
    api.sqlAssess({ kind: 'console', database, text: '' }).then(
      (a) => live && setProdOn(a.on),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, database]);

  const dryOk = dry?.for === key && dry.result.mode === 'dryRun';
  const failed = dry?.for === key && dry.result.failed ? dry.result.failed : null;
  const needName = !prodOn && rules.confirm;
  const ready = may && changes.length > 0 && !busy && (prodOn ? assessment?.verdict === 'go' : dryOk && (!needName || typed.trim() === database));

  const go = (dryRun: boolean): void => {
    setBusy(dryRun ? 'dry' : 'apply');
    runOp(
      { verb: dryRun ? 'Dry run' : 'Applying migration', label: database },
      (opApi) => opApi.sqlApplyMigration({ database, changes, dryRun, consent: { ...consent, ...(needName ? { typedName: typed.trim() } : {}) } }),
    )
      .then(
        (r) => {
          if (dryRun) {
            setDry({ for: key, result: r });
            if (r.dryRunId) {
              setConsent((c) => ({ ...c, dryRunId: r.dryRunId }));
              setRefresh((n) => n + 1);
            }
            return;
          }
          if (r.failed) {
            notify.done(
              r.mode === 'applied' ? `Applied on ${database}, except a statement after the transaction` : `Nothing changed on ${database}`,
              `${r.failed.message} · ${r.failed.statement.split('\n')[0].slice(0, 120)}`,
            );
          } else notify.done(`Schema changed on ${database}${environmentName ? ` · ${environmentName}` : ''}`, `${r.statements} statement${r.statements === 1 ? '' : 's'} applied in ${(r.ms / 1000).toFixed(1)} s${r.journalId ? ', kept in the journal' : ''}.`);
          setTyped('');
          setConsent({});
          setDry(null);
          onApplied();
        },
        (err: unknown) => {
          if (!isSqlCancelled(err)) report(err, { source: 'sql', message: dryRun ? 'The dry run couldn’t run' : 'The migration couldn’t be applied', toast: { title: dryRun ? 'Couldn’t try it' : 'Couldn’t apply it' } });
        },
      )
      .finally(() => setBusy(null));
  };

  const copy = (): void => {
    electronAPI.copyText(plan.script).then(
      () => notify.done('Copied the script'),
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t copy the script', toast: { title: 'Couldn’t copy' } }),
    );
  };

  const tool = history?.tool === 'ef' ? 'EF Core' : history?.tool === 'flyway' ? 'Flyway' : null;

  return (
    <div className={styles.root}>
      <div className={styles.list}>
        <span className={styles.title}>
          The changes · {changes.length}, in the order Ridestack runs them
        </span>
        {changes.length === 0 && <span className={styles.muted}>The ticket is empty: change the model, or compare it with another connection.</span>}
        {!factsRead && changes.length > 0 && <Spinner size="extra-tiny" label="Reading rows and NULLs for the risks…" />}
        {plan.steps.map((s) => (
          <StepRow key={changeKey(s.change)} change={s.change} risk={s.risk} text={s.text} by={byAssistant[changeKey(s.change)]} onTakeBack={() => onTakeBack(s.change)} />
        ))}
      </div>
      <div className={styles.side}>
        <span className={styles.title}>The migration script · {engine === 'postgres' ? 'PostgreSQL' : 'T-SQL'}</span>
        <span className={styles.muted}>
          {engine === 'postgres'
            ? 'PostgreSQL runs DDL in a transaction: all or nothing. CREATE INDEX CONCURRENTLY and VALIDATE CONSTRAINT run after it, on their own.'
            : 'SET XACT_ABORT ON: the first error rolls the whole transaction back. Online index builds and key checks run on their own after it.'}
        </span>
        <ScriptView engine={engine} script={plan.script} />
        {tool && (
          <div className={mergeClasses(styles.note, styles.noteWarn)}>
            <Warning16Regular />
            <span>
              {database} is managed by {tool}: a change applied here isn’t in {tool === 'EF Core' ? 'the code' : 'the repository'}. Save it as a migration{tool === 'EF Core' ? ' (and make it in the code)' : ', then run it from the workspace'}.
            </span>
          </div>
        )}
        {failed && (
          <div className={mergeClasses(styles.note, styles.noteFail)} role="alert">
            <Warning16Regular />
            <span>
              Would fail at statement {failed.index + 1}: {failed.message} Nothing was applied; the transaction was rolled back.
            </span>
          </div>
        )}
        {dryOk && dry && (
          <div className={mergeClasses(styles.note, styles.noteOk)} role="status">
            <CheckmarkCircle16Regular />
            <span>
              Dry run: all {dry.result.statements} statement{dry.result.statements === 1 ? '' : 's'} of the transaction would succeed on {database}, rolled back in {(dry.result.ms / 1000).toFixed(1)} s.
              {dry.result.notTried ? ` ${dry.result.notTried} after it (ONLINE, CONCURRENTLY, a key’s check) can’t be tried: they run once it is kept.` : ''}
            </span>
          </div>
        )}
        {!may && <span className={styles.muted}>{lockedMessage(environmentName)}</span>}
        {prodOn && may && changes.length > 0 && (
          <SqlProdPanel req={{ kind: 'migration', database, changes }} consent={consent} onConsent={setConsent} onAssessment={setAssessment} refresh={refresh} />
        )}
        {needName && may && dryOk && (
          <Field label={`Type ${database} to apply it`}>
            <Input value={typed} onChange={(_, d) => setTyped(d.value)} />
          </Field>
        )}
        <div className={styles.actions}>
          <Tooltip relationship="description" content="Runs the transaction and rolls it back: what would fail, fails now">
            <Button icon={busy === 'dry' ? <Spinner size="extra-tiny" /> : <BeakerRegular />} disabled={!may || changes.length === 0 || !!busy} onClick={() => go(true)}>
              Dry run
            </Button>
          </Tooltip>
          <Tooltip relationship="description" content={!may ? lockedMessage(environmentName) : !prodOn && !dryOk ? 'Dry run first' : `Apply on ${database}, in one transaction`}>
            <Button appearance={tool ? 'secondary' : 'primary'} disabled={!ready} onClick={() => go(false)}>
              {busy === 'apply' ? <Spinner size="extra-tiny" /> : null}
              {tool ? 'Apply anyway' : `Apply on ${database}`}
            </Button>
          </Tooltip>
          <Button appearance={tool ? 'primary' : 'secondary'} icon={<Save16Regular />} disabled={changes.length === 0} onClick={() => setSaving(true)}>
            Save as a migration…
          </Button>
          <Button appearance="subtle" icon={<Copy16Regular />} disabled={changes.length === 0} onClick={copy}>
            Copy
          </Button>
        </div>
      </div>
      {saving && <SaveMigrationDialog engine={engine} plan={plan} history={history} database={database} onClose={() => setSaving(false)} />}
    </div>
  );
}

// ─── Save as a migration ────────────────────────────────────────────────────────────────────

function SaveMigrationDialog({ engine, plan, history, database, onClose }: { engine: SqlEngine; plan: MigrationPlan; history: SqlMigrationHistory | null; database: string; onClose: () => void }) {
  const styles = useStyles();
  const { report } = useErrors();
  const notify = useNotify();
  const saveFile = useSaveFile();
  const [state, setState] = useState<SqlWorkspacesState | null>(null);
  const [where, setWhere] = useState<string>('file');
  const [format, setFormat] = useState<MigrationFormat>(history?.tool === 'ef' ? 'ef' : history?.tool === 'flyway' ? 'flyway' : 'sql');
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('');
  const [versions, setVersions] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    electronAPI.wsState().then(
      (s) => {
        setState(s);
        if (s.open[0]) setWhere(s.open[0].id);
      },
      () => setState({ open: [], recents: [] }),
    );
  }, []);
  // The workspace's migrations folder and its Flyway versions.
  useEffect(() => {
    if (where === 'file') return;
    let live = true;
    electronAPI.wsView(where).then(
      (v) => {
        if (!live) return;
        const tool = v.migrations?.tool;
        if (tool === 'flyway' || tool === 'ef' || tool === 'liquibase' || tool === 'sql') setFormat(tool === 'ef' ? 'ef' : tool);
        setFolder(v.migrations?.path ?? (engine === 'postgres' ? 'db/migration' : 'db/migration'));
        setVersions(v.files.map((f) => flywayMigration(f.path)?.version).filter((x): x is string => !!x));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [where, engine]);
  const version = nextFlywayVersion(versions);
  const files = useMemo(
    () => migrationFiles(plan, format, { title: title.trim() || `Changes of ${database}`, folder: where === 'file' ? '' : format === 'ef' ? folder.replace(/\/?Migrations$/i, '') + '/db/scripts' : folder, version, at: new Date() }),
    [plan, format, title, folder, where, version, database],
  );
  const save = (): void => {
    setBusy(true);
    const done = (text: string): void => {
      notify.done(text, format === 'ef' ? 'EF Core owns the model: make the same change in the code (dotnet ef migrations add); the script is there to compare.' : undefined);
      onClose();
    };
    if (where === 'file') {
      const f = files[0];
      void saveFile(f.path.split('/').pop() ?? 'migration.sql', f.text, 'the migration').then((r) => {
        setBusy(false);
        if (r.saved) done('Saved the migration');
      });
      return;
    }
    electronAPI
      .wsCreateFiles({ workspaceId: where, files: files.map((f) => ({ path: f.path.replace(/^\/+/, ''), text: f.text })) })
      .then(
        () => done(`Saved ${files.filter((f) => !f.path.endsWith('.conf')).map((f) => f.path.split('/').pop()).join(' and ')} in ${state?.open.find((w) => w.id === where)?.name ?? 'the workspace'}`),
        (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t save the migration', toast: { title: 'Couldn’t save it' } }),
      )
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: '640px' }}>
        <DialogBody>
          <DialogTitle>Save as a migration</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <Field label="What it does" hint="It names the file.">
              <Input autoFocus value={title} placeholder={`Changes of ${database}`} onChange={(_, d) => setTitle(d.value)} />
            </Field>
            <Field label="Where">
              <Select value={where} onChange={(_, d) => setWhere(d.value)}>
                {(state?.open ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    Workspace {w.name} ({w.path})
                  </option>
                ))}
                <option value="file">A file I choose…</option>
              </Select>
            </Field>
            {where !== 'file' && (
              <Field label="Folder, in the workspace">
                <Input value={folder} onChange={(_, d) => setFolder(d.value)} />
              </Field>
            )}
            <Field label="Format">
              <RadioGroup value={format} onChange={(_, d) => setFormat(d.value as MigrationFormat)} layout="horizontal">
                {(['sql', 'flyway', 'liquibase', 'ef'] as const)
                  .filter((f) => where !== 'file' || f !== 'flyway' || plan.after.length === 0)
                  .map((f) => (
                    <Radio key={f} value={f} label={FORMAT_WORDS[f]} />
                  ))}
              </RadioGroup>
            </Field>
            <span className={styles.muted}>
              {files.map((f) => f.path).join(' · ')}
            </span>
            <pre className={styles.pre} style={{ maxHeight: '180px', overflow: 'auto' }}>
              {files[0]?.text}
            </pre>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" icon={<Save16Regular />} disabled={busy || files.length === 0} onClick={save}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

// ─── DEV ↔ PROD ─────────────────────────────────────────────────────────────────────────────

function Compare({ engine, database, edited, savedId, environmentName }: Props) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const [saved, setSaved] = useState<SavedConnection[]>([]);
  const [other, setOther] = useState('');
  const [otherDb, setOtherDb] = useState(database);
  const [read, setRead] = useState<SqlCompareResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    electronAPI.listConnections().then(
      (list) => {
        const fit = list.filter((c) => c.broker === engine && c.id !== savedId && !c.unreadable);
        setSaved(fit);
        setOther((o) => o || (fit.find((c) => /prod/i.test(c.label)) ?? fit[0])?.id || '');
      },
      () => undefined,
    );
  }, [engine, savedId]);
  const compare = (): void => {
    if (!other) return;
    const otherLabel = saved.find((c) => c.id === other)?.label ?? otherDb;
    setBusy(true);
    runOp({ verb: 'Comparing', label: otherLabel }, (opApi) => opApi.sqlCompare(other, otherDb))
      .then(
        (r) => {
          setRead(r);
          setPicked({});
        },
        (err: unknown) => {
          if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t read the other connection', toast: { title: 'Couldn’t compare' } });
        },
      )
      .finally(() => setBusy(false));
  };
  const aligned = useMemo(() => (read ? alignChanges(read.model, edited) : []), [read, edited]);
  const chosen = aligned.filter((a) => picked[changeKey(a.change)] ?? !a.drift).map((a) => a.change);
  const plan = useMemo(() => planMigration(engine, chosen, read?.facts ?? { rows: {}, nulls: {}, online: false, metadataDefaults: false }), [engine, chosen, read]);
  const all = useMemo(() => (read ? planMigration(engine, aligned.map((a) => a.change), read.facts) : null), [engine, aligned, read]);
  const riskOf = (c: SqlModelChange) => all?.steps.find((s) => changeKey(s.change) === changeKey(c));
  const drifts = aligned.filter((a) => a.drift).length;
  const label = read?.label ?? saved.find((c) => c.id === other)?.label ?? 'the other connection';
  return (
    <div className={styles.root}>
      <div className={styles.list}>
        <span className={styles.title}>
          {database}
          {environmentName ? ` · ${environmentName}` : ''} → another connection
        </span>
        <div className={styles.row}>
          <Select aria-label="The connection to compare with" value={other} onChange={(_, d) => setOther(d.value)}>
            {saved.length === 0 && <option value="">No other {engine === 'postgres' ? 'PostgreSQL' : 'SQL Server'} connection saved</option>}
            {saved.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
          <Input aria-label="Its database" value={otherDb} onChange={(_, d) => setOtherDb(d.value)} style={{ width: '140px' }} />
          <Button appearance="primary" disabled={!other || busy} onClick={compare}>
            {busy ? <Spinner size="extra-tiny" /> : null}
            {read ? 'Compare again' : 'Compare'}
          </Button>
        </div>
        <span className={styles.muted}>Ridestack reads the other connection’s schema, nothing else, and never changes it from here.</span>
        {read && (
          <>
            <span className={styles.title}>
              {aligned.length - drifts} to bring over · {drifts} only in {label} (drift)
            </span>
            {aligned.length === 0 && <span className={styles.muted}>Same schema: nothing to align.</span>}
            {aligned.map((a) => {
              const k = changeKey(a.change);
              const step = riskOf(a.change);
              return (
                <StepRow
                  key={k}
                  change={a.change}
                  risk={step?.risk ?? 'instant'}
                  text={step?.text ?? ''}
                  drift={a.drift}
                  picked={picked[k] ?? !a.drift}
                  onPick={(on) => setPicked((p) => ({ ...p, [k]: on }))}
                />
              );
            })}
            {drifts > 0 && <span className={styles.muted}>Drift (only in {label}) is never dropped by default: it may be someone’s hotfix. Tick it to bring {label} back to the model.</span>}
          </>
        )}
      </div>
      <div className={styles.side}>
        <span className={styles.title}>The script that aligns {label}</span>
        <ScriptView engine={engine} script={read ? (chosen.length ? plan.script : `-- Nothing ticked: ${label} stays as it is.`) : '-- Compare first.'} />
        <div className={styles.actions}>
          <Button appearance="primary" icon={<Save16Regular />} disabled={chosen.length === 0} onClick={() => setSaving(true)}>
            Save as a migration…
          </Button>
          <Tooltip relationship="description" content={`Opens the script in ${label}’s console, in its own tab: its environment’s rules decide there`}>
            <Button
              icon={<Open16Regular />}
              disabled={chosen.length === 0 || !other}
              onClick={() => {
                runOnConnection(other, { kind: 'console', request: { database: otherDb, text: plan.script } });
                notify.done(`Opened in ${label}’s console`, 'Its environment’s rules decide what runs there.');
              }}
            >
              Open in {label}’s console
            </Button>
          </Tooltip>
          <Button
            appearance="subtle"
            icon={<Copy16Regular />}
            disabled={chosen.length === 0}
            onClick={() =>
              electronAPI.copyText(plan.script).then(
                () => notify.done('Copied the script'),
                (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t copy the script', toast: { title: 'Couldn’t copy' } }),
              )
            }
          >
            Copy
          </Button>
        </div>
      </div>
      {saving && <SaveMigrationDialog engine={engine} plan={plan} history={null} database={otherDb} onClose={() => setSaving(false)} />}
    </div>
  );
}
