// The ticket's arguments in forms (design canvas « Ridestack — Module GraphQL », decisions 1A and 2A,
// lot ②): a field's arguments drawn from their types (shared/gqlArgs.ts): a number with − and +,
// a switch, an enum's values as chips (deprecated ones struck), an input object's fields, a list's
// items, an @oneOf as a choice of one field, JSON past the depth drawn. Each change is written back
// as the smallest change: the literal at its place, or the variable's value in the variables.
// A text field commits when it loses the focus or on Enter (one undo per value, not per key).
import { useState, type ReactElement } from 'react';
import { Button, Input, Switch, Textarea, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add12Regular, Dismiss12Regular, Subtract12Regular } from '@fluentui/react-icons';
import { emptyValueOf, inputProblems, type ArgForm, type InputShape } from '../../../shared/gqlArgs';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '4px 10px 8px 0', fontSize: tokens.fontSizeBase200 },
  arg: { display: 'grid', gridTemplateColumns: 'minmax(110px, max-content) minmax(0, 1fr)', alignItems: 'center', gap: '4px 10px' },
  name: { fontFamily: tokens.fontFamilyMonospace, whiteSpace: 'nowrap' },
  type: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', marginLeft: '6px' },
  req: { color: tokens.colorPaletteRedForeground1, marginLeft: '2px' },
  value: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', minWidth: 0 },
  chip: {
    height: '22px',
    padding: '0 8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusCircular,
    background: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11px',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  chipOn: { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand, ':hover': { backgroundColor: tokens.colorBrandBackgroundHover } },
  struck: { textDecoration: 'line-through' },
  num: { width: '90px' },
  text: { minWidth: '160px', flex: '1 1 200px', maxWidth: '360px' },
  nested: { display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '12px', borderLeft: `2px solid ${tokens.colorNeutralStroke3}`, gridColumn: '1 / -1', marginLeft: '6px' },
  muted: { color: tokens.colorNeutralForeground3 },
  problem: { color: tokens.colorPaletteRedForeground1, gridColumn: '1 / -1' },
  json: { fontFamily: tokens.fontFamilyMonospace, minWidth: '240px', flex: '1 1 260px' },
});

interface Props {
  forms: ArgForm[];
  /** undefined: the argument goes. */
  onSet: (name: string, value: unknown) => void;
  onOpenText: () => void;
}

/** A text input that commits on blur and on Enter. */
function CommitInput({ value, onCommit, placeholder, className, type }: { value: string; onCommit: (v: string) => void; placeholder?: string; className?: string; type?: 'text' | 'number' }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = (): void => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <Input
      size="small"
      className={className}
      type={type}
      value={shown}
      placeholder={placeholder}
      onChange={(_, d) => setDraft(d.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function JsonInput({ value, onCommit }: { value: unknown; onCommit: (v: unknown) => void }) {
  const styles = useStyles();
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const shown = draft ?? (value === undefined ? '' : JSON.stringify(value));
  return (
    <Textarea
      size="small"
      className={styles.json}
      value={shown}
      onChange={(_, d) => {
        setDraft(d.value);
        setBad(false);
      }}
      onBlur={() => {
        if (draft === null) return;
        try {
          onCommit(draft.trim() ? (JSON.parse(draft) as unknown) : undefined);
          setDraft(null);
        } catch {
          setBad(true);
        }
      }}
      placeholder="JSON"
      aria-invalid={bad}
    />
  );
}

export function ValueInput({ shape, value, onChange, label, fallback }: { shape: InputShape; value: unknown; onChange: (v: unknown) => void; label: string; fallback?: unknown }): ReactElement {
  const styles = useStyles();
  if (shape.kind === 'enum') {
    return (
      <span className={styles.value} role="radiogroup" aria-label={label}>
        {!shape.nonNull && (
          <button type="button" role="radio" aria-checked={value === undefined || value === null} className={mergeClasses(styles.chip, (value === undefined || value === null) && styles.chipOn)} onClick={() => onChange(undefined)}>
            any
          </button>
        )}
        {shape.values.map((v) => (
          <Tooltip key={v.name} content={v.deprecated ? `Deprecated: ${v.deprecated}` : (v.description ?? v.name)} relationship="description">
            <button type="button" role="radio" aria-checked={value === v.name} className={mergeClasses(styles.chip, value === v.name && styles.chipOn, !!v.deprecated && styles.struck)} onClick={() => onChange(v.name)}>
              {v.name}
            </button>
          </Tooltip>
        ))}
      </span>
    );
  }
  if (shape.kind === 'scalar') {
    if (shape.name === 'Boolean') {
      return <Switch checked={value === true} label={value === undefined ? 'not given' : String(value)} onChange={(_, d) => onChange(d.checked)} aria-label={label} />;
    }
    if (shape.name === 'Int' || shape.name === 'Float') {
      const n = typeof value === 'number' ? value : undefined;
      // Not given: the steps start from the value the API would use (the variable's default, the schema's).
      const from = n ?? (typeof fallback === 'number' ? fallback : undefined);
      const step = (d: number): void => onChange(Math.max(0, (from ?? 0) + d));
      return (
        <span className={styles.value}>
          <Button size="small" appearance="subtle" icon={<Subtract12Regular />} aria-label={`Less ${label}`} onClick={() => step(shape.name === 'Int' ? (from !== undefined && from > 10 ? -5 : -1) : -1)} />
          <CommitInput
            className={styles.num}
            type="number"
            value={n === undefined ? '' : String(n)}
            {...(n === undefined && from !== undefined ? { placeholder: String(from) } : {})}
            onCommit={(v) => onChange(v.trim() === '' ? undefined : shape.name === 'Int' ? Math.trunc(Number(v)) : Number(v))}
          />
          <Button size="small" appearance="subtle" icon={<Add12Regular />} aria-label={`More ${label}`} onClick={() => step(shape.name === 'Int' ? (from !== undefined && from >= 10 ? 5 : 1) : 1)} />
        </span>
      );
    }
    const dateLike = /date|time/i.test(shape.name);
    return (
      <span className={styles.value}>
        <CommitInput className={styles.text} value={typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value)} onCommit={(v) => onChange(v === '' && !shape.nonNull ? undefined : v)} placeholder={shape.name} />
        {dateLike && (
          <Button size="small" appearance="subtle" onClick={() => onChange(new Date().toISOString())}>
            Now
          </Button>
        )}
      </span>
    );
  }
  if (shape.kind === 'list') {
    const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
    return (
      <span className={styles.nested}>
        {items.map((item, i) => (
          <span key={i} className={styles.value}>
            <ValueInput shape={{ ...shape.of }} value={item} label={`${label}[${i}]`} onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))} />
            <Button size="small" appearance="subtle" icon={<Dismiss12Regular />} aria-label={`Take out item ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))} />
          </span>
        ))}
        <span>
          <Button size="small" appearance="subtle" icon={<Add12Regular />} onClick={() => onChange([...items, emptyValueOf(shape.of)])}>
            Add an item
          </Button>
        </span>
      </span>
    );
  }
  if (shape.kind === 'input') {
    const obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const set = (k: string, v: unknown): void => {
      const next: Record<string, unknown> = shape.oneOf ? {} : { ...obj };
      if (v === undefined) delete next[k];
      else next[k] = v;
      onChange(next);
    };
    if (shape.oneOf) {
      const chosen = Object.keys(obj).find((k) => obj[k] !== undefined && obj[k] !== null);
      const f = shape.fields.find((x) => x.name === chosen);
      return (
        <span className={styles.nested}>
          <span className={styles.value} role="radiogroup" aria-label={`${label}: exactly one of`}>
            <span className={styles.muted}>exactly one:</span>
            {shape.fields.map((x) => (
              <button key={x.name} type="button" role="radio" aria-checked={chosen === x.name} className={mergeClasses(styles.chip, chosen === x.name && styles.chipOn)} onClick={() => set(x.name, emptyValueOf(x.shape))}>
                {x.name}
              </button>
            ))}
          </span>
          {f && (
            <span className={styles.arg}>
              <span className={styles.name}>
                {f.name}
                <span className={styles.type}>{f.type.replace(/!$/, '')}</span>
              </span>
              <ValueInput shape={{ ...f.shape, nonNull: true }} value={obj[f.name]} label={f.name} onChange={(v) => set(f.name, v)} />
            </span>
          )}
        </span>
      );
    }
    return (
      <span className={styles.nested}>
        {shape.fields.map((f) => (
          <span key={f.name} className={styles.arg}>
            <Tooltip content={f.description ?? f.type} relationship="description">
              <span className={mergeClasses(styles.name, !!f.deprecated && styles.struck)}>
                {f.name}
                {f.required && <span className={styles.req}>*</span>}
                <span className={styles.type}>
                  {f.type}
                  {f.defaultValue !== undefined ? ` = ${JSON.stringify(f.defaultValue)}` : ''}
                </span>
              </span>
            </Tooltip>
            <ValueInput shape={f.shape} value={obj[f.name]} label={f.name} onChange={(v) => set(f.name, v)} />
          </span>
        ))}
      </span>
    );
  }
  return <JsonInput value={value} onCommit={onChange} />;
}

export function GraphqlArgs({ forms, onSet, onOpenText }: Props) {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      {forms.map((a) => {
        const problems = a.value !== undefined || a.required ? inputProblems(a.value, a.shape, a.name) : [];
        return (
          <div key={a.name} className={styles.arg}>
            <Tooltip content={`${a.description ? `${a.description} · ` : ''}${a.source === 'variable' ? `from $${a.variable}, in the variables` : a.source === 'literal' ? 'written in the text' : 'not given'}`} relationship="description">
              <span className={mergeClasses(styles.name, !!a.deprecated && styles.struck)}>
                {a.name}
                {a.required && <span className={styles.req}>*</span>}
                <span className={styles.type}>
                  {a.type}
                  {a.defaultValue !== undefined ? ` = ${JSON.stringify(a.defaultValue)}` : ''}
                  {a.variable ? ` · $${a.variable}` : ''}
                </span>
              </span>
            </Tooltip>
            {a.textOnly ? (
              <span className={styles.value}>
                <span className={styles.muted}>written in the text with variables inside</span>
                <Button size="small" appearance="subtle" onClick={onOpenText}>
                  Show it in Text
                </Button>
              </span>
            ) : (
              <span className={styles.value}>
                <ValueInput shape={a.shape} value={a.value} label={a.name} fallback={a.fallback} onChange={(v) => onSet(a.name, v)} />
                {a.source !== 'none' && !a.required && (
                  <Tooltip content="Take the argument out" relationship="label">
                    <Button size="small" appearance="subtle" icon={<Dismiss12Regular />} onClick={() => onSet(a.name, undefined)} />
                  </Tooltip>
                )}
              </span>
            )}
            {problems.length > 0 && a.source !== 'none' && <span className={styles.problem}>{problems.join(' · ')}</span>}
          </div>
        );
      })}
    </div>
  );
}
