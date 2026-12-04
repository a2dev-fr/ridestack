import {
  Button,
  Dropdown,
  Input,
  Option,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Add16Regular, Delete16Regular } from '@fluentui/react-icons';
import type { PropertyType } from '../../shared/types';
import { coercePropertyValue, inferPropertyType } from '../../shared/properties';

/**
 * Structured editor for Azure Service Bus application properties. Service Bus
 * properties are a flat map of primitive values, so we edit them as typed
 * name/value rows instead of asking the user to hand-write a JSON object. Each
 * row carries its AMQP type (int, long, double, datetime…) so a replayed
 * message reaches a typed consumer with the same types. The parent owns the
 * row array; convert with `recordToRows` / `rowsToRecord`.
 */

export type PropValueType = PropertyType;

export interface PropRow {
  /** Stable identity for React keys; not part of the message payload. */
  id: string;
  key: string;
  type: PropValueType;
  /** Raw text/value backing the editor; interpreted per `type` on convert. */
  value: string;
}

let nextId = 0;
function makeId(): string {
  nextId += 1;
  return `prop-${nextId}`;
}

export function newPropRow(): PropRow {
  return { id: makeId(), key: '', type: 'string', value: '' };
}

/**
 * Expand a property map into editable rows. A row takes its type from `types`
 * (peeked messages and saved files carry them), else from its value.
 */
export function recordToRows(
  record?: Record<string, unknown>,
  types?: Record<string, PropertyType>,
): PropRow[] {
  if (!record) return [];
  return Object.entries(record).map(([key, value]) => {
    const type = types?.[key] ?? inferPropertyType(value);
    if (type === 'null' || value === null) return { id: makeId(), key, type: 'null', value: '' };
    if (type === 'datetime') {
      const ms = value instanceof Date ? value.getTime() : typeof value === 'string' || typeof value === 'number' ? new Date(value).getTime() : NaN;
      return { id: makeId(), key, type, value: Number.isNaN(ms) ? String(value) : new Date(ms).toISOString() };
    }
    if (type) return { id: makeId(), key, type, value: String(value) };
    // Objects/arrays are not standard SB properties; keep them as a JSON string.
    try {
      return { id: makeId(), key, type: 'string', value: JSON.stringify(value) };
    } catch {
      return { id: makeId(), key, type: 'string', value: String(value) };
    }
  });
}

export interface RowsToRecordResult {
  record: Record<string, unknown>;
  /** The type of every property in `record`. */
  types: Record<string, PropertyType>;
  error?: string;
}

/**
 * Collapse rows back into a property map and its types. Rows with a blank
 * name are treated as incomplete and skipped. Returns a precise `error` for
 * duplicate names or values that don't fit their type.
 */
export function rowsToRecord(rows: PropRow[]): RowsToRecordResult {
  const record: Record<string, unknown> = {};
  const types: Record<string, PropertyType> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      return { record, types, error: `Duplicate property name "${key}".` };
    }
    try {
      record[key] = coercePropertyValue(key, row.type === 'string' ? row.value : row.value.trim(), row.type);
    } catch (e) {
      return { record, types, error: (e as Error).message };
    }
    types[key] = row.type;
  }
  return { record, types };
}

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  row: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 116px minmax(0, 1fr) auto',
    gap: '8px',
    alignItems: 'center',
  },
  cell: {
    width: '100%',
    minWidth: 0,
  },
  empty: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    fontStyle: 'italic',
  },
  add: {
    alignSelf: 'flex-start',
  },
});

interface PropertiesEditorProps {
  rows: PropRow[];
  onChange: (rows: PropRow[]) => void;
  disabled?: boolean;
}

export function PropertiesEditor({ rows, onChange, disabled }: PropertiesEditorProps) {
  const styles = useStyles();

  const update = (id: string, patch: Partial<PropRow>): void =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const remove = (id: string): void => onChange(rows.filter((r) => r.id !== id));

  const add = (): void => onChange([...rows, newPropRow()]);

  const changeType = (row: PropRow, type: PropValueType): void => {
    // Default a boolean to `true` so the value dropdown always has a selection.
    const value = type === 'boolean' && row.value !== 'true' && row.value !== 'false' ? 'true' : row.value;
    update(row.id, { type, value });
  };

  return (
    <div className={styles.root}>
      {rows.length === 0 && <Text className={styles.empty}>No application properties.</Text>}
      {rows.map((row) => {
        const boolValue = row.value === 'true' ? 'true' : 'false';
        return (
          <div key={row.id} className={styles.row}>
            <Input
              className={styles.cell}
              placeholder="Name"
              value={row.key}
              disabled={disabled}
              onChange={(_, d) => update(row.id, { key: d.value })}
            />
            <Dropdown
              className={styles.cell}
              value={TYPE_LABELS[row.type]}
              selectedOptions={[row.type]}
              disabled={disabled}
              onOptionSelect={(_, d) => changeType(row, d.optionValue as PropValueType)}
            >
              {(Object.keys(TYPE_LABELS) as PropValueType[]).map((t) => (
                <Option key={t} value={t} text={TYPE_LABELS[t]}>
                  {TYPE_LABELS[t]}
                </Option>
              ))}
            </Dropdown>
            {row.type === 'boolean' ? (
              <Dropdown
                className={styles.cell}
                value={boolValue}
                selectedOptions={[boolValue]}
                disabled={disabled}
                onOptionSelect={(_, d) => update(row.id, { value: d.optionValue as string })}
              >
                <Option value="true">true</Option>
                <Option value="false">false</Option>
              </Dropdown>
            ) : (
              <Input
                className={styles.cell}
                placeholder={PLACEHOLDERS[row.type]}
                value={row.type === 'null' ? '' : row.value}
                // Not type="number": it would round longs past 2^53 and hide typos.
                inputMode={row.type === 'int' || row.type === 'long' || row.type === 'double' ? 'decimal' : undefined}
                disabled={disabled || row.type === 'null'}
                onChange={(_, d) => update(row.id, { value: d.value })}
              />
            )}
            <Button
              appearance="subtle"
              icon={<Delete16Regular />}
              aria-label="Remove property"
              disabled={disabled}
              onClick={() => remove(row.id)}
            />
          </div>
        );
      })}
      <Button
        className={styles.add}
        appearance="subtle"
        size="small"
        icon={<Add16Regular />}
        disabled={disabled}
        onClick={add}
      >
        Add property
      </Button>
    </div>
  );
}

/** .NET-style names: what a consumer casts the property to. */
const TYPE_LABELS: Record<PropValueType, string> = {
  string: 'String',
  int: 'Int',
  long: 'Long',
  double: 'Double',
  boolean: 'Boolean',
  datetime: 'DateTime',
  null: 'Null',
};

const PLACEHOLDERS: Record<PropValueType, string> = {
  string: 'Value',
  int: '32-bit integer',
  long: '64-bit integer',
  double: 'Number',
  boolean: '',
  datetime: '2026-10-26T09:30:00Z',
  null: 'null',
};
