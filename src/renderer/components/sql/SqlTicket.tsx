// The ticket of a table's edits (decision 4A): the bar under the table while changes wait, the
// review (the SQL as it will run, a dry run in a transaction rolled back with its rows counted,
// the name typed where the environment asks, Apply in one transaction; where the environment has
// rules for database changes, the PROD panel's lights and steps instead, SqlProdPanel), and the
// preview of rows dropped from a file. Main checks every row by its version (shared/sqlPaging.ts buildEdit), and
// gives back the return ticket that undoes it while nobody changed those rows.
import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { ArrowUndo16Regular, BeakerRegular, CheckmarkCircle16Regular, Receipt20Regular, Warning16Regular } from '@fluentui/react-icons';
import type { SqlAssessment, SqlChangeResult, SqlConsent, SqlEdit, SqlEngine, SqlTableDetails, SqlTicket } from '../../../shared/types';
import { ticketScript } from '../../../shared/sqlPaging';
import type { ImportPlan } from '../../../shared/sqlImport';
import { useErrors } from '../../hooks/useErrors';
import { useNameConfirmation } from '../NameConfirmation';
import { SqlProdPanel } from './SqlProdPanel';
import { isSqlCancelled, useSqlTab } from './useSql';

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minHeight: '36px',
    padding: '0 18px',
    borderTop: `1px solid ${tokens.colorBrandStroke2}`,
    backgroundColor: tokens.colorBrandBackground2,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorBrandForeground2,
  },
  barTitle: { fontWeight: tokens.fontWeightSemibold },
  counts: { color: tokens.colorNeutralForeground2 },
  script: {
    margin: 0,
    maxHeight: '260px',
    overflow: 'auto',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11.5px',
    whiteSpace: 'pre',
  },
  line: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginTop: '12px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
  },
  dry: { ...shorthands.borderColor(tokens.colorPaletteTealBorderActive) },
  stop: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2), backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  conflicts: { margin: '6px 0 0 24px', padding: 0, fontSize: tokens.fontSizeBase200 },
  note: { marginTop: '10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  list: { margin: '4px 0 0', paddingLeft: '18px', fontSize: tokens.fontSizeBase200 },
});

/** "2 changed, 1 deleted, 3 added". */
export function ticketCounts(edits: SqlEdit[]): string {
  const n = (k: SqlEdit['kind']): number => edits.filter((e) => e.kind === k).length;
  const parts = [n('update') && `${n('update')} changed`, n('delete') && `${n('delete')} deleted`, n('insert') && `${n('insert')} added`].filter(Boolean);
  return parts.join(', ');
}

export function TicketBar({ edits, table, onReview, onDiscard }: { edits: SqlEdit[]; table: string; onReview: () => void; onDiscard: () => void }) {
  const styles = useStyles();
  return (
    <div className={styles.bar} role="region" aria-label="The ticket">
      <Receipt20Regular />
      <span className={styles.barTitle}>
        Ticket · {edits.length} change{edits.length === 1 ? '' : 's'} on {table}
      </span>
      <span className={styles.counts}>{ticketCounts(edits)}</span>
      {/* On the left: the receipts and toasts come at the bottom right. */}
      <Button size="small" appearance="primary" onClick={onReview}>
        Review the ticket
      </Button>
      <Button size="small" appearance="subtle" onClick={onDiscard}>
        Discard
      </Button>
    </div>
  );
}

interface ReviewProps {
  open: boolean;
  engine: SqlEngine;
  details: SqlTableDetails;
  ticket: SqlTicket;
  onClose: () => void;
  /** Applied: the result (its return ticket). */
  onApplied: (result: SqlChangeResult, ticket: SqlTicket) => void;
}

/** The review: the SQL, Dry run, the name where asked, Apply. */
export function TicketReview({ open, engine, details, ticket, onClose, onApplied }: ReviewProps) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const [busy, setBusy] = useState<'dry' | 'apply' | null>(null);
  const [dry, setDry] = useState<SqlChangeResult | null>(null);
  const [stopped, setStopped] = useState<SqlChangeResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [consent, setConsent] = useState<SqlConsent>({});
  const [rules, setRules] = useState<SqlAssessment | null>(null);
  const [refresh, setRefresh] = useState(0);
  const prod = rules?.on === true;
  const confirm = useNameConfirmation(prod ? undefined : details.name, open);
  // Each opening starts again.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setDry(null);
    setStopped(null);
    setFailed(null);
    setConsent({});
  }
  let script = '';
  let scriptError: string | null = null;
  try {
    script = ticketScript(engine, details, ticket);
  } catch (e) {
    scriptError = (e as Error).message;
  }

  const go = (dryRun: boolean): void => {
    setBusy(dryRun ? 'dry' : 'apply');
    setFailed(null);
    runOp(
      { verb: dryRun ? 'Dry run' : 'Applying ticket', label: details.name },
      (opApi) => opApi.sqlApplyTicket(ticket, dryRun, { ...consent, ...(confirm.required ? { typedName: details.name } : {}), ...(dry?.dryRunId ? { dryRunId: dry.dryRunId } : {}) }),
    ).then(
      (r) => {
        setBusy(null);
        if (r.mode === 'stopped') {
          setStopped(r);
          setDry(null);
        } else if (r.mode === 'dryRun') {
          setDry(r);
          setStopped(null);
          if (r.dryRunId) setConsent((c) => ({ ...c, dryRunId: r.dryRunId }));
          setRefresh((x) => x + 1);
        } else onApplied(r, ticket);
      },
      (err: unknown) => {
        setBusy(null);
        if (isSqlCancelled(err)) {
          setFailed('Stopped.');
          return;
        }
        setFailed(report(err, { source: 'sql', message: dryRun ? `The dry run of the ticket on ${details.name} failed` : `The ticket on ${details.name} wasn’t applied` }).message);
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface style={{ maxWidth: '760px' }}>
        <DialogBody>
          <DialogTitle>{ticket.undo ? `Undo on ${details.name}` : `Review the ticket · ${ticket.edits.length} change${ticket.edits.length === 1 ? '' : 's'} on ${details.name}`}</DialogTitle>
          <DialogContent>
            {confirm.bar}
            {scriptError ? <div className={mergeClasses(styles.line, styles.stop)}>{scriptError}</div> : <pre className={styles.script} aria-label="The SQL of the ticket">{script}</pre>}
            <div className={styles.note}>
              Every row is named by its key{details.versionColumn ? ` and changed only while its ${details.versionColumn} is the one read` : ', and changed only while its values are the ones shown'}: a row someone changed since stops the ticket, and nothing is kept.
            </div>
            {dry && (
              <div className={mergeClasses(styles.line, styles.dry)} role="status">
                <ArrowUndo16Regular />
                <span>
                  <strong>Dry run: {dry.rows.toLocaleString('en-US')} row{dry.rows === 1 ? '' : 's'} would change</strong> · 0 conflicts · rolled back in {dry.ms} ms
                </span>
              </div>
            )}
            {stopped && (
              <div className={mergeClasses(styles.line, styles.stop)} role="alert" style={{ display: 'block' }}>
                <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                  <Warning16Regular />
                  {stopped.stop?.text}
                </span>
                {stopped.conflicts.length > 0 && (
                  <ul className={styles.conflicts}>
                    {stopped.conflicts.slice(0, 8).map((c) => (
                      <li key={c.edit}>
                        Change {c.edit + 1}: {c.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {failed && (
              <div className={mergeClasses(styles.line, styles.stop)} role="alert">
                <Warning16Regular />
                {failed}
              </div>
            )}
            {ticket.edits.some((e) => e.kind === 'delete') && details.referencedBy.some((f) => /CASCADE/i.test(f.onDelete ?? '')) && (
              <div className={mergeClasses(styles.line, styles.stop)}>
                <Warning16Regular />
                Deleting here deletes rows of {[...new Set(details.referencedBy.filter((f) => /CASCADE/i.test(f.onDelete ?? '')).map((f) => f.table))].join(', ')} too (ON DELETE CASCADE): the return ticket puts back the rows of {details.name} only.
              </div>
            )}
            {!ticket.undo && <div className={styles.note}>Ridestack keeps the opposite statements: one click undoes the ticket while nobody else has changed those rows.</div>}
            {open && <SqlProdPanel req={{ kind: 'ticket', ticket }} consent={consent} onConsent={setConsent} onAssessment={setRules} refresh={refresh} />}
            {confirm.field}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={!!busy} onClick={onClose}>
              Close
            </Button>
            <Button icon={busy === 'dry' ? <Spinner size="tiny" /> : <BeakerRegular />} disabled={!!busy || !!scriptError} onClick={() => go(true)}>
              Dry run
            </Button>
            <Button
              appearance="primary"
              icon={busy === 'apply' ? <Spinner size="tiny" /> : <CheckmarkCircle16Regular />}
              disabled={!!busy || !!scriptError || !confirm.satisfied || !rules || (prod && rules.verdict !== 'go')}
              onClick={() => go(false)}
            >
              {ticket.undo ? 'Undo' : 'Apply'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Rows dropped from a file: what matches the table's columns, before they go into the ticket. */
export function ImportPreview({ plan, file, table, onAdd, onClose }: { plan: ImportPlan | null; file: string; table: string; onAdd: (edits: SqlEdit[]) => void; onClose: () => void }) {
  const styles = useStyles();
  const n = plan?.edits.length ?? 0;
  return (
    <Dialog open={!!plan} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: '560px' }}>
        <DialogBody>
          <DialogTitle>
            Add {n.toLocaleString('en-US')} row{n === 1 ? '' : 's'} to {table}
          </DialogTitle>
          <DialogContent>
            {plan && (
              <>
                <div>
                  From <strong>{file}</strong>. They go into the ticket, to review and try before anything is sent.
                </div>
                <div className={styles.note}>Columns given</div>
                <ul className={styles.list}>
                  {plan.matched.map((m) => (
                    <li key={m.field}>
                      {m.field === m.column ? m.column : `${m.field} → ${m.column}`}
                    </li>
                  ))}
                  {plan.matched.length === 0 && <li>None of the file’s fields is a column of {table}.</li>}
                </ul>
                {plan.filledByTable.length > 0 && <div className={styles.note}>Left out, the table fills them: {plan.filledByTable.join(', ')}</div>}
                {plan.unknown.length > 0 && <div className={styles.note}>Left out, not columns of {table}: {plan.unknown.join(', ')}</div>}
                {plan.missing.length > 0 && (
                  <div className={mergeClasses(styles.line, styles.stop)}>
                    <Warning16Regular />
                    {plan.missing.join(', ')} can’t be empty and {plan.missing.length === 1 ? 'isn’t' : 'aren’t'} in the file: the server will refuse these rows.
                  </div>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!plan || n === 0 || plan.matched.length === 0} onClick={() => plan && onAdd(plan.edits)}>
              Add to the ticket
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
