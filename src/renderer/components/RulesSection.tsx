import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Radio,
  RadioGroup,
  Spinner,
  Textarea,
  Tooltip,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Add16Regular, Delete16Regular, Edit16Regular } from '@fluentui/react-icons';
import { ConfirmDialog } from './ConfirmDialog';
import { LoadError } from './LoadError';
import { useLoad } from '../hooks/useLoad';
import { entityLabel, type BrokerState } from '../hooks/useBroker';
import { appTokens } from '../theme/appTokens';
import { useAllowed } from '../hooks/useTabEnvironment';
import { LockedButton } from './Locked';
import type { EntityRef, RuleFilter, RuleInfo } from '../../shared/types';
import {
  CORRELATION_FIELDS,
  parametersToText,
  parseParameters,
  parseProps,
  propsToText,
  usedParameters,
  type CorrelationKey,
} from '../../shared/ruleFilters';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px' },
  page: { maxWidth: '760px', display: 'flex', flexDirection: 'column', gap: '12px' },
  intro: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  introText: { flex: '1 1 260px', margin: 0, color: tokens.colorNeutralForeground3 },
  card: {
    padding: '14px 16px',
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: tokens.shadow4,
  },
  cardHead: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  name: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  spacer: { flex: '1 1 0' },
  badge: {
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    border: '1px solid transparent',
  },
  danger: {
    color: tokens.colorPaletteRedForeground1,
    ':hover': { color: tokens.colorPaletteRedForeground1 },
    ':hover .fui-Button__icon': { color: tokens.colorPaletteRedForeground1 },
  },
  code: {
    marginTop: '8px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    color: tokens.colorNeutralForeground1,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  codeLabel: { marginTop: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  tKey: { color: appTokens.jsonKey },
  tStr: { color: appTokens.jsonString },
  tNum: { color: appTokens.jsonNumber },
  tBool: { color: appTokens.jsonBool },
  tP: { color: tokens.colorNeutralForeground3 },
  empty: { margin: 0, color: tokens.colorNeutralForeground3 },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  form: { display: 'flex', flexDirection: 'column', gap: '12px' },
  grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '12px', rowGap: '8px' },
  monoInput: { fontFamily: 'Consolas, "Cascadia Code", monospace', fontSize: '12px' },
});

/** One-line description of a filter, in the SQL filter syntax. */
function describeFilter(f: RuleFilter): string {
  if (f.type === 'sql') return f.sqlExpression;
  const parts = Object.entries(f)
    .filter(([k, v]) => k !== 'type' && k !== 'applicationProperties' && v)
    .map(([k, v]) => `${k} = '${String(v)}'`);
  for (const [k, v] of Object.entries(f.applicationProperties ?? {})) {
    parts.push(`${k} = ${typeof v === 'string' ? `'${v}'` : String(v)}`);
  }
  return parts.join(' AND ') || '(matches nothing)';
}

const SQL_WORDS = new Set([
  'AND', 'OR', 'NOT', 'LIKE', 'IN', 'IS', 'NULL', 'EXISTS', 'ESCAPE', 'BETWEEN', 'SET', 'REMOVE',
]);

type TokenKind = 'key' | 'str' | 'num' | 'bool' | 'p' | 'text';

/** Splits a SQL filter or action into coloured pieces (names, strings, numbers, keywords). */
function sqlTokens(source: string): { kind: TokenKind; text: string }[] {
  const out: { kind: TokenKind; text: string }[] = [];
  const re = /('(?:[^']|'')*'?)|(\d+(?:\.\d+)?)|(\[[^\]]*\]?|[A-Za-z_$@][\w.$]*)|(\s+)|([\s\S])/g;
  for (const m of source.matchAll(re)) {
    const [text, str, num, word, space] = m;
    if (str) out.push({ kind: 'str', text });
    else if (num) out.push({ kind: 'num', text });
    else if (word) {
      const upper = word.toUpperCase();
      out.push({ kind: upper === 'TRUE' || upper === 'FALSE' ? 'bool' : SQL_WORDS.has(upper) ? 'p' : 'key', text });
    } else if (space) out.push({ kind: 'text', text });
    else out.push({ kind: 'p', text });
  }
  return out;
}

function SqlCode({ source }: { source: string }) {
  const styles = useStyles();
  const cls: Record<TokenKind, string | undefined> = {
    key: styles.tKey,
    str: styles.tStr,
    num: styles.tNum,
    bool: styles.tBool,
    p: styles.tP,
    text: undefined,
  };
  return (
    <div className={styles.code}>
      {sqlTokens(source).map((t, i) => (
        <span key={i} className={cls[t.kind]}>
          {t.text}
        </span>
      ))}
    </div>
  );
}

interface Props {
  subscription: EntityRef;
  brokerRef: React.MutableRefObject<BrokerState>;
  /** How many rules the subscription has, after each load (for the tab's count). */
  onCount?: (count: number) => void;
}

export function RulesSection({ subscription, brokerRef, onCount }: Props) {
  const styles = useStyles();
  // Locked by the tab's environment: Add rule stays, greyed with the reason; the rows lose their buttons.
  const editLock = useAllowed().locked('manage');
  const canEdit = !editLock;
  // The rule stays set while the dialog closes, so it doesn't flip to "Add rule" as it fades.
  const [editor, setEditor] = useState<{ open: boolean; rule: RuleInfo | null }>({ open: false, rule: null });
  const closeEditor = (): void => setEditor((e) => ({ ...e, open: false }));
  const [deleting, setDeleting] = useState<string | null>(null);

  const read = useCallback(() => brokerRef.current.listRules(subscription.id), [brokerRef, subscription.id]);
  const {
    data: rules,
    error,
    retrying,
    failures,
    reload,
  } = useLoad<RuleInfo[]>(read, { message: `Couldn’t read the rules of "${entityLabel(subscription)}"` });

  useEffect(() => {
    if (rules) onCount?.(rules.length);
  }, [rules, onCount]);

  return (
    <div className={styles.root}>
      <div className={styles.page}>
        <div className={styles.intro}>
          <p className={styles.introText}>A message reaches this subscription when one of its rules matches.</p>
          {editLock ? (
            <LockedButton icon={<Add16Regular />} reason={editLock}>
              Add rule
            </LockedButton>
          ) : (
            <Button icon={<Add16Regular />} onClick={() => setEditor({ open: true, rule: null })}>
              Add rule
            </Button>
          )}
        </div>
        {error && (
          <LoadError error={error} title="Couldn’t read the rules" onRetry={reload} retrying={retrying} failures={failures} />
        )}
        {rules === null ? (
          !error && <Spinner size="tiny" label="Loading rules…" labelPosition="after" style={{ justifyContent: 'flex-start' }} />
        ) : rules.length === 0 ? (
          !error && <p className={styles.empty}>No rules: this subscription receives no messages.</p>
        ) : (
          rules.map((r) => (
            <div key={r.name} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.name} title={r.name}>
                  {r.name}
                </span>
                <Badge appearance="filled" shape="rounded" className={styles.badge}>
                  {r.filter.type === 'sql' ? 'SQL filter' : 'Correlation filter'}
                </Badge>
                <div className={styles.spacer} />
                {canEdit && (
                  <>
                    <Tooltip content={`Edit rule ${r.name}`} relationship="label">
                      <Button appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditor({ open: true, rule: r })} />
                    </Tooltip>
                    <Tooltip content={`Delete rule ${r.name}`} relationship="label">
                      <Button
                        appearance="subtle"
                        className={styles.danger}
                        icon={<Delete16Regular />}
                        onClick={() => setDeleting(r.name)}
                      />
                    </Tooltip>
                  </>
                )}
              </div>
              <SqlCode source={describeFilter(r.filter)} />
              {r.action && (
                <>
                  <div className={styles.codeLabel}>Action</div>
                  <SqlCode source={r.action} />
                </>
              )}
            </div>
          ))
        )}
      </div>

      <RuleEditorDialog
        open={editor.open}
        rule={editor.rule}
        existing={rules?.map((r) => r.name) ?? []}
        onCancel={closeEditor}
        onSave={async (rule) => {
          if (editor.rule) await brokerRef.current.updateRule(subscription.id, rule);
          else await brokerRef.current.createRule(subscription.id, rule);
          closeEditor();
          reload();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete rule ${deleting ?? ''}?`}
        confirmLabel="Delete"
        confirmIcon={<Delete16Regular />}
        onCancel={() => setDeleting(null)}
        confirmName={deleting ?? undefined}
        onConfirm={async () => {
          if (!deleting) return;
          await brokerRef.current.deleteRule(subscription.id, deleting);
          setDeleting(null);
          reload();
        }}
      >
        Messages matching only this rule will stop reaching <strong>{entityLabel(subscription)}</strong>.
        {rules?.length === 1 && ' It is the last rule: the subscription will receive nothing.'}
      </ConfirmDialog>
    </div>
  );
}

interface RuleEditorProps {
  open: boolean;
  /** The rule being edited (its name can't change), or null to add one. */
  rule: RuleInfo | null;
  existing: string[];
  onCancel: () => void;
  /** Rejecting keeps the dialog open with the error. */
  onSave: (rule: RuleInfo) => Promise<void>;
}

function RuleEditorDialog({ open, rule, existing, onCancel, onSave }: RuleEditorProps) {
  const styles = useStyles();
  const [name, setName] = useState('');
  const [type, setType] = useState<'sql' | 'correlation'>('sql');
  const [sql, setSql] = useState('');
  const [corr, setCorr] = useState<Partial<Record<CorrelationKey, string>>>({});
  const [propsText, setPropsText] = useState('');
  const [action, setAction] = useState('');
  const [paramsText, setParamsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const f = rule?.filter;
    setName(rule?.name ?? '');
    setType(f?.type ?? 'sql');
    setSql(f?.type === 'sql' ? f.sqlExpression : '');
    setCorr(
      f?.type === 'correlation'
        ? Object.fromEntries(CORRELATION_FIELDS.map(([k]) => [k, f[k] ?? '']))
        : {},
    );
    setPropsText(f?.type === 'correlation' ? propsToText(f.applicationProperties) : '');
    setAction(rule?.action ?? '');
    setParamsText(parametersToText({ ...(f?.type === 'sql' ? f.sqlParameters : undefined), ...rule?.actionParameters }));
    setError(null);
  }, [open, rule]);

  const nameTaken = !rule && existing.includes(name.trim());
  const props = parseProps(propsText);
  const propsError = typeof props === 'string' ? props : null;
  const params = parseParameters(paramsText);
  const paramsError = typeof params === 'string' ? params : null;
  const correlationEmpty =
    type === 'correlation' &&
    !Object.values(corr).some((v) => v?.trim()) &&
    (typeof props === 'string' || Object.keys(props).length === 0);
  const invalid =
    !name.trim() || nameTaken || (type === 'sql' && !sql.trim()) || !!propsError || correlationEmpty || !!paramsError;

  const save = async (): Promise<void> => {
    if (invalid || typeof props === 'string' || typeof params === 'string') return;
    const filterParams = type === 'sql' ? usedParameters(sql, params) : undefined;
    const filter: RuleFilter =
      type === 'sql'
        ? { type: 'sql', sqlExpression: sql.trim(), ...(filterParams ? { sqlParameters: filterParams } : {}) }
        : {
            type: 'correlation',
            ...Object.fromEntries(
              Object.entries(corr)
                .map(([k, v]) => [k, v?.trim()])
                .filter(([, v]) => v),
            ),
            ...(Object.keys(props).length > 0 ? { applicationProperties: props } : {}),
          };
    setSaving(true);
    setError(null);
    try {
      const actionParams = action.trim() ? usedParameters(action, params) : undefined;
      await onSave({
        name: name.trim(),
        filter,
        action: action.trim() || undefined,
        ...(actionParams ? { actionParameters: actionParams } : {}),
      });
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !saving && onCancel()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{rule ? `Edit rule ${rule.name}` : 'Add rule'}</DialogTitle>
          <DialogContent className={styles.form}>
            <Field
              label="Name"
              required
              validationState={nameTaken ? 'error' : 'none'}
              validationMessage={nameTaken ? 'A rule with this name exists' : undefined}
            >
              <Input autoFocus={!rule} readOnly={!!rule} value={name} onChange={(_, d) => setName(d.value)} />
            </Field>
            <Field label="Filter type">
              <RadioGroup layout="horizontal" value={type} onChange={(_, d) => setType(d.value as 'sql' | 'correlation')}>
                <Radio value="sql" label="SQL" />
                <Radio value="correlation" label="Correlation" />
              </RadioGroup>
            </Field>
            {type === 'sql' ? (
              <Field label="SQL filter" hint="e.g. sys.Label = 'Order' AND priority > 3 — use 1=1 to match everything">
                <Textarea
                  rows={3}
                  value={sql}
                  textarea={{ className: styles.monoInput }}
                  onChange={(_, d) => setSql(d.value)}
                />
              </Field>
            ) : (
              <>
                <div className={styles.grid}>
                  {CORRELATION_FIELDS.map(([key, label]) => (
                    <Field key={key} label={label}>
                      <Input
                        size="small"
                        value={corr[key] ?? ''}
                        onChange={(_, d) => setCorr((c) => ({ ...c, [key]: d.value }))}
                      />
                    </Field>
                  ))}
                </div>
                <Field
                  label="Application properties"
                  hint="One key=value per line (numbers and true/false keep their type)"
                  validationState={propsError || correlationEmpty ? 'error' : 'none'}
                  validationMessage={propsError ?? (correlationEmpty ? 'Set at least one field or property' : undefined)}
                >
                  <Textarea
                    rows={3}
                    value={propsText}
                    textarea={{ className: styles.monoInput }}
                    onChange={(_, d) => setPropsText(d.value)}
                  />
                </Field>
              </>
            )}
            <Field label="SQL action (optional)" hint="e.g. SET priority = 'high'">
              <Input value={action} className={styles.monoInput} onChange={(_, d) => setAction(d.value)} />
            </Field>
            <Field
              label="Parameters (optional)"
              hint="One @name = value per line, for the @name the SQL filter or action uses"
              validationState={paramsError ? 'error' : 'none'}
              validationMessage={paramsError ?? undefined}
            >
              <Textarea
                rows={2}
                value={paramsText}
                textarea={{ className: styles.monoInput }}
                onChange={(_, d) => setParamsText(d.value)}
              />
            </Field>
            {error && <div className={styles.error}>{error}</div>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={saving} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              disabled={saving || invalid}
              icon={saving ? <Spinner size="tiny" /> : undefined}
              onClick={() => void save()}
            >
              {rule ? 'Save' : 'Add'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
