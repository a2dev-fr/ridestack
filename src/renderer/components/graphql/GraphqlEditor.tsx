// The counter's Text view (decisions 1A, 2A: « l'atelier »): CodeMirror 6 with cm6-graphql
// (completion from the schema, validation as you type, Ctrl click to a type), hover from
// graphql-language-service, the server's errors marked on their lines. The text is the truth:
// the ticket's gestures come here as small transactions (one history, one undo), and the editor
// stays mounted when the Text view isn't on screen so they still land. Lot ② (2A): without the
// ticket on screen, the text keeps a box in the margin for each field (a click takes it out) and,
// under each selection, the ghost line « + 5 more fields of Order » (a click lists them, one adds
// it); these helpers go as soon as the ticket is on screen.
import { useEffect, useRef, type MutableRefObject } from 'react';
import { makeStyles } from '@fluentui/react-components';
import { Compartment, EditorState, Prec, RangeSet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { lintGutter } from '@codemirror/lint';
import { graphql, offsetToPos, updateSchema } from 'cm6-graphql';
import { getHoverInformation } from 'graphql-language-service';
import type { GraphQLSchema } from 'graphql';
import type { FieldMark, GhostLine, TextChange } from '../../../shared/gqlDocument';
import { editorTheme, highlight } from '../CodeEditor';
import { registerEditorCopy } from '../editorCopy';

const useStyles = makeStyles({
  host: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', '& > .cm-editor': { flex: 1, minHeight: 0 } },
});

/** What the counter does to the editor. */
export interface GraphqlEditorHandle {
  /** A ticket gesture: one transaction, undone as one. */
  apply: (changes: readonly TextChange[], select?: number) => void;
  undo: () => void;
  redo: () => void;
  focus: () => void;
  /** Puts the caret at an offset and shows it, at `screenY` (a viewport y) when given. */
  reveal: (offset: number, screenY?: number) => void;
  /** The viewport y of an offset, when it is drawn. */
  topOf: (offset: number) => number | null;
  replaceAll: (text: string) => void;
}

const setErrorLines = StateEffect.define<number[]>();
const errorLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    const effect = tr.effects.find((e) => e.is(setErrorLines));
    if (!effect) return value.map(tr.changes);
    const builder = new RangeSetBuilder<Decoration>();
    const lines = [...new Set(effect.value)].filter((n) => n >= 1 && n <= tr.state.doc.lines).sort((a, b) => a - b);
    for (const n of lines) builder.add(tr.state.doc.line(n).from, tr.state.doc.line(n).from, Decoration.line({ class: 'cm-serverError' }));
    return builder.finish();
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** What the text keeps of the ticket when it isn't on screen (2A). */
export interface TextHelpers {
  marks: FieldMark[];
  ghosts: GhostLine[];
}

interface HelperCallbacks {
  onUncheck: (path: string[]) => void;
  onAddField: (path: string[], field: string) => void;
}

class BoxMarker extends GutterMarker {
  constructor(readonly path: string[]) {
    super();
  }
  eq(other: BoxMarker): boolean {
    return other.path.join('.') === this.path.join('.');
  }
  toDOM(): Node {
    const el = document.createElement('span');
    el.className = 'cm-gqlBox';
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', 'true');
    el.setAttribute('aria-label', `Take ${this.path[this.path.length - 1]} out`);
    el.title = `${this.path.join(' › ')}: a click takes it out (Ctrl Z puts it back)`;
    return el;
  }
}

class GhostWidget extends WidgetType {
  constructor(
    readonly ghost: GhostLine,
    readonly indent: number,
    readonly callbacks: { current: HelperCallbacks },
  ) {
    super();
  }
  eq(other: GhostWidget): boolean {
    return other.ghost.at === this.ghost.at && other.ghost.fields.length === this.ghost.fields.length && other.indent === this.indent && other.ghost.typeName === this.ghost.typeName;
  }
  toDOM(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-gqlGhost';
    wrap.style.paddingLeft = `calc(${this.indent}ch + 6px)`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-gqlGhostBtn';
    const n = this.ghost.fields.length;
    button.textContent = `+ ${n} more field${n === 1 ? '' : 's'} of ${this.ghost.typeName}`;
    button.setAttribute('aria-expanded', 'false');
    const list = document.createElement('div');
    list.className = 'cm-gqlGhostList';
    list.hidden = true;
    for (const f of this.ghost.fields.slice(0, 60)) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'cm-gqlGhostItem';
      item.textContent = `${f.name}  ${f.type}`;
      if (f.description) item.title = f.description;
      item.addEventListener('mousedown', (e) => e.preventDefault());
      item.addEventListener('click', () => this.callbacks.current.onAddField(this.ghost.path, f.name));
      list.appendChild(item);
    }
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => {
      list.hidden = !list.hidden;
      button.setAttribute('aria-expanded', String(!list.hidden));
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') list.hidden = true;
    });
    wrap.append(button, list);
    return wrap;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const setHelpers = StateEffect.define<{ helpers: TextHelpers | null; callbacks: { current: HelperCallbacks } }>();
interface HelperState {
  boxes: RangeSet<GutterMarker>;
  ghosts: DecorationSet;
}
const helperField = StateField.define<HelperState>({
  create: () => ({ boxes: RangeSet.empty, ghosts: Decoration.none }),
  update(value, tr) {
    const effect = tr.effects.find((e) => e.is(setHelpers));
    if (!effect) return tr.docChanged ? { boxes: value.boxes.map(tr.changes), ghosts: value.ghosts.map(tr.changes) } : value;
    const h = effect.value.helpers;
    if (!h) return { boxes: RangeSet.empty, ghosts: Decoration.none };
    const doc = tr.state.doc;
    const boxes = new RangeSetBuilder<GutterMarker>();
    for (const m of [...h.marks].sort((a, b) => a.line - b.line)) if (m.line >= 1 && m.line <= doc.lines) boxes.add(doc.line(m.line).from, doc.line(m.line).from, new BoxMarker(m.path));
    const ghosts = new RangeSetBuilder<Decoration>();
    for (const g of [...h.ghosts].sort((a, b) => a.at - b.at)) {
      if (g.at > doc.length) continue;
      const line = doc.lineAt(g.at);
      const indent = (/^\s*/.exec(line.text)?.[0].length ?? 0) + 2;
      ghosts.add(line.from, line.from, Decoration.widget({ widget: new GhostWidget(g, indent, effect.value.callbacks), block: true, side: -1 }));
    }
    return { boxes: boxes.finish(), ghosts: ghosts.finish() };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.ghosts),
});

/** Hover: what graphql-language-service says of the field, argument or type under the pointer. */
function hover(schemaRef: MutableRefObject<GraphQLSchema | null>) {
  return hoverTooltip((view, pos) => {
    const schema = schemaRef.current;
    if (!schema) return null;
    const text = view.state.doc.toString();
    let contents: unknown;
    try {
      contents = getHoverInformation(schema, text, offsetToPos(view.state.doc, pos), undefined, { useMarkdown: false });
    } catch {
      return null;
    }
    const value = typeof contents === 'string' ? contents : Array.isArray(contents) ? contents.map((c) => (typeof c === 'string' ? c : (c as { value?: string }).value ?? '')).join('\n') : '';
    if (!value.trim()) return null;
    const word = view.state.wordAt(pos);
    return {
      pos: word?.from ?? pos,
      end: word?.to ?? pos,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.className = 'cm-gqlHover';
        dom.textContent = value;
        return { dom };
      },
    };
  });
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  onCaret: (offset: number) => void;
  schema: GraphQLSchema | null;
  dark: boolean;
  /** Ctrl Enter, Ctrl Alt Enter (Nitro's). */
  onRun: () => void;
  /** Shift Alt F (Nitro's) and the button. */
  onPrettify: () => void;
  /** Ctrl click on a field or type: its page. */
  onShowInDocs: (type?: string, field?: string) => void;
  /** A cURL or a fetch pasted: the counter opens its operation instead. True when it did. */
  onPasteRequest: (text: string) => boolean;
  /** Lines of the server's errors (from 1). */
  errorLines: number[];
  handleRef: MutableRefObject<GraphqlEditorHandle | null>;
  /** The ticket isn't on screen: the margin's boxes and the ghost lines (null: none). */
  helpers: TextHelpers | null;
  onUncheck: (path: string[]) => void;
  onAddField: (path: string[], field: string) => void;
}

export function GraphqlEditor({ value, onChange, onCaret, schema, dark, onRun, onPrettify, onShowInDocs, onPasteRequest, errorLines: serverLines, handleRef, helpers, onUncheck, onAddField }: Props) {
  const helperCallbacks = useRef<HelperCallbacks>({ onUncheck, onAddField });
  useEffect(() => {
    helperCallbacks.current = { onUncheck, onAddField };
  });
  const styles = useStyles();
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const docText = useRef(value);
  const schemaRef = useRef<GraphQLSchema | null>(schema);
  const latest = useRef({ onChange, onCaret, onRun, onPrettify, onShowInDocs, onPasteRequest });
  useEffect(() => {
    latest.current = { onChange, onCaret, onRun, onPrettify, onShowInDocs, onPasteRequest };
  });
  const parts = useRef({ theme: new Compartment(), language: new Compartment() });

  useEffect(() => {
    if (!host.current) return;
    const p = parts.current;
    const run = (): boolean => {
      latest.current.onRun();
      return true;
    };
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          Prec.highest(
            keymap.of([
              { key: 'Mod-Enter', run },
              { key: 'Mod-Alt-Enter', run },
              {
                key: 'Shift-Alt-f',
                run: () => {
                  latest.current.onPrettify();
                  return true;
                },
              },
            ]),
          ),
          lineNumbers(),
          highlightActiveLineGutter(),
          lintGutter(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          bracketMatching(),
          closeBrackets(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          syntaxHighlighting(highlight),
          p.language.of(
            graphql(schema ?? undefined, {
              onShowInDocs: (field, type, parentType) => latest.current.onShowInDocs(type ?? parentType, field),
            }),
          ),
          p.theme.of(editorTheme(dark)),
          errorLines,
          helperField,
          gutter({
            class: 'cm-gqlBoxes',
            markers: (v) => v.state.field(helperField).boxes,
            domEventHandlers: {
              mousedown: (v, line) => {
                let hit: BoxMarker | null = null;
                v.state.field(helperField).boxes.between(line.from, line.from, (_from, _to, m) => {
                  hit = m as BoxMarker;
                });
                const found = hit as BoxMarker | null;
                if (!found) return false;
                helperCallbacks.current.onUncheck(found.path);
                return true;
              },
            },
          }),
          hover(schemaRef),
          EditorView.theme({
            '.cm-serverError': { backgroundColor: 'color-mix(in srgb, #d13438 14%, transparent)' },
            '.cm-gqlHover': { padding: '6px 8px', maxWidth: '420px', whiteSpace: 'pre-wrap', fontSize: '12px' },
            '.cm-gqlBoxes .cm-gutterElement': { width: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' },
            '.cm-gqlBox': { display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', backgroundColor: 'var(--colorBrandBackground)', boxShadow: 'inset 0 0 0 1px var(--colorBrandBackground)' },
            '.cm-gqlBox::after': { content: '"✓"', display: 'block', color: 'var(--colorNeutralForegroundOnBrand)', fontSize: '9px', lineHeight: '10px', textAlign: 'center' },
            '.cm-gqlGhost': { fontFamily: 'inherit', fontSize: '12px', lineHeight: '18px' },
            '.cm-gqlGhostBtn': { border: 'none', background: 'transparent', padding: 0, color: 'var(--colorNeutralForeground4)', fontStyle: 'italic', cursor: 'pointer', font: 'inherit' },
            '.cm-gqlGhostBtn:hover': { color: 'var(--colorBrandForeground1)', textDecoration: 'underline' },
            '.cm-gqlGhostList': { display: 'flex', flexWrap: 'wrap', gap: '4px', padding: '4px 0 6px' },
            '.cm-gqlGhostItem': { border: '1px solid var(--colorNeutralStroke2)', borderRadius: '10px', background: 'var(--colorNeutralBackground1)', color: 'var(--colorNeutralForeground2)', padding: '0 8px', cursor: 'pointer', font: 'inherit', fontSize: '11px' },
            '.cm-gqlGhostItem:hover': { borderColor: 'var(--colorBrandStroke1)', color: 'var(--colorBrandForeground1)' },
          }),
          EditorView.domEventHandlers({
            paste: (e) => {
              const text = e.clipboardData?.getData('text') ?? '';
              if (text && latest.current.onPasteRequest(text)) {
                e.preventDefault();
                return true;
              }
              return false;
            },
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'The operation, as text', spellcheck: 'false' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              docText.current = u.state.doc.toString();
              latest.current.onChange(docText.current);
            }
            if (u.selectionSet || u.docChanged) latest.current.onCaret(u.state.selection.main.head);
          }),
        ],
      }),
    });
    view.current = v;
    const unregisterCopy = registerEditorCopy(v);
    docText.current = v.state.doc.toString();
    handleRef.current = {
      apply: (changes, select) => {
        const at = select !== undefined ? Math.min(select, v.state.doc.length + changes.reduce((n, c) => n + c.insert.length - (c.to - c.from), 0)) : undefined;
        v.dispatch({ changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })), ...(at !== undefined ? { selection: { anchor: at } } : {}), userEvent: 'input.ticket' });
      },
      undo: () => void undo(v),
      redo: () => void redo(v),
      focus: () => v.focus(),
      reveal: (offset, screenY) => {
        const at = Math.max(0, Math.min(offset, v.state.doc.length));
        const rect = v.scrollDOM.getBoundingClientRect();
        const margin = screenY !== undefined ? Math.max(0, Math.min(rect.height - 20, screenY - rect.top)) : undefined;
        v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, margin !== undefined ? { y: 'start', yMargin: margin } : { y: 'center' }) });
      },
      topOf: (offset) => {
        const c = v.coordsAtPos(Math.max(0, Math.min(offset, v.state.doc.length)));
        return c ? c.top : null;
      },
      replaceAll: (text) => {
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
      },
    };
    return () => {
      unregisterCopy();
      v.destroy();
      view.current = null;
      handleRef.current = null;
    };
    // Created once; the effects below keep it in step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A text set from outside (a pasted request, Prettify) replaces the document, undoable.
  useEffect(() => {
    const v = view.current;
    if (!v || docText.current === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    schemaRef.current = schema;
    const v = view.current;
    if (v) updateSchema(v, schema ?? undefined);
  }, [schema]);

  useEffect(() => {
    view.current?.dispatch({ effects: parts.current.theme.reconfigure(editorTheme(dark)) });
  }, [dark]);

  useEffect(() => {
    view.current?.dispatch({ effects: setHelpers.of({ helpers, callbacks: helperCallbacks }) });
  }, [helpers]);

  const linesKey = serverLines.join(',');
  useEffect(() => {
    view.current?.dispatch({ effects: setErrorLines.of(linesKey ? linesKey.split(',').map(Number) : []) });
  }, [linesKey]);

  return <div ref={host} className={styles.host} />;
}
