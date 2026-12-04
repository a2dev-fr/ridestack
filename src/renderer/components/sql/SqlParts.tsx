// Small pieces the SQL tab and its connection dialog share: the rights as pips (6A ②), a value
// as the table shows it (NULL in italics, numbers to the right).
import type { ReactNode } from 'react';
import { Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import type { SqlRights, SqlValue } from '../../../shared/types';
import { cellDisplay } from './cellDisplay';

const useStyles = makeStyles({
  pips: { display: 'inline-flex', gap: '4px', flexWrap: 'wrap' },
  pip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '22px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground1,
    '::before': { content: '""', width: '7px', height: '7px', borderRadius: '50%', backgroundColor: tokens.colorNeutralStroke1 },
  },
  on: {
    color: tokens.colorNeutralForeground1,
    ...shorthands.borderColor(tokens.colorPaletteGreenBorder1),
    '::before': { backgroundColor: tokens.colorPaletteGreenForeground1 },
  },
  warnOn: {
    color: tokens.colorNeutralForeground1,
    ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2),
    '::before': { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  },
  null: { fontStyle: 'italic', color: tokens.colorNeutralForeground4 },
});

const PIPS: { key: keyof SqlRights; label: string; what: string; warn?: boolean }[] = [
  { key: 'read', label: 'Read', what: 'SELECT on the tables' },
  { key: 'write', label: 'Write', what: 'INSERT, UPDATE or DELETE on tables', warn: true },
  { key: 'ddl', label: 'DDL', what: 'creating or altering tables', warn: true },
  { key: 'admin', label: 'Admin', what: 'the database’s owner, or the server’s', warn: true },
];

/** The login's rights: Read · Write · DDL · Admin. Write and above are amber: what the login could do, not what this tab does. */
export function RightsPips({ rights }: { rights: SqlRights }) {
  const styles = useStyles();
  return (
    <span className={styles.pips} aria-label="The login’s rights">
      {PIPS.map((p) => (
        <Tooltip key={p.key} relationship="description" content={`${rights[p.key] ? 'Has' : 'No'} ${p.label}: ${p.what}`}>
          <span className={mergeClasses(styles.pip, rights[p.key] && (p.warn ? styles.warnOn : styles.on))}>{p.label}</span>
        </Tooltip>
      ))}
    </span>
  );
}

/** Pips of any kind (lot 5: what the login may see and do on the activity); greyed when missing, with the right to ask. */
export function Pips({ label, pips }: { label: string; pips: { label: string; on: boolean; tip: string }[] }) {
  const styles = useStyles();
  return (
    <span className={styles.pips} aria-label={label}>
      {pips.map((p) => (
        <Tooltip key={p.label} relationship="description" content={p.tip}>
          <span className={mergeClasses(styles.pip, p.on && styles.on)}>{p.label}</span>
        </Tooltip>
      ))}
    </span>
  );
}

/** A cell's text: NULL in italics. */
export function CellText({ value }: { value: SqlValue }) {
  const styles = useStyles();
  if (value === null) return <span className={styles.null}>NULL</span>;
  if (typeof value === 'boolean') return <>{value ? 'true' : 'false'}</>;
  return <>{String(value)}</>;
}

/** The class NULL takes in a cell: a grid reads it once and hands it to `cellContent`, instead of every cell calling the hook. */
export function useNullClass(): string {
  return useStyles().null;
}

/** A grid cell's content: NULL in italics, a long text cut to what a cell can show (`cellDisplay`). */
export function cellContent(value: SqlValue, nullClass: string): ReactNode {
  if (value === null) return <span className={nullClass}>NULL</span>;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return cellDisplay(String(value));
}

/** Whether a column's values line up to the right (numbers). */
export function isNumeric(type: string | undefined): boolean {
  return !!type && /^(int|bigint|smallint|tinyint|decimal|numeric|float|real|money|smallmoney|integer|int2|int4|int8|float4|float8|double precision|serial|bigserial|Int|BigInt|SmallInt|TinyInt|Decimal|Numeric|Float|Real|Money)/i.test(type);
}
