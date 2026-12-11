// The counter's rules panel (design canvas « Ridestack — Module GraphQL », decision 10A, lot ②: the
// comptoir's cancelOrder on PROD): what the environment's rules say of the operation, light by
// light (shared/gqlRules.ts, the same verdict main decides with), the name to type exactly as in
// the schema, the reason kept in the journal, and Rehearse on DEV: the same operation on the DEV
// twin, with an object of DEV Ridestack asks it for. No false Undo: GraphQL has none.
import { Badge, Button, Field, Input, Spinner, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircle16Filled, Clock16Regular, DismissCircle16Filled, Info16Regular, Play16Filled } from '@fluentui/react-icons';
import type { GqlAssessment, GraphqlTwin } from '../../../shared/types';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, backgroundColor: tokens.colorNeutralBackground2, flexShrink: 1, minHeight: '64px', overflowY: 'auto' },
  prod: { boxShadow: `inset 3px 0 0 ${tokens.colorPaletteRedBorderActive}` },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: tokens.fontSizeBase200 },
  lights: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', margin: 0, padding: 0, listStyle: 'none', fontSize: tokens.fontSizeBase200 },
  light: { display: 'inline-flex', alignItems: 'flex-start', gap: '5px', maxWidth: '520px' },
  go: { color: tokens.colorPaletteGreenForeground1 },
  wait: { color: tokens.colorPaletteMarigoldForeground1 },
  stop: { color: tokens.colorPaletteRedForeground1 },
  info: { color: tokens.colorNeutralForeground3 },
  text: { color: tokens.colorNeutralForeground2 },
  fields: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' },
  field: { flex: '1 1 220px', minWidth: '200px' },
  rehearse: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: tokens.fontSizeBase200 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  chip: { fontFamily: tokens.fontFamilyMonospace },
});

export interface RehearsalPick {
  /** "input.orderId": the variable's place, and the type of object it names. */
  slot?: { label: string; typeName: string };
  ids: string[];
  chosen?: string;
  /** Looking DEV up, or rehearsing. */
  busy: 'lookup' | 'run' | null;
  /** The schema has no list of that type to pick from: the rehearsal runs with the variables as they are. */
  note?: string;
}

interface Props {
  assessment: GqlAssessment;
  environment?: { name: string; color?: string };
  operationName: string;
  reason: string;
  onReason: (v: string) => void;
  typed: string;
  onTyped: (v: string) => void;
  devTwin?: GraphqlTwin;
  rehearsed: { connection: string } | null;
  pick: RehearsalPick | null;
  onRehearse: () => void;
  onPick: (id: string) => void;
  onRunRehearsal: () => void;
  running: boolean;
  onRun: () => void;
}

export function GraphqlRulesPanel({ assessment, environment, operationName, reason, onReason, typed, onTyped, devTwin, rehearsed, pick, onRehearse, onPick, onRunRehearsal, running, onRun }: Props) {
  const styles = useStyles();
  const prod = environment?.color === 'red' || /prod/i.test(environment?.name ?? '');
  const icon = (l: GqlAssessment['checks'][number]['light']) =>
    l === 'go' ? <CheckmarkCircle16Filled className={styles.go} /> : l === 'wait' ? <Clock16Regular className={styles.wait} /> : l === 'stop' ? <DismissCircle16Filled className={styles.stop} /> : <Info16Regular className={styles.info} />;
  const where = environment?.name ?? 'this connection';
  const showRehearse = !!devTwin && assessment.change && assessment.verdict !== 'stop';
  return (
    <section className={mergeClasses(styles.root, prod && styles.prod)} aria-label="The rules of this environment">
      <div className={styles.head}>
        {environment && (
          <Badge appearance="filled" color={prod ? 'danger' : 'informative'} size="small">
            {environment.name}
          </Badge>
        )}
        <b>{assessment.change ? `${assessment.fields.join(', ') || operationName}: a change` : 'A read'}</b>
        <span className={styles.muted}>{assessment.on ? `the rules of ${where}` : 'no rules here: the receipt and the journal still keep it'}</span>
      </div>
      <ul className={styles.lights}>
        {assessment.checks.map((c, i) => (
          <li key={i} className={styles.light}>
            {icon(c.light)}
            <span>
              <b>{c.title}</b> <span className={styles.text}>{c.text}</span>
            </span>
          </li>
        ))}
      </ul>
      {(assessment.needs.name || assessment.needs.reason) && assessment.verdict !== 'stop' && (
        <div className={styles.fields}>
          {assessment.needs.name && (
            <Field className={styles.field} label={`Type ${assessment.needs.name} to run it on ${where}`} hint="The name, exactly as in the schema.">
              <Input value={typed} onChange={(_, d) => onTyped(d.value)} autoComplete="off" spellCheck={false} />
            </Field>
          )}
          {assessment.needs.reason && (
            <Field className={styles.field} label="Reason, kept in the journal" hint="What and why: four characters at least.">
              <Input value={reason} onChange={(_, d) => onReason(d.value)} placeholder="Customer asked by email, ticket 4512" />
            </Field>
          )}
        </div>
      )}
      {showRehearse && (
        <div className={styles.rehearse}>
          <Tooltip content={`The same operation on ${devTwin.label}, with an object of DEV: it proves the shape, your rights and the userErrors path, not ${where}’s data.`} relationship="description">
            <Button size="small" appearance={rehearsed ? 'subtle' : 'secondary'} disabled={!!pick?.busy} onClick={onRehearse}>
              {rehearsed ? `Rehearsed on ${rehearsed.connection} ✓` : `Rehearse on ${devTwin.label}`}
            </Button>
          </Tooltip>
          {pick?.busy === 'lookup' && <Spinner size="extra-tiny" label={`Asking ${devTwin.label} for an object…`} />}
          {pick && !pick.busy && pick.slot && (
            <>
              <span className={styles.muted}>
                {pick.slot.label}: {pick.ids.length ? `a ${pick.slot.typeName} of ${devTwin.label}` : `${devTwin.label} has no ${pick.slot.typeName} to offer`}
              </span>
              {pick.ids.map((id) => (
                <Button key={id} size="small" className={styles.chip} appearance={pick.chosen === id ? 'primary' : 'outline'} onClick={() => onPick(id)}>
                  {id}
                </Button>
              ))}
            </>
          )}
          {pick && !pick.busy && pick.note && <span className={styles.muted}>{pick.note}</span>}
          {pick && (
            <Button size="small" appearance="primary" icon={<Play16Filled />} disabled={!!pick.busy || (!!pick.slot && pick.ids.length > 0 && !pick.chosen)} onClick={onRunRehearsal}>
              {pick.busy === 'run' ? 'Rehearsing…' : `Run the rehearsal on ${devTwin.label}`}
            </Button>
          )}
        </div>
      )}
      <div className={styles.rehearse}>
        <Button appearance="primary" size="small" icon={<Play16Filled />} disabled={assessment.verdict !== 'go' || running} onClick={onRun}>
          {assessment.change ? `Run on ${where}` : 'Run'}
        </Button>
        <span className={styles.muted}>{assessment.change ? 'No undo: GraphQL has none. The receipt says what the API answered.' : ''}</span>
      </div>
    </section>
  );
}
