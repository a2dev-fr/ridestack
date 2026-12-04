import { useEffect, useState } from 'react';
import { Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircle16Filled, Circle16Regular, QuestionCircle16Regular, Warning16Regular } from '@fluentui/react-icons';
import type { EntityId, RuleInfo } from '../../../shared/types';
import { subscriptionReceives, type RuleMatch, type RuleMessage } from '../../../shared/ruleMatch';
import type { TopicRoute } from '../SendTo';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '6px' },
  head: { margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  list: { display: 'flex', flexDirection: 'column', gap: '2px' },
  row: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr)',
    columnGap: '8px',
    alignItems: 'start',
    padding: '5px 8px',
    borderRadius: tokens.borderRadiusMedium,
    transitionProperty: 'background-color',
    transitionDuration: tokens.durationNormal,
    '& > svg': { marginTop: '2px', color: tokens.colorNeutralForeground4 },
  },
  hit: {
    backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteGreenBorder1} 14%, transparent)`,
    '& > svg': { color: tokens.colorPaletteGreenForeground1 },
  },
  name: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  nameHit: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  rule: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  alert: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr)',
    columnGap: '8px',
    padding: '8px 10px',
    border: `1px solid ${tokens.colorPaletteDarkOrangeBorder1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    fontSize: tokens.fontSizeBase200,
    '& > svg': { color: tokens.colorPaletteDarkOrangeForeground1, marginTop: '1px' },
  },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  bad: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

export type RoutesState = { topic: EntityId; list?: TopicRoute[]; error?: string } | null;

/** A topic's subscriptions and their rules, read once per topic picked. */
export function useTopicRoutes(topic: EntityId | null, topicRoutes?: (topic: EntityId) => Promise<TopicRoute[]>): RoutesState {
  const [routes, setRoutes] = useState<RoutesState>(null);
  useEffect(() => {
    if (!topic || !topicRoutes) return;
    let current = true;
    topicRoutes(topic)
      .then((list) => current && setRoutes({ topic, list }))
      .catch((e: unknown) => current && setRoutes({ topic, error: (e as Error)?.message ?? String(e) }));
    return () => {
      current = false;
    };
  }, [topic, topicRoutes]);
  return routes && routes.topic === topic ? routes : null;
}

/** Each subscription's verdict for the message as it stands; null while the rules are read. */
export function verdictsOf(routes: RoutesState, message: RuleMessage | null): { name: string; rules: RuleInfo[]; match: RuleMatch }[] | null {
  if (!routes?.list) return null;
  return routes.list.map((r) => ({ name: r.name, rules: r.rules, match: message ? subscriptionReceives(r.rules, message) : 'unknown' }));
}

const CORRELATION_NAMES: Record<string, string> = {
  correlationId: 'Correlation ID',
  messageId: 'Message ID',
  to: 'To',
  replyTo: 'Reply to',
  subject: 'Subject',
  sessionId: 'Session ID',
  replyToSessionId: 'Reply to session',
  contentType: 'Content type',
};

/** A rule as one short line: "SQL · kind = 'invoice'", "Correlation · Subject = order.created". */
function ruleLine(rules: RuleInfo[]): string {
  if (rules.length === 0) return 'No rule: takes nothing';
  const first = rules[0].filter;
  let text: string;
  if (first.type === 'sql') {
    // The default rule (TrueFilter) reads "1=1".
    text = /^\s*1\s*=\s*1\s*$/.test(first.sqlExpression) ? 'Takes every message' : `SQL · ${first.sqlExpression}`;
  } else {
    const { applicationProperties, ...system } = first;
    const parts = [
      ...Object.entries(system)
        .filter(([k, v]) => k !== 'type' && v !== undefined)
        .map(([k, v]) => `${CORRELATION_NAMES[k] ?? k} = ${String(v)}`),
      ...Object.entries(applicationProperties ?? {}).map(([k, v]) => `${k} = ${String(v)}`),
    ];
    text = `Correlation · ${parts.join(', ') || 'anything'}`;
  }
  return rules.length > 1 ? `${text} (+${rules.length - 1})` : text;
}

/**
 * Which of a topic's subscriptions take the message, from their rules evaluated
 * as it is typed: lit when they do, a warning when none does (Service Bus
 * accepts the message, then drops it).
 */
export function WhoReceives({ routes, message }: { routes: RoutesState; message: RuleMessage | null }) {
  const styles = useStyles();
  const verdicts = verdictsOf(routes, message);
  const hits = verdicts?.filter((v) => v.match === 'yes').length ?? 0;
  const unknown = verdicts?.filter((v) => v.match === 'unknown').length ?? 0;
  return (
    <section className={styles.root} aria-label="Who receives it">
      <p className={styles.head}>
        Who receives it{verdicts && verdicts.length > 0 ? ` · ${hits} of ${verdicts.length} subscription${verdicts.length === 1 ? '' : 's'}` : ''}
      </p>
      {routes?.error ? (
        <span className={styles.bad}>Couldn’t read the subscriptions’ rules: {routes.error}</span>
      ) : !verdicts ? (
        <Spinner size="tiny" labelPosition="after" label="Reading the subscriptions’ rules…" />
      ) : verdicts.length === 0 ? (
        <div className={styles.alert} role="note">
          <Warning16Regular />
          <span>
            <b>This topic has no subscription</b>
            <br />
            Service Bus accepts the message, then drops it.
          </span>
        </div>
      ) : (
        <>
          <div className={styles.list}>
            {verdicts.map((v) => (
              <div key={v.name} className={mergeClasses(styles.row, v.match === 'yes' && styles.hit)}>
                {v.match === 'yes' ? <CheckmarkCircle16Filled /> : v.match === 'unknown' ? <QuestionCircle16Regular /> : <Circle16Regular />}
                <span style={{ minWidth: 0 }}>
                  <span className={mergeClasses(styles.name, v.match === 'yes' && styles.nameHit)} style={{ display: 'block' }} title={v.name}>
                    {v.name}
                    {v.match === 'unknown' ? ' · can’t tell' : ''}
                  </span>
                  <span className={styles.rule} style={{ display: 'block' }} title={ruleLine(v.rules)}>
                    {ruleLine(v.rules)}
                  </span>
                </span>
              </div>
            ))}
          </div>
          {hits === 0 && unknown === 0 && (
            <div className={styles.alert} role="note">
              <Warning16Regular />
              <span>
                <b>No subscription takes it</b>
                <br />
                Service Bus accepts it, then drops it: nobody will read it. Change the subject or a property, or send it anyway.
              </span>
            </div>
          )}
          <p className={styles.note}>Each subscription’s rules, evaluated as you type. “Can’t tell”: a rule Ridestack can’t evaluate for sure.</p>
        </>
      )}
    </section>
  );
}
