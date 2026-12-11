// The SQL editor reads value mappings (10A): after `status =`, `status IN (` or `status <>`, the completion lists
// the mapped values with their labels (inserted as `3 /* Shipped */`), and hovering a number compared to a
// mapped column says its label. The column is found through the query's FROM and aliases (shared/sqlValueMap.ts);
// joins' labels live in another table and aren't listed here. The query is the user's: nothing is rewritten.
import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { hoverTooltip } from '@codemirror/view';
import { EditorState, type Extension } from '@codemirror/state';
import { flagsLabel, mapForReference, type SqlValueMapEntry } from '../../../shared/sqlValueMap';

const IDENT = String.raw`(?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][\w$]*)`;
const unquote = (s: string): string => s.replace(/^\[(.*)\]$/, '$1').replace(/^"(.*)"$/, '$1');
/** `t.status = 3`, `status IN (1, 2, `, `status <> ` before the caret: the column and what's typed of a number. */
const BEFORE = new RegExp(String.raw`(?:(${IDENT})\s*\.\s*)?(${IDENT})\s*(?:=|<>|!=|\bin\s*\((?:[^()]*,)?)\s*(-?\d*)$`, 'i');
/** A number compared to a column, around the hovered position. */
const AROUND = new RegExp(String.raw`(?:(${IDENT})\s*\.\s*)?(${IDENT})\s*(?:=|<>|!=|\bin\s*\((?:[^()]*,)?)\s*(-?\d+)$`, 'i');

function entryFor(doc: string, qualifier: string | undefined, column: string, maps: readonly SqlValueMapEntry[], database: string): SqlValueMapEntry | null {
  const e = mapForReference(doc, qualifier ? unquote(qualifier) : undefined, unquote(column), maps, database);
  return e && e.map.kind !== 'join' ? e : null;
}

/** The editor's extension for a database's mappings (none: nothing). */
export function valueMapEditor(maps: readonly SqlValueMapEntry[], database: string): Extension {
  if (!maps.some((m) => m.target.database === database && m.map.kind !== 'join')) return [];
  const complete = (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const m = BEFORE.exec(before);
    if (!m) return null;
    const e = entryFor(ctx.state.doc.toString(), m[1], m[2], maps, database);
    if (!e) return null;
    const typed = m[3] ?? '';
    const values = Object.entries(e.map.values ?? {});
    return {
      from: ctx.pos - typed.length,
      options: values.map(([v, l], i) => ({ label: v, detail: l, apply: `${v} /* ${l.replace(/\*\//g, '* /')} */`, type: 'enum', boost: 99 - Math.min(i, 98) })),
      validFor: /^-?\d*$/,
    };
  };
  const hover = hoverTooltip((view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const text = line.text;
    let start = pos - line.from;
    let end = start;
    while (start > 0 && /[\d-]/.test(text[start - 1])) start--;
    while (end < text.length && /\d/.test(text[end])) end++;
    if (start === end || !/\d/.test(text.slice(start, end))) return null;
    const m = AROUND.exec(text.slice(0, end));
    if (!m) return null;
    const e = entryFor(view.state.doc.toString(), m[1], m[2], maps, database);
    if (!e) return null;
    const v = m[3];
    const values = e.map.values ?? {};
    const l = e.map.flags ? flagsLabel(values, v) : values[v] !== undefined ? { text: values[v], unknown: false } : { text: 'no label', unknown: true };
    const where = `${e.target.schema}.${e.target.table}.${e.target.column}${e.map.name ? ` · ${e.map.name}` : ''}${e.map.source ? ` (${e.map.source})` : ''}`;
    return {
      pos: line.from + start,
      end: line.from + end,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.style.padding = '4px 8px';
        dom.style.fontSize = '12px';
        const b = document.createElement('b');
        b.textContent = l.text;
        dom.append(`${unquote(m[2])} = ${v} → `, b, ` · ${where}`);
        return { dom };
      },
    };
  });
  return [hover, valueCompletion(complete)];
}

/** The completion source added to whatever language the editor has. */
function valueCompletion(source: (ctx: CompletionContext) => CompletionResult | null): Extension {
  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}
