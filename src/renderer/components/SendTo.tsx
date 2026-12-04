import { useEffect, useState, type ReactNode } from 'react';
import {
  Combobox,
  Dropdown,
  Field,
  Input,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import type {
  EntityId,
  EntityKind,
  OtherDestinations,
  RuleInfo,
  SavedConnection,
  SendMessageRequest,
  SendMessagesResult,
} from '../../shared/types';
import { FEATURE_ACCOUNTS } from '../../shared/features';
import { subscriptionReceives, type RuleMessage } from '../../shared/ruleMatch';
import { useUi } from '../hooks/useSettings';
import { useAccount, usePro } from '../hooks/useAccount';
import { useResendTargets } from '../hooks/useResendTargets';
import type { DestinationGroup } from '../hooks/useBroker';
import { ProBadge } from './account/AccountParts';
import { SoonChip } from './SoonChip';

// Where a resend's copies go, shared by the Resend dialog (several messages)
// and the message editor (one): where they are, another destination of this
// connection, another saved connection (Pro); and which of a topic's
// subscriptions receive them.

/** Where copies go: where they are, another entity of the connection, another connection. */
export type SendToChoice = 'home' | 'other' | 'elsewhere';

export type TopicRoute = { id: EntityId; name: string; rules: RuleInfo[] };

/** Messages evaluated against the subscriptions' rules, at most. */
export const MAX_EVALUATED = 1000;

/** Where the copies go by default: the entity, or the one it belongs to (a subscription's topic). */
type Home = { id: EntityId; kind: EntityKind; name: string };

const useStyles = makeStyles({
  desc: { display: 'block', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  label: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  pick: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginLeft: '30px', marginTop: '4px' },
  // In a narrow column (the editor's side panel): one picker per line.
  pickNarrow: { flexDirection: 'column', alignItems: 'stretch' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  bad: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorPaletteRedForeground1 },
  group: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  legend: { marginBottom: '4px', fontWeight: tokens.fontWeightSemibold },
  reach: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    maxHeight: '180px',
    overflowY: 'auto',
    marginBottom: '4px',
  },
  reachRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '30px',
    padding: '0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ':last-child': { borderBottom: 0 },
  },
  name: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  reachYes: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorBrandForeground1 },
  spacer: { flex: 1 },
});

/** The choice of where copies go, and how to get there. */
export function useSendTo(home: Home | null, destinations: DestinationGroup[]) {
  const pro = usePro();
  const { showPro } = useAccount();
  const targets = useResendTargets();
  const [choice, setChoice] = useState<SendToChoice>(home ? 'home' : 'other');
  const [otherKind, setOtherKind] = useState<EntityKind>(home?.kind ?? destinations[0]?.kind ?? 'queue');
  const [otherName, setOtherName] = useState('');
  const [elsewhereId, setElsewhereId] = useState<string | null>(null);
  const [dests, setDests] = useState<OtherDestinations | null>(null);
  const [destsError, setDestsError] = useState<string | null>(null);
  const [elsewhereKind, setElsewhereKind] = useState<EntityKind>('queue');
  const [elsewhereName, setElsewhereName] = useState('');
  const [typedTarget, setTypedTarget] = useState('');

  const elsewhereConn = targets?.connections.find((c) => c.id === elsewhereId);
  const environmentOf = (id: string | undefined) => targets?.environments.find((e) => e.id === id);
  const targetEnvironment = environmentOf(elsewhereConn?.environment);
  const otherGroup = destinations.find((g) => g.kind === otherKind);
  const otherEntity = otherGroup?.entities.find((e) => e.name === otherName.trim());

  /** Copies to another connection come with Pro: false when the Pro dialog showed instead. */
  const choose = (next: SendToChoice): boolean => {
    if (next === 'elsewhere' && !pro) {
      showPro('resendElsewhere');
      return false;
    }
    setChoice(next);
    return true;
  };

  const pickConnection = (id: string): void => {
    setElsewhereId(id);
    setDests(null);
    setDestsError(null);
    setElsewhereName('');
    setTypedTarget('');
    targets
      ?.listDestinations(id)
      .then((d) => {
        setDests(d);
        setElsewhereKind(d.groups[0]?.kind ?? 'queue');
      })
      .catch((e: unknown) => setDestsError((e as Error)?.message ?? String(e)));
  };

  const ready =
    choice === 'home'
      ? !!home
      : choice === 'other'
        ? otherName.trim() !== ''
        : !!elsewhereId && elsewhereName.trim() !== '' && (!targetEnvironment?.confirm || typedTarget.trim() === elsewhereName.trim());

  /** The topic of this connection the copies go to, once known (its subscriptions' rules say who gets them). */
  const topic: EntityId | null =
    choice === 'home'
      ? home?.kind === 'topic'
        ? home.id
        : null
      : choice === 'other' && otherKind === 'topic'
        ? otherEntity?.id ?? null
        : null;

  /** The entity of this connection the copies go to (not for another connection). */
  const resolve = async (resolveEntity: (kind: EntityKind, name: string) => Promise<EntityId>): Promise<EntityId> => {
    if (choice === 'home') {
      if (!home) throw new Error('These messages can’t be sent back here.');
      return home.id;
    }
    return otherEntity?.id ?? (await resolveEntity(otherKind, otherName.trim()));
  };

  /** Sends to the destination picked on another connection, opened in main for the call. */
  const sendElsewhere = (messages: Omit<SendMessageRequest, 'destination'>[]): Promise<SendMessagesResult> => {
    if (!targets || !elsewhereId) return Promise.reject(new Error('Pick a connection.'));
    return targets.send(elsewhereId, elsewhereKind, elsewhereName.trim(), messages);
  };

  return {
    choice,
    choose,
    ready,
    topic,
    resolve,
    sendElsewhere,
    /** "staging › orders": the connection and entity picked elsewhere, for a receipt. */
    elsewhereLabel: `${elsewhereConn?.label ?? 'another connection'} › ${elsewhereName.trim()}`,
    /** For SendToField. */
    fields: {
      pro,
      targets,
      destinations,
      otherKind,
      setOtherKind,
      otherName,
      setOtherName,
      otherGroup,
      elsewhereId,
      elsewhereConn,
      pickConnection,
      dests,
      destsError,
      elsewhereKind,
      setElsewhereKind,
      elsewhereName,
      setElsewhereName,
      typedTarget,
      setTypedTarget,
      targetEnvironment,
      environmentOf,
    },
  };
}

export type SendTo = ReturnType<typeof useSendTo>;

interface SendToFieldProps {
  sendTo: SendTo;
  home: Home | null;
  /** The first option: where the messages are (or the topic of their subscription). */
  homeLabel: ReactNode;
  homeHint: string;
  /** The originals are taken out once sent: never to another connection. */
  moving?: boolean;
  /** A choice was made (after the Pro check). */
  onChoose?: (choice: SendToChoice) => void;
  /** In a narrow column: one picker per line. */
  narrow?: boolean;
}

/** The options of where copies go, with the pickers of the one chosen. */
export function SendToField({ sendTo, home, homeLabel, homeHint, moving, onChoose, narrow }: SendToFieldProps) {
  const styles = useStyles();
  const ui = useUi();
  const f = sendTo.fields;
  const pick = mergeClasses(styles.pick, narrow && styles.pickNarrow);
  const connectionText = (c: SavedConnection): string => {
    const env = f.environmentOf(c.environment);
    return env ? `${c.label} · ${env.name}` : c.label;
  };
  const elsewhereNames = (f.dests?.groups.find((g) => g.kind === f.elsewhereKind)?.names ?? []).filter(
    (x) => !f.elsewhereName || x.toLowerCase().includes(f.elsewhereName.toLowerCase()),
  );
  const otherNames = (f.otherGroup?.entities ?? []).map((e) => e.name);
  const shownNames = f.otherName ? otherNames.filter((x) => x.toLowerCase().includes(f.otherName.toLowerCase())) : otherNames;
  const noConnection = !f.targets || f.targets.connections.length === 0;

  return (
    <>
      <RadioGroup
        value={sendTo.choice}
        onChange={(_, d) => {
          const next = d.value as SendToChoice;
          if (sendTo.choose(next)) onChoose?.(next);
        }}
      >
        {home && (
          <Radio
            value="home"
            label={
              <>
                {homeLabel}
                <span className={styles.desc}>{homeHint}</span>
              </>
            }
          />
        )}
        <Radio value="other" label="Another destination of this connection" />
        {FEATURE_ACCOUNTS ? (
          <Radio
            value="elsewhere"
            disabled={moving || noConnection}
            label={
              <>
                <span className={styles.label}>
                  Another connection {!f.pro && <ProBadge size="small" />}
                </span>
                <span className={styles.desc}>
                  {noConnection
                    ? 'No other saved connection.'
                    : moving
                      ? 'Copies only: messages aren’t moved to another connection.'
                      : 'A production case reproduced on a local broker, say.'}
                </span>
              </>
            }
          />
        ) : (
          ui.showUpcoming && (
            <Radio
              value="elsewhere"
              disabled
              label={
                <span className={styles.label}>
                  Another connection <SoonChip pro />
                </span>
              }
            />
          )
        )}
      </RadioGroup>
      {sendTo.choice === 'elsewhere' && f.targets && (
        <div className={pick}>
          <Dropdown
            aria-label="Connection"
            placeholder="Connection"
            value={f.elsewhereConn ? connectionText(f.elsewhereConn) : ''}
            selectedOptions={f.elsewhereId ? [f.elsewhereId] : []}
            onOptionSelect={(_, d) => d.optionValue && f.pickConnection(d.optionValue)}
          >
            {f.targets.connections.map((c) => (
              <Option key={c.id} value={c.id} text={connectionText(c)}>
                {connectionText(c)}
              </Option>
            ))}
          </Dropdown>
          {f.elsewhereId && !f.dests && !f.destsError && <Spinner size="tiny" label="Listing its queues and topics…" />}
          {f.dests && (
            <>
              {f.dests.groups.length > 1 && (
                <Dropdown
                  aria-label="Kind of destination"
                  value={f.dests.groups.find((g) => g.kind === f.elsewhereKind)?.label ?? f.elsewhereKind}
                  selectedOptions={[f.elsewhereKind]}
                  onOptionSelect={(_, d) => {
                    if (d.optionValue) {
                      f.setElsewhereKind(d.optionValue as EntityKind);
                      f.setElsewhereName('');
                    }
                  }}
                >
                  {f.dests.groups.map((g) => (
                    <Option key={g.kind} value={g.kind}>
                      {g.label}
                    </Option>
                  ))}
                </Dropdown>
              )}
              <Combobox
                freeform
                aria-label="Destination name on the other connection"
                placeholder="Name"
                value={f.elsewhereName}
                selectedOptions={f.elsewhereName ? [f.elsewhereName] : []}
                onChange={(e) => f.setElsewhereName(e.target.value)}
                onOptionSelect={(_, d) => f.setElsewhereName(d.optionValue ?? '')}
              >
                {elsewhereNames.slice(0, 200).map((name) => (
                  <Option key={name} value={name}>
                    {name}
                  </Option>
                ))}
              </Combobox>
            </>
          )}
          {f.destsError && <span className={styles.bad}>{f.destsError}</span>}
        </div>
      )}
      {sendTo.choice === 'elsewhere' && f.targetEnvironment?.confirm && f.elsewhereName.trim() !== '' && (
        <Field
          className={pick}
          label={`${f.elsewhereConn?.label ?? 'That connection'} is tagged ${f.targetEnvironment.name}: type ${f.elsewhereName.trim()} to send there`}
        >
          <Input
            className={styles.mono}
            value={f.typedTarget}
            onChange={(_, d) => f.setTypedTarget(d.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      )}
      {sendTo.choice === 'other' && (
        <div className={pick}>
          {f.destinations.length > 1 && (
            <Dropdown
              aria-label="Kind of destination"
              value={f.destinations.find((g) => g.kind === f.otherKind)?.label ?? f.otherKind}
              selectedOptions={[f.otherKind]}
              onOptionSelect={(_, d) => {
                if (d.optionValue) {
                  f.setOtherKind(d.optionValue as EntityKind);
                  f.setOtherName('');
                }
              }}
            >
              {f.destinations.map((g) => (
                <Option key={g.kind} value={g.kind}>
                  {g.label}
                </Option>
              ))}
            </Dropdown>
          )}
          <Combobox
            freeform
            aria-label="Destination name"
            placeholder="Name"
            value={f.otherName}
            selectedOptions={f.otherName ? [f.otherName] : []}
            onChange={(e) => f.setOtherName(e.target.value)}
            onOptionSelect={(_, d) => f.setOtherName(d.optionValue ?? '')}
          >
            {shownNames.slice(0, 200).map((name) => (
              <Option key={name} value={name}>
                {name}
              </Option>
            ))}
          </Combobox>
        </div>
      )}
    </>
  );
}

interface SubscriptionsReachedProps {
  topic: EntityId;
  topicRoutes: (topic: EntityId) => Promise<TopicRoute[]>;
  /** The messages as they will be sent, the first MAX_EVALUATED at most; null where it can't be told. */
  messages: (RuleMessage | null)[];
  /** How many are sent (more than `messages` when only the first ones are evaluated). */
  total: number;
  /** The entity read: its own subscription says so. */
  source: EntityId;
  sourceNote: string;
  /** What the evaluation takes into account: "the changes below", "your changes". */
  changesNote: string;
}

/** Which of a topic's subscriptions receive the copies, from their rules evaluated here. */
export function SubscriptionsReached({ topic, topicRoutes, messages, total, source, sourceNote, changesNote }: SubscriptionsReachedProps) {
  const styles = useStyles();
  const [routes, setRoutes] = useState<{ topic: EntityId; list?: TopicRoute[]; error?: string } | null>(null);
  useEffect(() => {
    let current = true;
    topicRoutes(topic)
      .then((list) => current && setRoutes({ topic, list }))
      .catch((e: unknown) => current && setRoutes({ topic, error: (e as Error)?.message ?? String(e) }));
    return () => {
      current = false;
    };
  }, [topic, topicRoutes]);
  const shown = routes && routes.topic === topic ? routes : null;
  const evaluated = messages.length;
  const reach = shown?.list?.map((route) => {
    let yes = 0;
    let unknown = 0;
    for (const m of messages) {
      const verdict = m ? subscriptionReceives(route.rules, m) : 'unknown';
      if (verdict === 'yes') yes += 1;
      else if (verdict === 'unknown') unknown += 1;
    }
    return { name: route.name, source: route.id === source, yes, unknown };
  });
  const reachText = (r: { yes: number; unknown: number }): string => {
    const got =
      r.yes === evaluated
        ? evaluated === 1
          ? 'yes'
          : `all ${evaluated}`
        : r.yes === 0
          ? r.unknown === evaluated
            ? ''
            : evaluated === 1
              ? 'no'
              : 'none'
          : `${r.yes} of ${evaluated}`;
    const cant = r.unknown === 0 ? '' : r.unknown === evaluated ? 'can’t tell' : `can’t tell for ${r.unknown}`;
    return [got, cant].filter(Boolean).join(' · ');
  };

  return (
    <section className={styles.group} aria-label="Subscriptions reached">
      <div className={styles.legend}>Subscriptions reached</div>
      {shown?.error ? (
        <span className={styles.bad}>{shown.error}</span>
      ) : !reach ? (
        <Spinner size="tiny" labelPosition="after" label="Reading the subscriptions’ rules…" />
      ) : reach.length === 0 ? (
        <span className={styles.desc}>The topic has no subscription: nothing would receive {total === 1 ? 'the copy' : 'the copies'}.</span>
      ) : (
        <div className={styles.reach}>
          {reach.map((r) => (
            <div key={r.name} className={styles.reachRow}>
              <span className={mergeClasses(styles.name, styles.mono)} title={r.name}>
                {r.name}
              </span>
              {r.source && <span className={styles.small}>{sourceNote}</span>}
              <span className={styles.spacer} />
              <span className={r.yes > 0 ? styles.reachYes : styles.small}>{reachText(r)}</span>
            </div>
          ))}
        </div>
      )}
      <span className={styles.desc}>
        Told from each subscription’s rules, with {changesNote}
        {evaluated < total ? `, for the first ${evaluated.toLocaleString('en-US')} messages` : ''}. “Can’t tell”: a rule Ridestack
        can’t evaluate for sure.
      </span>
    </section>
  );
}
