// What a right-click copies (design canvas « Ridestack — Copier avec la casse », decision 2A):
// the selection when the click falls in it, else the value the element under the pointer
// declares, else the text of the field. An element declares its value with attributes:
//
//   data-copy-value="…"  data-copy-what="Property · tenantId"   a value as it is
//   data-copy-text=""                                             the element's own text
//   data-copy-hidden=""  data-copy-what="Property · ApiKey"      a masked value: never copied (10A)
//   data-copy-source={id} data-copy-at="…"                       a list resolves it (useCopySource):
//                                                                 a cell, the checked rows' cells (7A)
//
// CodeMirror editors register themselves (editorCopy.ts), so this module holds no CodeMirror.

import { useEffect, useId, useRef } from 'react';
import type { SqlDialect } from '../../shared/textCase';

export interface CopyTarget {
  /** What the menu's header says: "Cell · CompanyName", "Selection · 18 characters". */
  what: string;
  /** One value, or the checked rows' cells (one per line when copied). */
  values: string[];
  /** Masked (a password, a key): never copied, the menu says "Hidden value". */
  hidden?: boolean;
  /** A cell of a grid: the menu adds Copy the column name. */
  column?: string;
  /** How Copy as › As a SQL literal writes it. */
  dialect?: SqlDialect;
}

/** A field or an editor under the pointer: the menu adds Cut, Paste and Select all. */
export interface EditTarget {
  readOnly: boolean;
  /** A password field: Paste only. */
  secret: boolean;
  /** The selection's text, '' when nothing is selected. */
  selection(): string;
  /** The whole text. */
  text(): string;
  /** Puts text in place of the selection (Paste, Cut with ''). */
  replaceSelection(text: string): void;
  selectAll(): void;
  /** An editor (CodeMirror): Change case › changes each selected range in place (8A). */
  changeCase?: (convert: (text: string) => string) => void;
}

export interface ResolvedTarget extends CopyTarget {
  edit?: EditTarget;
}

type Resolver = (at: string) => CopyTarget | null;

const sources = new Map<string, Resolver>();

/** A list (a grid, the message list) resolves its own cells: the id goes on them as data-copy-source. */
export function useCopySource(resolve: Resolver): string {
  const id = `copy${useId()}`;
  const latest = useRef(resolve);
  useEffect(() => {
    latest.current = resolve;
  });
  useEffect(() => {
    sources.set(id, (at) => latest.current(at));
    return () => {
      sources.delete(id);
    };
  }, [id]);
  return id;
}

const editors = new WeakMap<Element, EditTarget>();

/** A CodeMirror editor's root (view.dom) and what the menu may do in it. */
export function registerEditor(dom: Element, target: EditTarget): () => void {
  editors.set(dom, target);
  return () => {
    editors.delete(dom);
  };
}

function fieldTarget(el: HTMLInputElement | HTMLTextAreaElement): EditTarget {
  const secret = el instanceof HTMLInputElement && el.type === 'password';
  return {
    readOnly: el.readOnly || el.disabled,
    secret,
    selection: () => (secret ? '' : el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)),
    text: () => (secret ? '' : el.value),
    replaceSelection: (text) => {
      el.focus();
      // insertText keeps the field's undo and React's onChange.
      if (!document.execCommand('insertText', false, text)) el.setRangeText(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, 'end');
    },
    selectAll: () => {
      el.focus();
      el.select();
    },
  };
}

const TEXT_INPUT = /^(text|search|url|email|tel|password|number)$/;

function closestField(el: Element): HTMLInputElement | HTMLTextAreaElement | null {
  const f = el.closest('input, textarea');
  if (f instanceof HTMLTextAreaElement) return f;
  if (f instanceof HTMLInputElement && TEXT_INPUT.test(f.type)) return f;
  return null;
}

const plural = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** The selection of the page, when the click fell inside it. */
function selectionAt(el: Element): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return '';
  const text = sel.toString();
  if (!text) return '';
  for (let i = 0; i < sel.rangeCount; i++) {
    if (sel.getRangeAt(i).intersectsNode(el)) return text;
  }
  return '';
}

const DIALECTS: readonly string[] = ['sqlserver', 'postgres'];

/**
 * What a right-click on this element copies; null: nothing there (no menu). Inside an element
 * carrying data-copy-dialect (a SQL tab), As a SQL literal is written for its engine.
 */
export function resolveCopyTarget(start: Element): ResolvedTarget | null {
  const target = resolveRaw(start);
  if (!target || target.dialect) return target;
  const dialect = start.closest<HTMLElement>('[data-copy-dialect]')?.dataset.copyDialect;
  return dialect && DIALECTS.includes(dialect) ? { ...target, dialect: dialect as SqlDialect } : target;
}

function resolveRaw(start: Element): ResolvedTarget | null {
  // An editor: its selection, else the whole text.
  for (let el: Element | null = start; el; el = el.parentElement) {
    const editor = editors.get(el);
    if (editor) {
      const selected = editor.selection();
      return {
        what: selected ? `Selection · ${plural(selected.length, 'character')}` : 'Editor',
        values: [selected || editor.text()],
        edit: editor,
      };
    }
  }
  const field = closestField(start);
  if (field) {
    const edit = fieldTarget(field);
    const selected = edit.selection();
    const name = field.getAttribute('aria-label') || field.placeholder || 'Field';
    return {
      what: edit.secret ? `Password · ${name}` : selected ? `Selection · ${plural(selected.length, 'character')}` : `Field · ${name}`,
      values: [selected || edit.text()],
      hidden: edit.secret,
      edit,
    };
  }
  const selected = selectionAt(start);
  if (selected) return { what: `Selection · ${plural(selected.length, 'character')}`, values: [selected] };

  const declared = start.closest<HTMLElement>('[data-copy-value], [data-copy-text], [data-copy-hidden], [data-copy-source]');
  if (!declared) return null;
  const what = declared.dataset.copyWhat || 'Value';
  if (declared.dataset.copyHidden !== undefined) return { what, values: [], hidden: true };
  if (declared.dataset.copySource !== undefined) {
    const resolve = sources.get(declared.dataset.copySource);
    return resolve ? resolve(declared.dataset.copyAt ?? '') : null;
  }
  if (declared.dataset.copyValue === undefined) return { what, values: [(declared.textContent ?? '').trim()] };
  return { what, values: [declared.dataset.copyValue] };
}

/** "3 cells · Country" or "Cell · Country". */
export function cellsWhat(count: number, column: string): string {
  return count > 1 ? `${count.toLocaleString('en-US')} cells · ${column}` : `Cell · ${column}`;
}
