// Ctrl Shift F in a GraphQL tab (and the search box's last line) (decision 8A): types, fields, arguments, enum values and descriptions,
// best first; Enter opens the page, Alt Enter puts a root field in the operation.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogBody, DialogSurface, Input, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Search20Regular } from '@fluentui/react-icons';
import { searchSchema, type RootKind, type SchemaIndex, type SearchEntry } from '../../../shared/gqlSchema';

const useStyles = makeStyles({
  surface: { maxWidth: '680px', width: 'calc(100vw - 48px)', padding: '12px' },
  list: { marginTop: '8px', maxHeight: '56vh', overflowY: 'auto', display: 'flex', flexDirection: 'column' },
  hit: {
    display: 'grid',
    gridTemplateColumns: '92px minmax(0, 1fr)',
    gap: '2px 10px',
    padding: '6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: 'none',
    background: 'transparent',
    textAlign: 'left',
    color: tokens.colorNeutralForeground1,
    cursor: 'pointer',
  },
  on: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  kind: { fontSize: '11px', color: tokens.colorNeutralForeground3, textTransform: 'uppercase', letterSpacing: '0.04em', paddingTop: '2px' },
  label: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  deprecated: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  detail: { gridColumn: 2, fontSize: '11px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  empty: { padding: '10px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  foot: { marginTop: '6px', fontSize: '11px', color: tokens.colorNeutralForeground3 },
});

const KIND: Record<SearchEntry['kind'], string> = { type: 'Type', field: 'Field', argument: 'Argument', enumValue: 'Enum value', inputField: 'Input field' };

interface Props {
  open: boolean;
  index: SchemaIndex | null;
  onClose: () => void;
  onOpen: (type: string, field?: string) => void;
  onAdd: (kind: RootKind, field: string) => void;
  /** The words it opens with (the command bar's search box, its last line). */
  initialText?: string;
}

export function GraphqlSearch({ open, index, onClose, onOpen, onAdd, initialText }: Props) {
  const styles = useStyles();
  const [text, setText] = useState('');
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && initialText !== undefined) setText(initialText);
  }
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement | null>(null);
  const hits = useMemo(() => (index ? searchSchema(index, text) : []), [index, text]);

  useEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const pick = (e: SearchEntry, add: boolean): void => {
    const root = index?.roots.find((r) => r.typeName === e.typeName);
    if (add && root && e.kind === 'field' && root.kind !== 'subscription' && e.field) onAdd(root.kind, e.field);
    else onOpen(e.typeName, e.kind === 'type' ? undefined : e.field);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(_, d) => {
        if (!d.open) onClose();
      }}
    >
      <DialogSurface className={styles.surface} aria-label="Search the schema">
        <DialogBody style={{ display: 'block' }}>
          <Input
            autoFocus
            value={text}
            onChange={(_, d) => {
              setText(d.value);
              setAt(0);
            }}
            contentBefore={<Search20Regular />}
            placeholder="Types, fields, arguments, enum values, descriptions"
            style={{ width: '100%' }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAt((i) => Math.min(hits.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && hits[at]) {
                e.preventDefault();
                pick(hits[at], e.altKey);
              }
            }}
          />
          <div className={styles.list} ref={list} role="listbox" aria-label="Results">
            {text.trim() && !hits.length && <div className={styles.empty}>Nothing in the schema says “{text.trim()}”.</div>}
            {hits.map((h, i) => (
              <button
                key={`${h.kind}:${h.label}`}
                type="button"
                role="option"
                aria-selected={i === at}
                data-i={i}
                className={mergeClasses(styles.hit, i === at && styles.on)}
                onMouseEnter={() => setAt(i)}
                onClick={(e) => pick(h, e.altKey)}
              >
                <span className={styles.kind}>{KIND[h.kind]}</span>
                <span className={mergeClasses(styles.label, h.deprecated && styles.deprecated)}>
                  {h.label} <span style={{ opacity: 0.7 }}>{h.kind === 'type' ? '' : `: ${h.detail}`}</span>
                </span>
                {h.description && <span className={styles.detail}>{h.description}</span>}
              </button>
            ))}
          </div>
          <div className={styles.foot}>Enter opens its page · Alt Enter puts a query’s field in the operation · Esc closes</div>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
