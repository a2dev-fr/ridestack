// SSMS's editing keys in the SQL console's editor (the console's own keys, F5, Ctrl L, Ctrl R…,
// are SqlConsole's). Above CodeMirror's defaults, which they replace where SSMS differs: Ctrl G goes
// to a line (not the next match: F3 still is), Ctrl ] to the matching bracket (Tab indents), Ctrl
// Shift L makes the selection lower case (not every match selected).
import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { cursorMatchingBracket } from '@codemirror/commands';
import { gotoLine } from '@codemirror/search';
import { startCompletion } from '@codemirror/autocomplete';

/** The selections' text in upper or lower case; a cursor alone changes nothing (as SSMS). */
function changeCase(upper: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    if (state.readOnly || state.selection.ranges.every((r) => r.empty)) return false;
    view.dispatch(
      state.changeByRange((range) => {
        if (range.empty) return { range };
        const text = state.sliceDoc(range.from, range.to);
        const next = upper ? text.toUpperCase() : text.toLowerCase();
        // A letter whose case is longer (ß → SS) moves the end with it.
        return { changes: { from: range.from, to: range.to, insert: next }, range: EditorSelection.range(range.anchor < range.head ? range.from : range.from + next.length, range.anchor < range.head ? range.from + next.length : range.from) };
      }),
      { userEvent: 'input', scrollIntoView: true },
    );
    return true;
  };
}

export const ssmsEditorKeys: Extension = Prec.highest(
  keymap.of([
    { key: 'Mod-Shift-u', run: changeCase(true) },
    { key: 'Mod-Shift-l', run: changeCase(false) },
    { key: 'Mod-g', run: gotoLine },
    { key: 'Mod-]', run: cursorMatchingBracket },
    { key: 'Mod-j', run: startCompletion },
  ]),
);
