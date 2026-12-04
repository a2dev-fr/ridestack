// The rule a new subscription starts with, as the create dialog edits it:
// every message (the service's catch-all $Default), matching properties (a
// correlation filter) or a SQL filter with its parameters and action.
import type { RuleFilter, RuleInfo } from '../../../shared/types';
import {
  CORRELATION_FIELDS,
  parametersToText,
  parseParameters,
  parseProps,
  usedParameters,
  type CorrelationKey,
} from '../../../shared/ruleFilters';

export type FilterKind = 'all' | 'correlation' | 'sql';

/** One line of a correlation filter: a system field, or an application property (its name typed). */
export interface CorrelationLine {
  id: number;
  field: CorrelationKey | 'property';
  property: string;
  value: string;
}

export interface FilterDraft {
  kind: FilterKind;
  lines: CorrelationLine[];
  sql: string;
  /** "@name = value" lines, for the filter and the action. */
  params: string;
  action: string;
  ruleName: string;
}

let nextLine = 1;

export function correlationLine(field: CorrelationLine['field']): CorrelationLine {
  return { id: nextLine++, field, property: '', value: '' };
}

export function emptyFilter(): FilterDraft {
  return { kind: 'all', lines: [correlationLine('subject')], sql: '', params: '', action: '', ruleName: '$Default' };
}

export function fieldLabel(field: CorrelationLine['field']): string {
  return field === 'property' ? 'Application property' : (CORRELATION_FIELDS.find(([k]) => k === field)?.[1] ?? field);
}

const RULE_NAME = /^[A-Za-z0-9$][A-Za-z0-9._-]*$/;

/** Why the draft can't be sent, or null. */
export function filterProblem(draft: FilterDraft): string | null {
  if (draft.kind === 'all') return null;
  const name = draft.ruleName.trim();
  if (!name) return 'Name the rule ($Default is the usual name).';
  if (name.length > 50 || !RULE_NAME.test(name)) return 'A rule name has up to 50 letters, digits and . - _ ($ may start it).';
  if (draft.kind === 'correlation') {
    const set = draft.lines.filter((l) => l.value.trim());
    if (set.length === 0) return 'Give at least one value to match.';
    if (draft.lines.some((l) => l.field === 'property' && l.value.trim() && !l.property.trim())) {
      return 'Name each application property.';
    }
    return null;
  }
  if (!draft.sql.trim()) return 'Write the condition, e.g. amount > 1000.';
  const params = parseParameters(draft.params);
  return typeof params === 'string' ? params : null;
}

/** The rule to create with the subscription; none for every message ($Default stays). */
export function toRule(draft: FilterDraft): RuleInfo | undefined {
  if (draft.kind === 'all' || filterProblem(draft)) return undefined;
  const name = draft.ruleName.trim();
  if (draft.kind === 'correlation') {
    const filter: Extract<RuleFilter, { type: 'correlation' }> = { type: 'correlation' };
    const propsText = draft.lines
      .filter((l) => l.field === 'property' && l.value.trim())
      .map((l) => `${l.property.trim()}=${l.value.trim()}`)
      .join('\n');
    for (const l of draft.lines) if (l.field !== 'property' && l.value.trim()) filter[l.field] = l.value.trim();
    const props = parseProps(propsText);
    if (typeof props !== 'string' && Object.keys(props).length > 0) filter.applicationProperties = props;
    return { name, filter, ...actionOf(draft) };
  }
  const params = parseParameters(draft.params);
  const all = typeof params === 'string' ? {} : params;
  const sqlParameters = usedParameters(draft.sql, all);
  return {
    name,
    filter: { type: 'sql', sqlExpression: draft.sql.trim(), ...(sqlParameters ? { sqlParameters } : {}) },
    ...actionOf(draft),
  };
}

function actionOf(draft: FilterDraft): Pick<RuleInfo, 'action' | 'actionParameters'> {
  const action = draft.action.trim();
  if (!action) return {};
  const params = parseParameters(draft.params);
  const actionParameters = typeof params === 'string' ? undefined : usedParameters(action, params);
  return { action, ...(actionParameters ? { actionParameters } : {}) };
}

/** The filter in a few words, for a chip and the diagram: "All messages", "Subject = invoice", "SQL · amount > @min". */
export function filterSummary(draft: FilterDraft): string {
  if (draft.kind === 'all') return 'All messages';
  if (draft.kind === 'sql') {
    const sql = draft.sql.trim().replace(/\s+/g, ' ');
    return sql ? `SQL · ${sql.length > 40 ? `${sql.slice(0, 39)}…` : sql}` : 'SQL filter';
  }
  const set = draft.lines.filter((l) => l.value.trim());
  if (set.length === 0) return 'Matching properties';
  const first = set[0];
  const label = first.field === 'property' ? first.property.trim() || 'property' : fieldLabel(first.field).replace(/ \(.*\)$/, '');
  return `${label} = ${first.value.trim()}${set.length > 1 ? ` +${set.length - 1}` : ''}`;
}

/** An existing rule as a draft (Duplicate…): its catch-all reads as "all messages". */
export function ruleToDraft(rule: RuleInfo | undefined): FilterDraft {
  const draft = emptyFilter();
  if (!rule) return draft;
  const f = rule.filter;
  const params = parametersToText({ ...(f.type === 'sql' ? f.sqlParameters : undefined), ...rule.actionParameters });
  if (f.type === 'sql') {
    if (f.sqlExpression.replace(/\s+/g, '') === '1=1' && !rule.action) return draft;
    return { ...draft, kind: 'sql', sql: f.sqlExpression, params, action: rule.action ?? '', ruleName: rule.name };
  }
  const lines: CorrelationLine[] = [];
  for (const [key] of CORRELATION_FIELDS) {
    const value = f[key];
    if (value) lines.push({ ...correlationLine(key), value });
  }
  for (const [property, value] of Object.entries(f.applicationProperties ?? {})) {
    lines.push({ ...correlationLine('property'), property, value: String(value) });
  }
  return {
    ...draft,
    kind: 'correlation',
    lines: lines.length > 0 ? lines : draft.lines,
    params,
    action: rule.action ?? '',
    ruleName: rule.name,
  };
}
