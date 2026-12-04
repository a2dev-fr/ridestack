// A CodeMirror editor for the right-click menu (components/copy/CopyMenu.tsx): its selection,
// Cut, Paste, Select all and Change case ›, each selected range changed in place (decision 8A).
// Kept apart from copy/copyTargets.ts so the window's own chunk holds no CodeMirror.

import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { registerEditor } from '../copy/copyTargets';

export function registerEditorCopy(view: EditorView): () => void {
  const selected = (): string =>
    view.state.selection.ranges
      .filter((r) => !r.empty)
      .map((r) => view.state.sliceDoc(r.from, r.to))
      .join(view.state.lineBreak);
  return registerEditor(view.dom, {
    get readOnly() {
      return view.state.readOnly;
    },
    secret: false,
    selection: selected,
    text: () => view.state.doc.toString(),
    replaceSelection: (text) => {
      view.focus();
      view.dispatch(view.state.replaceSelection(text), { userEvent: text ? 'input.paste' : 'delete.cut', scrollIntoView: true });
    },
    selectAll: () => {
      view.focus();
      view.dispatch({ selection: EditorSelection.single(0, view.state.doc.length) });
    },
    changeCase: (convert) => {
      const { state } = view;
      view.focus();
      view.dispatch(
        state.changeByRange((range) => {
          if (range.empty) return { range };
          const next = convert(state.sliceDoc(range.from, range.to));
          const forward = range.anchor <= range.head;
          return {
            changes: { from: range.from, to: range.to, insert: next },
            range: forward ? EditorSelection.range(range.from, range.from + next.length) : EditorSelection.range(range.from + next.length, range.from),
          };
        }),
        { userEvent: 'input', scrollIntoView: true },
      );
    },
  });
}
