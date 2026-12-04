// IntelliSense for T-SQL and PostgreSQL (decision 13A), in Ridestack's CodeEditor (CodeMirror 6):
// the dialect, completion from the database's catalog (tables, columns through their aliases,
// routines with their parameters), the joins its foreign keys offer after JOIN, and a column's
// or a table's type on hover. Errors come from the server (sqlDescribe), shown by the console.
import { MSSQL, PostgreSQL, sql, type SQLNamespace } from '@codemirror/lang-sql';
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { hoverTooltip } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import type { SqlCatalog, SqlEngine } from '../../../shared/types';
import { aliasesOf, joinSuggestions } from '../../../shared/sqlClassify';

function namespaceOf(catalog: SqlCatalog): SQLNamespace {
  const ns: Record<string, Record<string, Completion[]>> = {};
  for (const o of catalog.objects) {
    (ns[o.schema] ??= {})[o.name] = o.columns.map((c) => ({ label: c.name, type: 'property', detail: `${c.type}${c.nullable ? '' : ' not null'}` }));
  }
  return ns;
}

type CatalogObject = SqlCatalog['objects'][number];

/** A catalog's objects by lower-case name, in the catalog's order: hover looks one up per word, in catalogs of thousands. */
const objectIndexes = new WeakMap<SqlCatalog, Map<string, CatalogObject[]>>();

function objectsNamed(catalog: SqlCatalog, lowerName: string): CatalogObject[] {
  let index = objectIndexes.get(catalog);
  if (!index) {
    index = new Map();
    for (const o of catalog.objects) {
      const key = o.name.toLowerCase();
      const same = index.get(key);
      if (same) same.push(o);
      else index.set(key, [o]);
    }
    objectIndexes.set(catalog, index);
  }
  return index.get(lowerName) ?? [];
}

function columnInfo(catalog: SqlCatalog, table: string, column: string): string | null {
  const parts = table.toLowerCase().split('.');
  const name = parts[parts.length - 1];
  const schema = parts.length > 1 ? parts[parts.length - 2] : undefined;
  const o = objectsNamed(catalog, name).find((x) => !schema || x.schema.toLowerCase() === schema);
  const c = o?.columns.find((x) => x.name.toLowerCase() === column.toLowerCase());
  return o && c ? `${o.schema}.${o.name}.${c.name} · ${c.type}${c.nullable ? ' · NULL' : ' · NOT NULL'}` : null;
}

const languages = new WeakMap<SqlCatalog, Map<SqlEngine, Extension>>();
const plainLanguages = new Map<SqlEngine, Extension>();

/**
 * The console's language: the dialect, the catalog's completion, joins, routines and hover. Made
 * once per engine and catalog: every panel on the same catalog shares it (its completion tree is
 * as big as the catalog), and editors share an extension without trouble.
 */
export function sqlLanguage(engine: SqlEngine, catalog: SqlCatalog | null): Extension {
  let byEngine = catalog ? languages.get(catalog) : plainLanguages;
  if (!byEngine && catalog) {
    byEngine = new Map();
    languages.set(catalog, byEngine);
  }
  const known = byEngine?.get(engine);
  if (known) return known;
  const made = makeLanguage(engine, catalog);
  byEngine?.set(engine, made);
  return made;
}

function makeLanguage(engine: SqlEngine, catalog: SqlCatalog | null): Extension {
  const defaultSchema = engine === 'sqlserver' ? 'dbo' : 'public';
  const language = sql({
    dialect: engine === 'sqlserver' ? MSSQL : PostgreSQL,
    upperCaseKeywords: true,
    ...(catalog ? { schema: namespaceOf(catalog), defaultSchema } : {}),
  });
  if (!catalog) return language;

  const joins = (ctx: CompletionContext): CompletionResult | null => {
    const before = ctx.state.sliceDoc(0, ctx.pos);
    const word = /[\w."[\]]*$/.exec(before);
    const suggestions = joinSuggestions(engine, catalog, before);
    if (suggestions.length === 0) return null;
    return {
      from: ctx.pos - (word?.[0].length ?? 0),
      options: suggestions.map((s, i) => ({ label: s.label, apply: s.apply, detail: s.detail, type: 'keyword', boost: 50 - i })),
      validFor: /^[\w."[\]]*$/,
    };
  };
  // The options are the catalog's: made on the first completion, not on every word typed.
  let routineOptions: Completion[] | null = null;
  const routines = (ctx: CompletionContext): CompletionResult | null => {
    const w = ctx.matchBefore(/[A-Za-z_][\w]*$/);
    if (!w || (w.from === w.to && !ctx.explicit)) return null;
    routineOptions ??= catalog.routines.map((r) => ({
      label: r.name,
      type: r.kind === 'procedure' ? 'method' : 'function',
      detail: `${r.schema} · (${r.params.map((p) => `${p.name} ${p.type}`.trim()).join(', ')})`,
    }));
    return { from: w.from, options: routineOptions, validFor: /^[\w]*$/ };
  };
  // The aliases of a document, read once per version of it: hovering several words of an unchanged text reads it once.
  const aliasesOfDoc = new WeakMap<object, Map<string, string>>();
  const hover = hoverTooltip((view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const text = line.text;
    let start = pos - line.from;
    let end = start;
    while (start > 0 && /[\w.]/.test(text[start - 1])) start--;
    while (end < text.length && /[\w]/.test(text[end])) end++;
    const word = text.slice(start, end);
    if (!word) return null;
    let aliases = aliasesOfDoc.get(view.state.doc);
    if (!aliases) {
      aliases = aliasesOf(engine, view.state.doc.toString());
      aliasesOfDoc.set(view.state.doc, aliases);
    }
    const parts = word.split('.');
    let info: string | null = null;
    if (parts.length >= 2) {
      const table = aliases.get(parts[parts.length - 2].toLowerCase()) ?? parts.slice(0, -1).join('.');
      info = columnInfo(catalog, table, parts[parts.length - 1]);
    } else {
      for (const table of aliases.values()) {
        info = columnInfo(catalog, table, word);
        if (info) break;
      }
      if (!info) {
        const o = objectsNamed(catalog, word.toLowerCase())[0];
        if (o) info = `${o.kind === 'view' ? 'View' : 'Table'} ${o.schema}.${o.name} · ${o.columns.length} columns`;
      }
    }
    if (!info) return null;
    return {
      pos: line.from + start,
      end: line.from + end,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.style.padding = '4px 8px';
        dom.style.fontSize = '12px';
        dom.textContent = info;
        return { dom };
      },
    };
  });
  return [language, language.language.data.of({ autocomplete: joins }), language.language.data.of({ autocomplete: routines }), autocompletion(), hover];
}
