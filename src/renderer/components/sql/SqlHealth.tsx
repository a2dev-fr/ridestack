// The health check (lot 5, decision 7A): one sticker a check, Act, Look, OK or locked (with the
// right to ask), its why and what to do. A remedy written as SQL opens in the console, to review
// under its seat belt and the environment's rules: nothing here runs it. Read when it shows and
// on Check again: it reads the server's views only (shared/sqlActivity.ts makes the stickers).
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dropdown, Option, Skeleton, SkeletonItem, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowClockwise16Regular, Code16Regular, Copy16Regular, Pulse20Regular } from '@fluentui/react-icons';
import type { SqlDatabase, SqlEngine, SqlHealth, SqlHealthCheck } from '../../../shared/types';
import type { AppError } from '../../../shared/errors';
import { healthLine } from '../../../shared/sqlActivity';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useAllowed } from '../../hooks/useTabEnvironment';
import { LoadError } from '../LoadError';
import { LockedButton } from '../Locked';
import { isSqlCancelled, useSqlTab } from './useSql';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '12px 18px 8px' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  spacer: { flex: 1 },
  scroll: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 18px 18px', display: 'flex', flexDirection: 'column', gap: '12px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' },
  sticker: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 14px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  act: { ...shorthands.borderColor(tokens.colorPaletteRedBorder2), backgroundColor: tokens.colorPaletteRedBackground1 },
  look: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2), backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  locked: { ...shorthands.borderStyle('dashed') },
  top: { display: 'flex', alignItems: 'flex-start', gap: '8px' },
  word: {
    flexShrink: 0,
    padding: '1px 8px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: '11px',
    fontWeight: tokens.fontWeightBold,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    backgroundColor: tokens.colorNeutralBackground4,
    color: tokens.colorNeutralForeground2,
  },
  wordAct: { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
  wordLook: { backgroundColor: tokens.colorPaletteMarigoldForeground1, color: tokens.colorNeutralForegroundOnBrand },
  wordOk: { backgroundColor: tokens.colorPaletteGreenBackground2, color: tokens.colorPaletteGreenForeground1 },
  checkTitle: { fontWeight: tokens.fontWeightSemibold },
  why: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  actions: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginTop: 'auto' },
  foot: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, maxWidth: '760px' },
});

const WORD: Record<SqlHealthCheck['level'], string> = { act: 'Act', look: 'Look', ok: 'OK', locked: 'Locked', partial: 'Partial visibility' };

interface Props {
  engine: SqlEngine;
  databases: SqlDatabase[];
  defaultDatabase: string;
  shown: boolean;
  onOpenActivity: (database: string, id?: number) => void;
  /** Opens SQL in the console, to review. */
  onQuery: (database: string, text: string) => void;
  onCopy: (text: string, what: string) => void;
}

const at = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function SqlHealthViewImpl({ engine, databases, defaultDatabase, shown, onOpenActivity, onQuery, onCopy }: Props) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const allowed = useAllowed();
  const [chosen, setChosen] = useState<string | null>(null);
  const database = chosen ?? defaultDatabase;
  const [snapshot, setSnapshot] = useState<SqlHealth | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ database: string; error: AppError } | null>(null);
  const request = useRef(0);
  // What is shown belongs to the database in the picker: a result of another one, or a failure of
  // another one, never stays under this name.
  const health = snapshot?.database === database ? snapshot : null;
  const reading = pending === database;
  const error = failure?.database === database ? failure.error : null;

  const read = useCallback(
    (db: string) => {
      const id = ++request.current;
      setPending(db);
      setFailure(null);
      runOp({ verb: 'Checking health', label: db }, (opApi) => opApi.sqlHealth(db)).then(
        (h) => {
          if (id !== request.current) return;
          setSnapshot(h);
          setPending(null);
        },
        (err: unknown) => {
          if (id !== request.current) return;
          setFailure({ database: db, error: isSqlCancelled(err) ? asAppError(err, 'sqlHealth') : report(err, { source: 'sql', message: 'Couldn’t check the server’s health' }) });
          setPending(null);
        },
      );
    },
    [runOp, report],
  );

  // Read when it shows the first time, and for another database.
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (!shown || !database || readFor.current === database) return;
    readFor.current = database;
    read(database);
  }, [shown, database, read]);

  const choices = databases.filter((d) => !d.system || d.current);
  const fixLock = allowed.locked('manage');

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <span className={styles.title}>Health</span>
        <Dropdown
          size="small"
          aria-label="Database to check"
          value={database}
          selectedOptions={[database]}
          onOptionSelect={(_, d) => d.optionValue && setChosen(d.optionValue)}
          style={{ minWidth: '160px' }}
        >
          {choices.map((d) => (
            <Option key={d.name} value={d.name}>
              {d.name}
            </Option>
          ))}
        </Dropdown>
        {health && (
          <span className={styles.note}>
            {error ? 'Last successful check' : 'Checked'} at {at(health.at)} · {healthLine(health.checks)}
          </span>
        )}
        <span className={styles.spacer} />
        <Button appearance="subtle" icon={<ArrowClockwise16Regular />} disabled={reading} onClick={() => read(database)}>
          {reading ? 'Checking…' : 'Check again'}
        </Button>
      </div>
      {!health && error ? (
        <LoadError size="page" title={`Couldn’t check ${database}`} error={error} onRetry={() => read(database)} />
      ) : !health ? (
        <Skeleton aria-label="Checking the server" style={{ padding: '4px 18px' }}>
          <div className={styles.grid}>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <SkeletonItem key={i} size={96} />
            ))}
          </div>
        </Skeleton>
      ) : (
        <div className={styles.scroll} aria-busy={reading}>
          {error && <LoadError size="section" title={`Couldn’t refresh ${database}`} error={error} onRetry={() => read(database)} />}
          <div className={styles.grid}>
            {health.checks.map((c) => (
              <article
                key={c.id}
                className={mergeClasses(styles.sticker, c.level === 'act' && styles.act, c.level === 'look' && styles.look, (c.level === 'locked' || c.level === 'partial') && styles.locked)}
                aria-label={`${WORD[c.level]}: ${c.title}`}
              >
                <div className={styles.top}>
                  <span className={mergeClasses(styles.word, c.level === 'act' && styles.wordAct, c.level === 'look' && styles.wordLook, c.level === 'ok' && styles.wordOk)}>{WORD[c.level]}</span>
                  <span className={styles.checkTitle}>{c.title}</span>
                </div>
                <span className={styles.why}>{c.why}</span>
                {(c.activity || c.fix || c.action) && c.level !== 'ok' && c.level !== 'locked' && (
                  <div className={styles.actions}>
                    {c.activity ? (
                      <Button size="small" icon={<Pulse20Regular />} onClick={() => onOpenActivity(health.database, c.activitySession)}>
                        {c.action ?? 'Open the activity'}
                      </Button>
                    ) : c.fix ? (
                      <>
                        {fixLock ? (
                          <LockedButton size="small" icon={<Code16Regular />} reason={fixLock}>
                            {c.action ?? 'Review the fix…'}
                          </LockedButton>
                        ) : (
                          <Tooltip relationship="description" content="Opens in the console with its seat belt: nothing runs until you run it">
                            <Button size="small" icon={<Code16Regular />} onClick={() => onQuery(health.database, c.fix!)}>
                              {c.action ?? 'Review the fix…'}
                            </Button>
                          </Tooltip>
                        )}
                        <Button size="small" appearance="subtle" icon={<Copy16Regular />} aria-label="Copy the SQL" onClick={() => onCopy(c.fix!, 'the SQL')} />
                      </>
                    ) : (
                      <span className={styles.note}>{c.action}</span>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
          <span className={styles.foot}>
            Every fix opens in the console for review, with its seat belt, and never runs by itself. Health only reads{' '}
            {engine === 'sqlserver' ? 'sys.dm_* views and the catalog' : 'pg_stat_* views and pg_locks'}: checking changes nothing on the server.
          </span>
        </div>
      )}
    </div>
  );
}

export const SqlHealthView = memo(SqlHealthViewImpl);
