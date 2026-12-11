// Settings › Environments › an environment › GraphQL changes (design canvas « Ridestack — Module
// GraphQL », decisions 10A and 11A, lot ②): rules by the root field's name (delete* Never, cancel*
// Asks…), each with what it needs (a reason, a rehearsal on DEV), the rule of the other mutations,
// the cost ceiling (objects at worst, refused or asked), exceptions per connection (a query that
// writes, a mutation that reads), and Try a field, which says what the rules would answer. PROD's
// are on by default, the others off. Saved in main (ConnectionsStore.saveGqlRules).
import { useEffect, useMemo, useState } from 'react';
import { Button, Dropdown, Input, Option, Switch, ToggleButton, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, Delete16Regular } from '@fluentui/react-icons';
import type { GqlAllow, GqlNeed, GqlRules } from '../../../shared/types';
import { assessGql, MAX_NODES_STEPS } from '../../../shared/gqlRules';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px 0', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  title: { fontWeight: tokens.fontWeightSemibold },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  grid: { display: 'grid', gridTemplateColumns: 'minmax(150px, 1fr) auto minmax(200px, 1.6fr) auto', gap: '6px 10px', alignItems: 'center', fontSize: tokens.fontSizeBase200 },
  gridHead: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100, textTransform: 'uppercase', letterSpacing: '0.04em' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold },
  seg: { display: 'inline-flex', gap: '2px' },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: tokens.fontSizeBase200 },
  section: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300, marginTop: '6px' },
  lamp: { width: '9px', height: '9px', borderRadius: '50%', flexShrink: 0, marginTop: '4px' },
  go: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  wait: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  stop: { backgroundColor: tokens.colorPaletteRedForeground1 },
  info: { backgroundColor: tokens.colorPaletteBlueForeground2 },
  check: { display: 'flex', gap: '8px', fontSize: tokens.fontSizeBase200 },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  small: { width: '160px', minWidth: 0 },
});

const ALLOW_WORDS: Record<GqlAllow, string> = { never: 'Never', asks: 'Asks', yes: 'Yes' };
const NEED_WORDS: Record<GqlNeed, [string, string]> = {
  reason: ['Reason', 'A reason, kept in the journal'],
  rehearse: ['Rehearse on DEV', 'The same operation on the DEV twin first'],
};

function Allow({ value, onChange, label }: { value: GqlAllow; onChange: (a: GqlAllow) => void; label: string }) {
  const styles = useStyles();
  return (
    <span className={styles.seg} role="group" aria-label={label}>
      {(['never', 'asks', 'yes'] as const).map((a) => (
        <ToggleButton key={a} size="small" checked={value === a} appearance={value === a ? 'primary' : 'secondary'} onClick={() => onChange(a)}>
          {ALLOW_WORDS[a]}
        </ToggleButton>
      ))}
    </span>
  );
}

function Needs({ value, onChange }: { value: GqlNeed[]; onChange: (n: GqlNeed[]) => void }) {
  return (
    <span style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
      {(['reason', 'rehearse'] as const).map((n) => (
        <ToggleButton key={n} size="small" checked={value.includes(n)} title={NEED_WORDS[n][1]} onClick={() => onChange(value.includes(n) ? value.filter((x) => x !== n) : [...value, n])}>
          {NEED_WORDS[n][0]}
        </ToggleButton>
      ))}
    </span>
  );
}

export function GqlRulesEditor({ environmentId, name }: { environmentId: string; name: string }) {
  const styles = useStyles();
  const [rules, setRules] = useState<GqlRules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newPattern, setNewPattern] = useState('');
  const [newException, setNewException] = useState('');
  const [tryField, setTryField] = useState('cancelOrder');

  useEffect(() => {
    let live = true;
    electronAPI.gqlRules().then(
      (all) => live && setRules(all[environmentId] ?? null),
      (e: unknown) => live && setError((e as Error)?.message ?? String(e)),
    );
    return () => {
      live = false;
    };
  }, [environmentId]);

  const save = (next: GqlRules): void => {
    setRules(next);
    setError(null);
    electronAPI.gqlSaveRules(environmentId, next).then(setRules, (e: unknown) => setError((e as Error)?.message ?? String(e)));
  };

  const verdict = useMemo(() => {
    if (!rules || !tryField.trim()) return null;
    // As if the name and the reason were given and DEV rehearsed: what is left are the rules themselves.
    return assessGql({ ...rules, on: true }, { kind: 'mutation', rootFields: [tryField.trim()], nodes: 1 }, { reason: 'a reason', typed: tryField.trim(), rehearsed: { connection: 'DEV', at: 0 }, devTwin: 'DEV' });
  }, [rules, tryField]);

  if (!rules) return error ? <p className={styles.error}>{error}</p> : null;

  return (
    <div className={styles.root} aria-label={`GraphQL changes on ${name}`}>
      <div className={styles.head}>
        <span className={styles.title}>GraphQL changes</span>
        <Switch checked={rules.on} label={rules.on ? 'Rules on: every mutation of a GraphQL tab goes through them' : 'Off: the level above decides; the journal still keeps every mutation'} onChange={(_, d) => save({ ...rules, on: d.checked })} />
      </div>
      {rules.on && (
        <>
          <span className={styles.note}>The kind is exact (graphql-js reads the operation). A rule names root fields; the strictest of an operation’s fields decides. Asks: the field’s name typed.</span>
          <div className={styles.grid} role="table" aria-label="Rules by name">
            <span className={styles.gridHead}>Root field</span>
            <span className={styles.gridHead}>Allowed</span>
            <span className={styles.gridHead}>Needs</span>
            <span />
            {rules.patterns.map((p, i) => (
              <div key={`${p.pattern}${i}`} role="row" style={{ display: 'contents' }}>
                <span className={styles.mono}>{p.pattern}</span>
                <Allow value={p.allow} label={`${p.pattern}: allowed`} onChange={(a) => save({ ...rules, patterns: rules.patterns.map((x, j) => (j === i ? { ...x, allow: a } : x)) })} />
                {p.allow === 'never' ? <span className={styles.note}>never sent</span> : <Needs value={p.needs} onChange={(n) => save({ ...rules, patterns: rules.patterns.map((x, j) => (j === i ? { ...x, needs: n } : x)) })} />}
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Take ${p.pattern} out`} onClick={() => save({ ...rules, patterns: rules.patterns.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <div role="row" style={{ display: 'contents' }}>
              <span className={styles.mono}>any other mutation</span>
              <Allow value={rules.other.allow} label="Other mutations: allowed" onChange={(a) => save({ ...rules, other: { ...rules.other, allow: a } })} />
              {rules.other.allow === 'never' ? <span className={styles.note}>never sent</span> : <Needs value={rules.other.needs} onChange={(n) => save({ ...rules, other: { ...rules.other, needs: n } })} />}
              <span />
            </div>
          </div>
          <div className={styles.row}>
            <Input className={styles.small} size="small" value={newPattern} placeholder="archive*" onChange={(_, d) => setNewPattern(d.value)} />
            <Button
              size="small"
              icon={<Add16Regular />}
              disabled={!/^[A-Za-z_*][\w*]*$/.test(newPattern.trim())}
              onClick={() => {
                save({ ...rules, patterns: [...rules.patterns, { pattern: newPattern.trim(), allow: 'asks', needs: ['reason'] }] });
                setNewPattern('');
              }}
            >
              A rule by name
            </Button>
          </div>
          <span className={styles.section}>The cost ceiling</span>
          <div className={styles.row}>
            <span>At most</span>
            <Dropdown
              size="small"
              value={rules.maxNodes === null ? 'no ceiling' : `${rules.maxNodes.toLocaleString('en-US')} objects`}
              selectedOptions={[String(rules.maxNodes)]}
              onOptionSelect={(_, d) => save({ ...rules, maxNodes: d.optionValue === 'null' ? null : Number(d.optionValue) })}
            >
              {MAX_NODES_STEPS.map((n) => (
                <Option key={n} value={String(n)}>{`${n.toLocaleString('en-US')} objects`}</Option>
              ))}
              <Option value="null">no ceiling</Option>
            </Dropdown>
            <span>at worst per request (first and last multiplied); over it,</span>
            <span className={styles.seg}>
              {(['refuse', 'asks'] as const).map((o) => (
                <ToggleButton key={o} size="small" checked={rules.overMax === o} appearance={rules.overMax === o ? 'primary' : 'secondary'} onClick={() => save({ ...rules, overMax: o })}>
                  {o === 'refuse' ? 'refused' : 'its name typed'}
                </ToggleButton>
              ))}
            </span>
          </div>
          <span className={styles.section}>Exceptions</span>
          <span className={styles.note}>A query that writes (sendReminder) is a change; a mutation that only marks something read is a read. For every connection of {name}.</span>
          {rules.exceptions.map((e, i) => (
            <div key={`${e.field}${i}`} className={styles.row}>
              <span className={styles.mono}>{e.field}</span>
              <span className={styles.seg}>
                {(['read', 'never', 'asks', 'yes'] as const).map((t) => (
                  <ToggleButton key={t} size="small" checked={e.treat === t} appearance={e.treat === t ? 'primary' : 'secondary'} onClick={() => save({ ...rules, exceptions: rules.exceptions.map((x, j) => (j === i ? { ...x, treat: t } : x)) })}>
                    {t === 'read' ? 'A read' : ALLOW_WORDS[t]}
                  </ToggleButton>
                ))}
              </span>
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Take ${e.field} out`} onClick={() => save({ ...rules, exceptions: rules.exceptions.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <div className={styles.row}>
            <Input className={styles.small} size="small" value={newException} placeholder="markRead" onChange={(_, d) => setNewException(d.value)} />
            <Button
              size="small"
              icon={<Add16Regular />}
              disabled={!/^[A-Za-z_*][\w*]*$/.test(newException.trim())}
              onClick={() => {
                save({ ...rules, exceptions: [...rules.exceptions, { field: newException.trim(), treat: 'read' }] });
                setNewException('');
              }}
            >
              An exception
            </Button>
          </div>
          <span className={styles.section}>Try a root field</span>
          <div className={styles.row}>
            <Input className={styles.small} size="small" value={tryField} onChange={(_, d) => setTryField(d.value)} aria-label="A mutation's root field" />
            <span className={styles.note}>as a mutation, its name and a reason given, rehearsed on DEV</span>
          </div>
          {verdict?.checks
            .filter((c) => c.title !== 'No undo')
            .map((c, i) => (
              <div key={i} className={styles.check}>
                <span className={mergeClasses(styles.lamp, styles[c.light])} />
                <span>
                  <b>{c.title}</b> {c.text}
                </span>
              </div>
            ))}
        </>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
