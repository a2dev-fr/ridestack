// The journal of an environment with rules for database changes (decision 17A): every change,
// when, on which connection, why, how it went through (the rule, a second look, the glass, an
// exception) and its copy before, kept 30 days on this computer: Restore puts those rows back
// through a ticket, itself under the rules (a dry run, then the name). Export writes the lines
// as CSV or JSON, never the copies. The glass is broken and mended here too.
import { memo, useCallback, useEffect, useState } from 'react';
import { Button, Input, Spinner, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowDownload16Regular, ArrowUndo16Regular, ShieldKeyhole16Regular } from '@fluentui/react-icons';
import type { SqlEngine, SqlJournalEntry, SqlTableDetails, SqlTicket } from '../../../shared/types';
import { GLASS_MINUTES, REASON_MIN } from '../../../shared/sqlRules';
import { toCsv } from '../../../shared/sqlImport';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useSaveFile } from '../../hooks/useSaveFile';
import { TicketReview } from './SqlTicket';
import { isSqlCancelled, useSqlTab } from './useSql';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '14px 18px', gap: '10px' },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' },
  line: {
    display: 'grid',
    gridTemplateColumns: '140px 1fr 90px 200px auto',
    alignItems: 'center',
    gap: '10px',
    padding: '6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
  },
  stmt: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  dim: { color: tokens.colorNeutralForeground3 },
  glass: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorPaletteRedBackground1, color: tokens.colorPaletteRedForeground1 },
  form: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  glassLine: { backgroundColor: tokens.colorNeutralBackground2 },
});

const when = (at: number): string => {
  const d = new Date(at);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function SqlJournalView({ engine, environmentName }: { engine: SqlEngine; environmentName?: string }) {
  const styles = useStyles();
  const { api, table, runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const saveFile = useSaveFile();
  const [lines, setLines] = useState<SqlJournalEntry[] | null>(null);
  const [glass, setGlass] = useState<{ until: number; reason: string } | null>(null);
  const [form, setForm] = useState<{ reason: string; minutes: number } | null>(null);
  const [restore, setRestore] = useState<{ ticket: SqlTicket; details: SqlTableDetails } | null>(null);

  const read = useCallback(() => {
    runOp({ verb: 'Reading journal', label: environmentName ?? 'SQL' }, (opApi) => opApi.sqlJournal()).then(setLines, (err: unknown) => {
      if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t read the journal', toast: { title: 'Couldn’t read the journal' } });
      setLines([]);
    });
    api.sqlAssess({ kind: 'console', database: '', text: '' }).then(
      (a) => setGlass(a.glass ?? null),
      () => undefined,
    );
  }, [api, runOp, environmentName, report]);
  useEffect(read, [read]);

  const exportAs = async (format: 'csv' | 'json'): Promise<void> => {
    const rows = lines ?? [];
    const content =
      format === 'csv'
        ? toCsv(
            ['when', 'connection', 'database', 'statement', 'rows', 'reason', 'how'],
            rows.map((l) => [new Date(l.at).toISOString(), l.connection, l.database, l.statement, l.rows, l.reason ?? null, l.how]),
          )
        : JSON.stringify(
            // Never the copies: their place stays out of the export.
            rows.map((l) => ({ at: new Date(l.at).toISOString(), connection: l.connection, database: l.database, statement: l.statement, kinds: l.kinds, rows: l.rows, reason: l.reason, how: l.how })),
            null,
            2,
          );
    await saveFile(`journal-${environmentName ?? 'sql'}.${format}`, content, 'the journal');
  };

  const startRestore = (l: SqlJournalEntry): void => {
    runOp(
      { verb: 'Preparing restore', label: l.table ? `${l.table.schema}.${l.table.name}` : l.database },
      (opApi) => opApi.sqlRestoreTicket(l.id),
    ).then(
      async (ticket) => {
        const details = await table(ticket.database, ticket.schema, ticket.table);
        setRestore({ ticket, details });
      },
      (err: unknown) => {
        if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t read the copy before', toast: { title: 'Couldn’t restore' } });
      },
    );
  };

  const breakGlass = (): void => {
    if (!form) return;
    api.sqlBreakGlass(form.minutes, form.reason).then(
      (g) => {
        setGlass(g);
        setForm(null);
        read();
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t break the glass', toast: { title: 'Couldn’t break the glass' } }),
    );
  };

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <span className={styles.title}>Journal{environmentName ? ` of ${environmentName}` : ''}</span>
        <span className={styles.note}>Every change, who, why, how it went through, and its copy before (kept 30 days, encrypted, on this computer).</span>
        <span style={{ flex: 1 }} />
        <Button size="small" icon={<ArrowDownload16Regular />} disabled={!lines?.length} onClick={() => void exportAs('csv')}>
          CSV
        </Button>
        <Button size="small" icon={<ArrowDownload16Regular />} disabled={!lines?.length} onClick={() => void exportAs('json')}>
          JSON
        </Button>
      </div>
      {glass ? (
        <div className={styles.glass} role="status">
          <ShieldKeyhole16Regular />
          <strong>Glass broken until {new Date(glass.until).toLocaleTimeString()}</strong> « {glass.reason} » · the window and the second look stand aside, the row limits and the copy before don’t.
          <span style={{ flex: 1 }} />
          <Button size="small" onClick={() => api.sqlEndGlass().then(read, () => undefined)}>
            End now
          </Button>
        </div>
      ) : form ? (
        <div className={styles.form}>
          <Input style={{ minWidth: '320px' }} size="small" value={form.reason} placeholder="What is happening" aria-label="What is happening" onChange={(_, d) => setForm({ ...form, reason: d.value })} />
          {GLASS_MINUTES.map((m) => (
            <Button key={m} size="small" appearance={form.minutes === m ? 'primary' : 'secondary'} onClick={() => setForm({ ...form, minutes: m })}>
              {m === 60 ? '1 h' : `${m} min`}
            </Button>
          ))}
          <Button size="small" disabled={form.reason.trim().length < REASON_MIN} onClick={breakGlass}>
            Break the glass
          </Button>
          <Button size="small" appearance="subtle" onClick={() => setForm(null)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className={styles.form}>
          <Button size="small" icon={<ShieldKeyhole16Regular />} onClick={() => setForm({ reason: '', minutes: 30 })}>
            Break the glass…
          </Button>
          <span className={styles.note}>For an incident: the window and the second look stand aside for a while; every statement is kept here.</span>
        </div>
      )}
      <div className={styles.list} aria-label="The journal">
        {lines === null ? (
          <Spinner size="tiny" label="Reading the journal…" />
        ) : lines.length === 0 ? (
          <span className={styles.note}>Nothing yet: changes made here will be written down.</span>
        ) : (
          lines.map((l) => (
            <div key={l.id} className={mergeClasses(styles.line, l.kinds.length === 0 && styles.glassLine)}>
              <span>{when(l.at)}</span>
              <Tooltip relationship="description" content={l.statement}>
                <span className={styles.stmt}>{l.statement}</span>
              </Tooltip>
              <span>{l.rows === null ? '—' : `${l.rows.toLocaleString('en-US')} row${l.rows === 1 ? '' : 's'}`}</span>
              <span className={styles.dim}>
                {l.how}
                {l.reason ? ` · « ${l.reason} »` : ''}
              </span>
              {l.copyId && !l.copyGone ? (
                <Tooltip relationship="description" content={`The ${l.copyRows ?? ''} rows as they were go back through a ticket: dry run, then the rules' steps`}>
                  <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} onClick={() => startRestore(l)}>
                    Restore
                  </Button>
                </Tooltip>
              ) : (
                <span className={styles.dim}>{l.copyGone ? 'copy gone' : ''}</span>
              )}
            </div>
          ))
        )}
      </div>
      {restore && (
        <TicketReview
          open
          engine={engine}
          details={restore.details}
          ticket={restore.ticket}
          onClose={() => setRestore(null)}
          onApplied={(r) => {
            setRestore(null);
            notify.done(`Restored on ${restore.details.name}`, `${r.rows.toLocaleString('en-US')} row${r.rows === 1 ? '' : 's'} put back, in one transaction.`);
            read();
          }}
        />
      )}
    </div>
  );
}

export const SqlJournal = memo(SqlJournalView);
