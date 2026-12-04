import { useEffect, useRef, type MutableRefObject } from 'react';
import { tokens } from '@fluentui/react-components';
import { Compartment, EditorState, Facet, Prec, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { json } from '@codemirror/lang-json';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { appTokens } from '../theme/appTokens';
import { changedLines } from '../lineDiff';
import { registerEditorCopy } from './editorCopy';

/** No text to count changes from (a new message): no line is marked. */
const NO_ORIGINAL = '\u0000no original';

/** The text the changes are counted from (the message as received). */
const originalText = Facet.define<string, string>({ combine: (values) => values[0] ?? NO_ORIGINAL });

class ChangedMarker extends GutterMarker {
  elementClass = 'cm-changedLine';
}
const changed = new ChangedMarker();

/** Lines that differ from the original, marked in their own margin. */
const changedField = StateField.define<RangeSet<GutterMarker>>({
  create: (state) => changedMarks(state),
  update: (value, tr) =>
    tr.docChanged || tr.startState.facet(originalText) !== tr.state.facet(originalText) ? changedMarks(tr.state) : value,
});

function changedMarks(state: EditorState): RangeSet<GutterMarker> {
  const original = state.facet(originalText);
  if (original === NO_ORIGINAL) return RangeSet.empty;
  const lines = changedLines(original, state.doc.toString());
  if (!lines || lines.size === 0) return RangeSet.empty;
  const marks = [...lines]
    .filter((n) => n <= state.doc.lines)
    .sort((x, y) => x - y)
    .map((n) => changed.range(state.doc.line(n).from));
  return RangeSet.of(marks);
}

const changeGutter: Extension = [
  changedField,
  gutter({ class: 'cm-changeGutter', markers: (view) => view.state.field(changedField) }),
];

/** The Composer's variables ({{$uuid}}…), marked where they are. */
const variableMarks = new MatchDecorator({
  regexp: /\{\{\$(?:uuid|now|n|randomInt)\}\}/g,
  decoration: Decoration.mark({ class: 'cm-variable' }),
});
const variablesPlugin = ViewPlugin.fromClass(
  class {
    marks: DecorationSet;
    constructor(view: EditorView) {
      this.marks = variableMarks.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.marks = variableMarks.updateDeco(u, this.marks);
    }
  },
  { decorations: (p) => p.marks },
);

/** What a parent can do to the editor: insert text where the cursor is. */
export interface CodeEditorHandle {
  insert: (text: string) => void;
  revealPosition: (offset: number) => void;
  focus: () => void;
}

interface EditorRange { from: number; to: number }

const setQueryRange = StateEffect.define<EditorRange | null>();
const queryHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    const effect = tr.effects.find((e) => e.is(setQueryRange));
    if (!effect) return value.map(tr.changes);
    const range = effect.value;
    return range && range.from < range.to && range.to <= tr.newDoc.length
      ? Decoration.set([Decoration.mark({ class: 'cm-queryTarget' }).range(range.from, range.to)])
      : Decoration.none;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: appTokens.jsonKey },
  { tag: tags.string, color: appTokens.jsonString },
  { tag: tags.number, color: appTokens.jsonNumber },
  { tag: [tags.bool, tags.null], color: appTokens.jsonBool },
  { tag: [tags.punctuation, tags.separator, tags.brace, tags.squareBracket], color: tokens.colorNeutralForeground3 },
  // SQL (the SQL explorer's console and DDL).
  { tag: tags.keyword, color: appTokens.jsonKey, fontWeight: '600' },
  { tag: [tags.typeName, tags.standard(tags.name)], color: appTokens.jsonNumber },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: tokens.colorNeutralForeground4, fontStyle: 'italic' },
  { tag: [tags.special(tags.name), tags.variableName], color: tokens.colorNeutralForeground1 },
  { tag: tags.operator, color: tokens.colorNeutralForeground2 },
]);

export function editorTheme(dark: boolean): Extension {
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: tokens.colorNeutralBackground3,
        color: tokens.colorNeutralForeground1,
        fontSize: '12px',
        border: `1px solid ${tokens.colorNeutralStroke1}`,
        borderRadius: tokens.borderRadiusMedium,
      },
      '&.cm-focused': { outline: 'none', borderColor: tokens.colorCompoundBrandStroke, boxShadow: `0 0 0 1px ${tokens.colorCompoundBrandStroke}` },
      '.cm-scroller': { fontFamily: tokens.fontFamilyMonospace, lineHeight: '18px' },
      '.cm-content': { caretColor: tokens.colorNeutralForeground1, padding: '8px 0' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: tokens.colorNeutralForeground1 },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        { backgroundColor: `color-mix(in srgb, ${tokens.colorCompoundBrandStroke} 35%, transparent)` },
      '.cm-gutters': {
        backgroundColor: tokens.colorNeutralBackground3,
        color: tokens.colorNeutralForeground4,
        borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
      },
      '.cm-activeLine': { backgroundColor: `color-mix(in srgb, ${tokens.colorNeutralForeground1} 4%, transparent)` },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: tokens.colorNeutralForeground2 },
      '.cm-changeGutter': { width: '4px' },
      '.cm-changeGutter .cm-gutterElement': { padding: 0 },
      '.cm-changedLine': { backgroundColor: tokens.colorCompoundBrandStroke },
      '.cm-matchingBracket': { backgroundColor: `color-mix(in srgb, ${tokens.colorCompoundBrandStroke} 25%, transparent)`, outline: 'none' },
      '.cm-searchMatch': { backgroundColor: appTokens.hit },
      '.cm-panels': { backgroundColor: tokens.colorNeutralBackground2, color: tokens.colorNeutralForeground1 },
      '.cm-panels-top': { borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
      '.cm-textfield': { backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, border: `1px solid ${tokens.colorNeutralStroke1}` },
      '.cm-button': { backgroundImage: 'none', backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, border: `1px solid ${tokens.colorNeutralStroke1}` },
      '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: `underline wavy ${tokens.colorPaletteRedBorder2}` },
      '.cm-queryTarget': { backgroundColor: `color-mix(in srgb, ${tokens.colorCompoundBrandStroke} 18%, transparent)`, borderRadius: '2px' },
      '.cm-variable': {
        color: tokens.colorPaletteBerryForeground2,
        backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteBerryForeground2} 16%, transparent)`,
        borderRadius: tokens.borderRadiusSmall,
      },
      // Inside a JSON string, the string's colour gives way to the variable's.
      '.cm-variable *': { color: tokens.colorPaletteBerryForeground2 },
      '.cm-tooltip': { backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, border: `1px solid ${tokens.colorNeutralStroke2}` },
    },
    { dark },
  );
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  /** JSON: coloured, and its error marked. */
  json: boolean;
  /** The text as received: the lines that differ get a mark in the margin. None: no mark. */
  original?: string;
  /** Where the JSON stops being JSON (an offset in `value`). */
  error?: { offset: number; message: string } | null;
  dark: boolean;
  ariaLabel: string;
  disabled?: boolean;
  /** Marks the Composer's variables ({{$uuid}}…). */
  variables?: boolean;
  /** Set to what a parent can do to the editor (insert at the cursor). */
  handleRef?: MutableRefObject<CodeEditorHandle | null>;
  /** Another language than JSON (SQL with its completion): replaces `json`. Set once. */
  language?: Extension;
  /** Ctrl Enter (the console's Run). */
  onRun?: () => void;
  /** Ctrl Shift Enter (the console's Run script). */
  onRunScript?: () => void;
  onSelectionChange?: (range: EditorRange, moved: boolean) => void;
  queryRange?: EditorRange | null;
  /** Ctrl S (Save). */
  onSave?: () => void;
  /** Ctrl Shift S (Save as). */
  onSaveAs?: () => void;
}

/**
 * A code editor (CodeMirror 6) for a message body: line numbers, JSON colours,
 * the JSON error in the margin, changed lines marked, search (Ctrl F), undo.
 * The text is never changed by the editor itself: what is typed is what is sent.
 */
export function CodeEditor({ value, onChange, json: isJson, original, error, dark, ariaLabel, disabled, variables, handleRef, language, onRun, onRunScript, onSelectionChange, queryRange, onSave, onSaveAs }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  // The document as a string, as of the last change: a value that is the document already needs no dispatch.
  const docText = useRef(value);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const onRunScriptRef = useRef(onRunScript);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onSaveRef = useRef(onSave);
  const onSaveAsRef = useRef(onSaveAs);
  useEffect(() => {
    onChangeRef.current = onChange;
    onRunRef.current = onRun;
    onRunScriptRef.current = onRunScript;
    onSelectionChangeRef.current = onSelectionChange;
    onSaveRef.current = onSave;
    onSaveAsRef.current = onSaveAs;
  });
  // What can change after the editor exists.
  const parts = useRef({
    language: new Compartment(),
    theme: new Compartment(),
    original: new Compartment(),
    editable: new Compartment(),
  });

  useEffect(() => {
    if (!host.current) return;
    const p = parts.current;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-Shift-Enter',
                run: () => {
                  if (!onRunScriptRef.current) return false;
                  onRunScriptRef.current();
                  return true;
                },
              },
              {
                key: 'Mod-Enter',
                run: () => {
                  if (!onRunRef.current) return false;
                  onRunRef.current();
                  return true;
                },
              },
              {
                key: 'Mod-s',
                run: () => {
                  if (!onSaveRef.current) return false;
                  onSaveRef.current();
                  return true;
                },
              },
              {
                key: 'Mod-Shift-s',
                run: () => {
                  if (!onSaveAsRef.current) return false;
                  onSaveAsRef.current();
                  return true;
                },
              },
            ]),
          ),
          lineNumbers(),
          highlightActiveLineGutter(),
          changeGutter,
          lintGutter(),
          queryHighlight,
          history(),
          drawSelection(),
          highlightActiveLine(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          syntaxHighlighting(highlight),
          p.language.of(language ?? (isJson ? json() : [])),
          p.theme.of(editorTheme(dark)),
          p.original.of(originalText.of(original ?? NO_ORIGINAL)),
          p.editable.of(EditorView.editable.of(!disabled)),
          variables ? variablesPlugin : [],
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, spellcheck: 'false' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              docText.current = u.state.doc.toString();
              onChangeRef.current(docText.current);
            }
            if (u.selectionSet || u.docChanged) {
              const { from, to } = u.state.selection.main;
              onSelectionChangeRef.current?.({ from, to }, u.selectionSet && !u.docChanged);
            }
          }),
        ],
      }),
    });
    view.current = v;
    const unregisterCopy = registerEditorCopy(v);
    // As the document holds it: line breaks of a value are made one kind.
    docText.current = v.state.doc.toString();
    if (handleRef) {
      handleRef.current = {
        insert: (text) => {
          v.dispatch(v.state.replaceSelection(text));
          v.focus();
        },
        revealPosition: (offset) => {
          const at = Math.max(0, Math.min(offset, v.state.doc.length));
          v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
          v.focus();
        },
        focus: () => v.focus(),
      };
    }
    return () => {
      unregisterCopy();
      v.destroy();
      view.current = null;
      if (handleRef) handleRef.current = null;
    };
    // Created once; the effects below keep it in step with the props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A text set from outside (Format, Revert) replaces the document, undoable.
  useEffect(() => {
    const v = view.current;
    if (!v || docText.current === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: parts.current.language.reconfigure(language ?? (isJson ? json() : [])) });
  }, [isJson, language]);
  useEffect(() => {
    view.current?.dispatch({ effects: parts.current.theme.reconfigure(editorTheme(dark)) });
  }, [dark]);
  useEffect(() => {
    view.current?.dispatch({ effects: parts.current.original.reconfigure(originalText.of(original ?? NO_ORIGINAL)) });
  }, [original]);
  useEffect(() => {
    view.current?.dispatch({ effects: parts.current.editable.reconfigure(EditorView.editable.of(!disabled)) });
  }, [disabled]);

  const queryFrom = queryRange?.from;
  const queryTo = queryRange?.to;
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    // What the field would hold once told, and what it holds: typing moves the mark along already.
    const wanted = queryFrom !== undefined && queryTo !== undefined && queryFrom < queryTo && queryTo <= v.state.doc.length ? { from: queryFrom, to: queryTo } : null;
    const marked = v.state.field(queryHighlight).iter();
    if (wanted ? marked.value && marked.from === wanted.from && marked.to === wanted.to : !marked.value) return;
    v.dispatch({ effects: setQueryRange.of(wanted) });
  }, [queryFrom, queryTo, value]);

  // The JSON error, underlined where it is, with a dot in the margin. Without one, and none shown,
  // typing says nothing here; with one, it follows the text.
  const errorOffset = error?.offset;
  const errorMessage = error?.message;
  const followText = errorOffset === undefined ? null : value;
  const marking = useRef(false);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (errorOffset === undefined && !marking.current) return;
    marking.current = errorOffset !== undefined;
    const length = v.state.doc.length;
    const from = errorOffset !== undefined ? Math.min(errorOffset, length) : 0;
    const to = errorOffset !== undefined ? Math.min(from + 1, length) : 0;
    v.dispatch(setDiagnostics(v.state, errorOffset !== undefined ? [{ from, to: Math.max(to, from), severity: 'error', message: errorMessage ?? '' }] : []));
  }, [errorOffset, errorMessage, followText]);

  return <div ref={host} style={{ height: '100%', minHeight: 0 }} />;
}
