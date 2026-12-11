// The counter's Ticket view (decisions 1A, 2A: « le guichet »; lot ② the full ticket): every field
// of the operation, checked or not, the selected ones first in the text's order, then what the
// type could give; the arguments of a field in forms (GraphqlArgs); a fragment shown as a node, its
// fields read only, with Inline it into the ticket. A box checked or unchecked, an argument set, is
// a small change of the text at its place (shared/gqlDocument.ts, shared/gqlArgs.ts), dispatched
// into the editor's history: one undo for both views. The cost gauge and its stalactites sit in
// the head. Without the text on screen it keeps the band « As text » (the lines it writes, and as
// chips what it can't show: a fragment, an alias, a directive, a syntax error, each opening the
// text at its line); without the map (lot ④), the trip in one line.
import { memo, useCallback, useImperativeHandle, useMemo, useRef, useState, type ReactElement, type Ref } from 'react';
import { Badge, Button, Checkbox, Link, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowRight12Regular, BookOpen16Regular, ChevronDown12Regular, ChevronRight12Regular, TextAlignLeft16Regular } from '@fluentui/react-icons';
import type { GraphQLSchema } from 'graphql';
import { unselectedRows, type DocError, type Ticket, type TicketRow } from '../../../shared/gqlDocument';
import type { ArgForm } from '../../../shared/gqlArgs';
import { tripStops, type CostEstimate } from '../../../shared/gqlCost';
import { GraphqlArgs } from './GraphqlArgs';
import { CostGauge } from './GraphqlCost';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 0 16px', outline: 'none' },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '4px 12px 8px', borderBottom: `1px dashed ${tokens.colorNeutralStroke2}`, marginBottom: '4px' },
  opName: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minHeight: '28px',
    paddingRight: '10px',
    fontSize: tokens.fontSizeBase200,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover .gq-doc': { visibility: 'visible' },
    ':focus-within': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  focused: { boxShadow: `inset 3px 0 0 ${tokens.colorCompoundBrandStroke}` },
  twisty: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    flexShrink: 0,
  },
  spacer: { display: 'inline-block', width: '20px', flexShrink: 0 },
  name: { fontFamily: tokens.fontFamilyMonospace, whiteSpace: 'nowrap' },
  args: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  type: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground3, marginLeft: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  deprecated: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  doc: { visibility: 'hidden', marginLeft: 'auto', flexShrink: 0 },
  more: { padding: '2px 0', fontSize: tokens.fontSizeBase200 },
  chips: { display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '6px 12px' },
  notice: { padding: '16px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-start' },
  argBtn: { fontFamily: tokens.fontFamilyMonospace, minWidth: 0, padding: '0 4px', color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  readOnly: { color: tokens.colorNeutralForeground3 },
  band: { margin: '10px 12px 0', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden' },
  bandHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px', fontSize: tokens.fontSizeBase200, backgroundColor: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  bandLines: { margin: 0, padding: '6px 8px', maxHeight: '180px', overflow: 'auto', fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', lineHeight: '16px', whiteSpace: 'pre', color: tokens.colorNeutralForeground2 },
  trip: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', padding: '8px 12px 0', fontSize: tokens.fontSizeBase200 },
  stop: { border: 'none', background: 'transparent', padding: '0 2px', color: tokens.colorBrandForeground1, cursor: 'pointer', fontSize: tokens.fontSizeBase200, ':hover': { textDecoration: 'underline' } },
  bad: { color: tokens.colorPaletteRedForeground1 },
});

/** Unselected fields shown before "+ N more fields". */
const FIRST = 8;

export interface TicketHandle {
  topOf: (offset: number) => number | null;
  reveal: (offset: number, screenY?: number) => void;
  focus: () => void;
}

interface Props {
  ticket: Ticket | null;
  schema: GraphQLSchema | null;
  parseError: DocError | null;
  /** The document has no operation yet. */
  empty: boolean;
  /** Where the caret is in the text: the row it is in is marked. */
  focusOffset: number;
  onToggle: (path: string[], on: boolean) => void;
  onFocusOffset: (offset: number) => void;
  onOpenText: (offset: number) => void;
  onOpenType: (type: string, field?: string) => void;
  onStart: () => void;
  handleRef: Ref<TicketHandle>;
  /** Lot ②: a field's arguments as forms (null: the path isn't a field). */
  argForms: (path: string[]) => ArgForm[] | null;
  onSetArg: (path: string[], name: string, value: unknown) => void;
  /** Inline it into the ticket: a fragment's spread replaced by its fields. */
  onInline: (spreadStart: number) => void;
  estimate: CostEstimate | null;
  costOpen: boolean;
  onCost: () => void;
  /** The Text view is on screen: the band « As text » isn't needed. */
  textShown: boolean;
  /** Lot ④: the Map is on screen: the trip in one line isn't needed (2A). */
  mapShown: boolean;
  onOpenMap: () => void;
  /** The operation's text, for the band. */
  operationText: string;
}

/** The deepest selected row the offset is in. */
function rowAt(rows: readonly TicketRow[], offset: number): TicketRow | undefined {
  for (const r of rows) {
    if (r.start !== undefined && r.end !== undefined && offset >= r.start && offset <= r.end) return (r.children && rowAt(r.children, offset)) ?? r;
  }
  return undefined;
}

export const GraphqlTicket = memo(function GraphqlTicket({
  ticket,
  schema,
  parseError,
  empty,
  focusOffset,
  onToggle,
  onFocusOffset,
  onOpenText,
  onOpenType,
  onStart,
  handleRef,
  argForms,
  onSetArg,
  onInline,
  estimate,
  costOpen,
  onCost,
  textShown,
  mapShown,
  onOpenMap,
  operationText,
}: Props) {
  const styles = useStyles();
  const root = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState<ReadonlySet<string>>(new Set());
  // Arguments' forms: open for a root field or one with a required argument, unless folded.
  const [argsOpen, setArgsOpen] = useState<ReadonlySet<string>>(new Set());
  const [argsClosed, setArgsClosed] = useState<ReadonlySet<string>>(new Set());
  const focused = useMemo(() => (ticket ? rowAt(ticket.rows, focusOffset) : undefined), [ticket, focusOffset]);

  const elementAt = useCallback((offset: number): HTMLElement | null => {
    if (!ticket || !root.current) return null;
    const row = rowAt(ticket.rows, offset);
    return row ? root.current.querySelector<HTMLElement>(`[data-key="${CSS.escape(row.key)}"]`) : null;
  }, [ticket]);

  useImperativeHandle(
    handleRef,
    () => ({
      topOf: (offset) => elementAt(offset)?.getBoundingClientRect().top ?? null,
      reveal: (offset, screenY) => {
        const el = elementAt(offset);
        const box = root.current;
        if (!el || !box) return;
        if (screenY === undefined) el.scrollIntoView({ block: 'center' });
        else box.scrollTop += el.getBoundingClientRect().top - screenY;
        el.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
      },
      focus: () => {
        const el = (focused && root.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused.key)}"] input`)) ?? root.current?.querySelector<HTMLElement>('input');
        (el ?? root.current)?.focus({ preventScroll: true });
      },
    }),
    [elementAt, focused],
  );

  const toggleSet = (set: (f: (s: ReadonlySet<string>) => ReadonlySet<string>) => void, key: string): void =>
    set((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const renderRows = (rows: readonly TicketRow[], depth: number, parentKey: string, parentType: string, parentStart: number | undefined): ReactElement[] => {
    const selected = rows.filter((r) => r.selected);
    const rest = rows.filter((r) => !r.selected);
    const showAll = more.has(parentKey);
    const shown = [...selected, ...(showAll ? rest : rest.slice(0, FIRST))];
    const out: ReactElement[] = [];
    for (const r of shown) {
      const expanded = r.composite && (r.selected ? !closed.has(r.key) : open.has(r.key));
      const children = expanded && schema ? (r.selected ? (r.children ?? []) : unselectedRows(schema, r.typeName, r.path)) : null;
      const argText = r.args.filter((a) => a.value !== undefined || a.required).map((a) => `${a.name}: ${a.value ?? `${a.type}`}`);
      const hasArgs = r.selected && !r.readOnly && r.args.length > 0;
      const argsShown = hasArgs && (argsOpen.has(r.key) || (!argsClosed.has(r.key) && (r.path.length === 1 || r.args.some((a) => a.required))));
      const forms = argsShown ? argForms(r.path) : null;
      out.push(
        <div
          key={r.key}
          data-key={r.key}
          className={mergeClasses(styles.row, focused?.key === r.key && styles.focused)}
          style={{ paddingLeft: `${8 + depth * 18}px` }}
          onFocus={() => onFocusOffset(r.start ?? parentStart ?? 0)}
        >
          {r.composite ? (
            <button
              type="button"
              className={styles.twisty}
              aria-label={expanded ? `Fold ${r.name}` : `Open ${r.name}`}
              tabIndex={-1}
              onClick={() => (r.selected ? toggleSet(setClosed, r.key) : toggleSet(setOpen, r.key))}
            >
              {expanded ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
            </button>
          ) : (
            <span className={styles.spacer} />
          )}
          <Checkbox
            size="medium"
            checked={r.selected}
            disabled={r.readOnly}
            aria-label={`${r.alias ? `${r.alias}: ` : ''}${r.name}${r.readOnly ? ' (in a fragment: edited in Text)' : ''}`}
            onChange={(_, d) => onToggle(r.path, !!d.checked)}
          />
          <span className={mergeClasses(styles.name, r.deprecated !== undefined && styles.deprecated, r.readOnly && styles.readOnly)}>
            {r.alias ? `${r.alias}: ` : ''}
            {r.name}
          </span>
          {hasArgs ? (
            <Tooltip content={argsShown ? 'Fold the arguments' : 'The arguments, in a form'} relationship="label">
              <Button
                size="small"
                appearance="transparent"
                className={styles.argBtn}
                aria-expanded={argsShown}
                onClick={() => {
                  if (argsShown) {
                    toggleSet(setArgsClosed, r.key);
                    setArgsOpen((s0) => {
                      const n0 = new Set(s0);
                      n0.delete(r.key);
                      return n0;
                    });
                  } else {
                    toggleSet(setArgsOpen, r.key);
                    setArgsClosed((s0) => {
                      const n0 = new Set(s0);
                      n0.delete(r.key);
                      return n0;
                    });
                  }
                }}
              >
                ({argText.length ? argText.join(', ') : `${r.args.length} argument${r.args.length === 1 ? '' : 's'}`})
              </Button>
            </Tooltip>
          ) : (
            argText.length > 0 && <span className={styles.args}>({argText.join(', ')})</span>
          )}
          <span className={styles.type}>{r.type}</span>
          {r.fragment && r.start !== undefined && (
            <Tooltip content="Its fields become boxes of the ticket; the fragment goes when nothing else spreads it." relationship="description">
              <Button size="small" appearance="subtle" onClick={() => onInline(r.start!)}>
                Inline it into the ticket
              </Button>
            </Tooltip>
          )}
          {r.deprecated !== undefined && (
            <Tooltip content={r.deprecated} relationship="description">
              <Badge appearance="tint" color="warning" size="small">
                deprecated
              </Badge>
            </Tooltip>
          )}
          {r.hidden?.length ? (
            <Badge appearance="tint" size="small">
              +{r.hidden.length} in Text
            </Badge>
          ) : null}
          <Tooltip content={r.description ? `${r.typeName}: ${r.description}` : `The page of ${r.typeName}`} relationship="label">
            <Button className={mergeClasses(styles.doc, 'gq-doc')} size="small" appearance="subtle" icon={<BookOpen16Regular />} tabIndex={-1} onClick={() => onOpenType(parentType, r.name)} />
          </Tooltip>
        </div>,
      );
      if (forms?.length) {
        out.push(
          <div key={`${r.key}:args`} style={{ paddingLeft: `${48 + depth * 18}px` }}>
            <GraphqlArgs forms={forms} onSet={(name, value) => onSetArg(r.path, name, value)} onOpenText={() => onOpenText(r.start ?? 0)} />
          </div>,
        );
      }
      if (children) out.push(...renderRows(children, depth + 1, r.key, r.typeName, r.start ?? parentStart));
    }
    if (!showAll && rest.length > FIRST) {
      out.push(
        <div key={`${parentKey}:more`} className={styles.more} style={{ paddingLeft: `${36 + depth * 18}px` }}>
          <Link onClick={() => toggleSet(setMore, parentKey)}>
            + {rest.length - FIRST} more fields of {parentType}
          </Link>
        </div>,
      );
    }
    return out;
  };

  const trip = useMemo(() => (estimate ? tripStops(estimate) : []), [estimate]);
  const lines = operationText ? operationText.replace(/\s+$/, '').split('\n') : [];
  const band = (
    <section className={styles.band} aria-label="As text">
      <div className={styles.bandHead}>
        <TextAlignLeft16Regular />
        <b>As text</b>
        <span className={styles.muted}>{lines.length} lines · the ticket writes them, you can type them</span>
        <span style={{ flex: 1 }} />
        <Button size="small" appearance="subtle" onClick={() => onOpenText(parseError?.offset ?? ticket?.operation.start ?? 0)}>
          Open as text · Alt 2
        </Button>
      </div>
      {(parseError || (ticket && ticket.hidden.length > 0)) && (
        <div className={styles.chips}>
          {parseError && (
            <Button size="small" appearance="outline" className={styles.bad} onClick={() => onOpenText(parseError.offset)}>
              line {parseError.line}: {parseError.message}
            </Button>
          )}
          {ticket?.hidden.map((h) => (
            <Button key={`${h.kind}${h.start}`} size="small" appearance="outline" onClick={() => onOpenText(h.start)}>
              Only in the text: {h.label} · line {h.line}
            </Button>
          ))}
        </div>
      )}
      <pre className={styles.bandLines}>{lines.slice(0, 40).join('\n')}{lines.length > 40 ? `\n… ${lines.length - 40} more lines` : ''}</pre>
    </section>
  );

  let body: ReactElement;
  if (parseError) {
    body = (
      <div className={styles.notice}>
        <span>The text has an error, line {parseError.line}: {parseError.message}</span>
        <Button size="small" onClick={() => onOpenText(parseError.offset)}>
          Show it in Text
        </Button>
      </div>
    );
  } else if (!schema) {
    body = <div className={styles.notice}>The ticket shows the schema’s fields: it waits for the schema.</div>;
  } else if (empty || !ticket) {
    body = (
      <div className={styles.notice}>
        <span>No operation yet.</span>
        <Button size="small" appearance="primary" onClick={onStart}>
          Start a query
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        <div className={styles.head}>
          <Badge appearance="filled" color={ticket.operation.kind === 'mutation' ? 'danger' : 'brand'} size="small">
            {ticket.operation.kind}
          </Badge>
          <span className={styles.opName}>{ticket.operation.name ?? '(anonymous)'}</span>
          <span className={styles.muted}>
            on {ticket.rootType} · {ticket.selectedCount} {ticket.selectedCount === 1 ? 'field' : 'fields'}
          </span>
          {estimate && <CostGauge estimate={estimate} open={costOpen} onToggle={onCost} />}
        </div>
        {ticket.hidden.length > 0 && (
          <div className={styles.chips}>
            {ticket.hidden.map((h) => (
              <Button key={h.start} size="small" appearance="outline" onClick={() => onOpenText(h.start)}>
                {h.label} · line {h.line}
              </Button>
            ))}
          </div>
        )}
        <div role="tree" aria-label="The operation’s fields">
          {renderRows(ticket.rows, 0, '', ticket.rootType, ticket.operation.start)}
        </div>
        {trip.length > 0 && !mapShown && (
          <div className={styles.trip} aria-label="The trip, in one line">
            <button type="button" className={styles.stop} onClick={onOpenMap} title="The map: Alt 3">
              {ticket.rootType}
            </button>
            {trip.map((st, i) => (
              <span key={st.key} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                {i === 0 ? <ArrowRight12Regular /> : <span className={styles.muted}>·</span>}
                <button type="button" className={styles.stop} onClick={() => st.start !== undefined && onFocusOffset(st.start)} title={st.key}>
                  {st.typeName} ×{st.count.toLocaleString('en-US')}
                </button>
              </span>
            ))}
          </div>
        )}
        {!textShown && band}
      </>
    );
  }

  return (
    <div ref={root} className={styles.root} tabIndex={-1} aria-label="Ticket">
      {parseError && !textShown && band}
      {body}
    </div>
  );
});
