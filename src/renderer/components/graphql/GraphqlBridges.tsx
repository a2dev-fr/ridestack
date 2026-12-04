// GraphQL lot ⑤ in the window (design canvas « Ridestack — Module GraphQL »): the registry of a
// connection (22A: Nitro first, then GraphOS and Hive; its key typed here once, sealed in main,
// shown masked), the bridges (15A: an event opened as a message in a broker tab's Composer, the
// trip from a broker, the database behind for Open the table), the operations assistants proposed
// (17A: "Proposed by …", opened at the counter for the user to run), and a request sent to the
// assistant on standby.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Option,
  OptionGroup,
  Textarea,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Bot16Regular, Dismiss12Regular, Flow16Regular, Send16Regular } from '@fluentui/react-icons';
import type { EntityKind, GraphqlAssistantItem, GraphqlRegistryView, OtherDestinations, SavedConnection } from '../../../shared/types';
import { PROD_ENVIRONMENT_ID } from '../../../shared/types';
import { REGISTRY_KINDS, REGISTRY_NAMES, REGISTRY_WORDS, endpointProblem, type RegistryKind } from '../../../shared/gqlRegistry';
import { eventAsMessage, tripOutcome, tripPlan } from '../../../shared/gqlBridges';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { FlapCount } from '../FlapCount';
import { runOnConnection } from '../sql/sqlRequests';
import type { GraphqlApi } from './useGraphql';
import type { LiveSub } from './useLive';

const useStyles = makeStyles({
  surface: { width: '600px', maxWidth: 'calc(100vw - 48px)' },
  form: { display: 'flex', flexDirection: 'column', gap: '12px' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  pre: { margin: 0, padding: '8px 10px', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium, whiteSpace: 'pre-wrap', maxHeight: '180px', overflow: 'auto' },
  proposals: { display: 'flex', flexDirection: 'column', gap: '6px', margin: '8px 10px 0' },
  why: { fontStyle: 'italic' },
  trip: { borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px', backgroundColor: tokens.colorNeutralBackground2 },
  tripGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' },
  latency: { display: 'inline-flex', alignItems: 'baseline', gap: '6px', fontSize: tokens.fontSizeBase300 },
});

// ─── The registry (22A) ─────────────────────────────────────────────────────────────────────

export function RegistryDialog({ open, api, onClose, onChanged }: { open: boolean; api: GraphqlApi; onClose: () => void; onChanged: (view: GraphqlRegistryView | null) => void }) {
  const styles = useStyles();
  const { report } = useErrors();
  const [view, setView] = useState<GraphqlRegistryView | null | undefined>(undefined);
  const [kind, setKind] = useState<RegistryKind>('nitro');
  const [apiId, setApiId] = useState('');
  const [stage, setStage] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [key, setKey] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api.gqlRegistry().then(
      (v) => {
        if (!live) return;
        setProblem(null);
        setKey('');
        setView(v);
        if (v) {
          setKind(v.kind);
          setApiId(v.api);
          setStage(v.stage);
          setEndpoint(v.endpoint ?? '');
        }
      },
      (err: unknown) => report(err, { source: 'graphql', message: 'Couldn’t read the registry', toast: { title: 'Couldn’t read the registry' } }),
    );
    return () => {
      live = false;
    };
  }, [open, api, report]);

  const words = REGISTRY_WORDS[kind];
  const endpointBad = endpoint.trim() ? endpointProblem(endpoint.trim()) : null;
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      const v = await api.gqlSetRegistry({ kind, api: apiId, stage, ...(endpoint.trim() ? { endpoint: endpoint.trim() } : {}), ...(key ? { key } : {}) });
      setView(v);
      setKey('');
      onChanged(v);
      onClose();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const forget = async (): Promise<void> => {
    try {
      await api.gqlDropRegistry();
      setView(null);
      onChanged(null);
      onClose();
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>The API’s registry</DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <span className={styles.muted}>
                Ridestack reads the stage’s schema (the safest where PROD hides its introspection), its published clients (as trusted documents), its last versions (what changed) and how much production uses each field. It never publishes: that stays the CI’s work. The key is sealed on this computer and never shown again.
              </span>
              <Field label="Registry">
                <Dropdown value={REGISTRY_NAMES[kind]} selectedOptions={[kind]} onOptionSelect={(_, d) => setKind(d.optionValue as RegistryKind)}>
                  {REGISTRY_KINDS.map((k) => (
                    <Option key={k} value={k}>
                      {REGISTRY_NAMES[k]}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
              <Field label={words.api} hint={words.apiHint}>
                <Input value={apiId} onChange={(_, d) => setApiId(d.value)} />
              </Field>
              <Field label={words.stage} hint={words.stageHint}>
                <Input value={stage} onChange={(_, d) => setStage(d.value)} />
              </Field>
              <Field label={words.key} hint={view ? `Kept: ${view.key}. Empty: the same key.` : 'Read-only is enough: Ridestack only reads.'}>
                <Input type="password" value={key} autoComplete="off" onChange={(_, d) => setKey(d.value)} />
              </Field>
              <Field label="Address" validationState={endpointBad ? 'error' : 'none'} validationMessage={endpointBad ?? 'Empty: the registry’s own. A self-hosted one, or the dev mock (http://localhost:4200/graphql).'}>
                <Input value={endpoint} placeholder="https://…/graphql" onChange={(_, d) => setEndpoint(d.value)} />
              </Field>
              {problem && (
                <MessageBar intent="error">
                  <MessageBarBody>{problem}</MessageBarBody>
                </MessageBar>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            {view && (
              <Button appearance="subtle" onClick={() => void forget()}>
                Forget the registry
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={busy || !apiId.trim() || !stage.trim() || (!view && !key) || !!endpointBad} onClick={() => void save()}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

// ─── The database behind (15A) ──────────────────────────────────────────────────────────────

export function DatabaseBehind({ sqlConnections, value, backend, onChange }: { sqlConnections: SavedConnection[]; value?: { connectionId: string; database?: string }; backend?: string; onChange: (v: { connectionId: string; database?: string } | undefined) => void }) {
  const styles = useStyles();
  const picked = sqlConnections.find((c) => c.id === value?.connectionId);
  return (
    <>
      <span className={styles.muted}>
        {backend ? `This API looks like ${backend}: ` : ''}its types open as the tables of the database behind (Open the table on a type’s page). Choose its saved SQL connection; Ridestack matches each type to its table.
      </span>
      <div className={styles.row}>
        <Dropdown
          aria-label="The SQL connection behind the API"
          placeholder="No database"
          value={picked ? picked.label : value ? 'A connection that is gone' : 'No database'}
          selectedOptions={[value?.connectionId ?? '']}
          onOptionSelect={(_, d) => onChange(d.optionValue ? { connectionId: d.optionValue, ...(value?.database ? { database: value.database } : {}) } : undefined)}
        >
          <Option value="">No database</Option>
          {sqlConnections.map((c) => (
            <Option key={c.id} value={c.id}>
              {c.label}
            </Option>
          ))}
        </Dropdown>
        {value && <Input aria-label="Database" placeholder={picked?.database ?? 'The connection’s database'} value={value.database ?? ''} onChange={(_, d) => onChange({ connectionId: value.connectionId, ...(d.value.trim() ? { database: d.value.trim() } : {}) })} />}
      </div>
    </>
  );
}

// ─── An event as a message (15A) ────────────────────────────────────────────────────────────

const isBroker = (c: SavedConnection): boolean => !c.unreadable && c.broker !== 'graphql' && c.broker !== 'sqlserver' && c.broker !== 'postgres';

export function brokerConnections(connections: SavedConnection[]): SavedConnection[] {
  return connections.filter(isBroker);
}

/** Resend… to a queue: the event opens in the chosen connection's Composer, which sends it under its own rules. */
export function ResendEventDialog({ eventText, connections, onClose }: { eventText: string | null; connections: SavedConnection[]; onClose: () => void }) {
  const styles = useStyles();
  const [target, setTarget] = useState('');
  const brokers = useMemo(() => brokerConnections(connections), [connections]);
  const message = useMemo(() => (eventText ? eventAsMessage(eventText) : null), [eventText]);
  return (
    <Dialog open={eventText !== null} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Resend the event to a queue</DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <span className={styles.muted}>The event opens as a message in the Composer of the connection you choose: pick its queue or topic there and send it, under that connection’s rules.</span>
              {message?.subject && (
                <span>
                  Subject: <b>{message.subject}</b>
                </span>
              )}
              <pre className={styles.pre}>{message?.body}</pre>
              <Field label="Connection">
                <Dropdown placeholder={brokers.length ? 'Choose a saved connection' : 'No saved broker connection'} value={brokers.find((c) => c.id === target)?.label ?? ''} selectedOptions={[target]} onOptionSelect={(_, d) => setTarget(d.optionValue ?? '')}>
                  {brokers.map((c) => (
                    <Option key={c.id} value={c.id} text={c.label}>
                      {c.label}
                      {c.environment === PROD_ENVIRONMENT_ID ? ' · PROD' : ''}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              appearance="primary"
              icon={<Send16Regular />}
              disabled={!target || !message}
              onClick={() => {
                if (!message) return;
                runOnConnection(target, { kind: 'compose', text: message.body, ...(message.subject ? { subject: message.subject } : {}) });
                onClose();
              }}
            >
              Open in its Composer
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

// ─── The trip from a broker (15A) ───────────────────────────────────────────────────────────

interface TripState {
  tripId: string;
  sentAt: number;
  plan: { eventKey: string; value: string };
  to: string;
}

// What a trip panel holds, kept per subscription while the window lives: leaving Live for the
// counter unmounts the panel, and a trip under way must still be there, with its latency, on return.
const keptTrips = new Map<string, Record<string, unknown>>();

/** A state of the trip panel of one subscription, kept across its unmounts. */
export function useKept<T>(liveId: string, field: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const k = keptTrips.get(liveId);
    return k && field in k ? (k[field] as T) : initial;
  });
  const set = useCallback(
    (v: T) => {
      const k = keptTrips.get(liveId) ?? {};
      k[field] = v;
      keptTrips.set(liveId, k);
      setValue(v);
    },
    [liveId, field],
  );
  return [value, set];
}

/** Trace from a broker: a test message sent to a queue or topic, then the event that carries its value, and the latency. */
export function TripPanel({ sub, connections, onClose }: { sub: LiveSub; connections: SavedConnection[]; onClose: () => void }) {
  const styles = useStyles();
  const { report } = useErrors();
  const brokers = useMemo(() => brokerConnections(connections).filter((c) => c.environment !== PROD_ENVIRONMENT_ID), [connections]);
  const id = sub.liveId;
  const [target, setTarget] = useKept(id, 'target', '');
  // The destinations read, with the connection they were read for: a second select of the same
  // connection (a click calls onOptionSelect twice) never leaves the list "Reading…".
  const [read, setRead] = useState<{ target: string; d: OtherDestinations } | null>(null);
  const destinations = read && read.target === target ? read.d : null;
  const [dest, setDest] = useKept<{ kind: EntityKind; name: string } | null>(id, 'dest', null);
  const [body, setBody] = useKept(id, 'body', '{\n  "orderId": "o-1001",\n  "status": "SHIPPED"\n}');
  const [path, setPath] = useKept(id, 'path', 'orderId');
  const [eventKey, setEventKey] = useKept(id, 'eventKey', '');
  const [confirm, setConfirm] = useKept(id, 'confirm', '');
  const [trip, setTrip] = useKept<TripState | null>(id, 'trip', null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    let live = true;
    electronAPI.gqlBridgeDestinations(target).then(
      (d) => live && setRead({ target, d }),
      (err: unknown) => {
        if (live) setProblem((err as Error).message);
      },
    );
    return () => {
      live = false;
    };
  }, [target]);

  const plan = tripPlan(body, path, eventKey);
  // Events that came while paused count too: the trip watches what arrived, shown or waiting.
  const outcome = trip ? tripOutcome(trip.plan, trip.sentAt, [...sub.events, ...sub.waiting]) : null;
  const send = async (): Promise<void> => {
    if (!dest || 'error' in plan) return;
    setBusy(true);
    setProblem(null);
    try {
      const sent = await electronAPI.gqlTripSend(target, dest.kind, dest.name, body, confirm || undefined);
      setTrip({ tripId: sent.tripId, sentAt: sent.sentAt, plan: { eventKey: plan.eventKey, value: plan.value }, to: dest.name });
    } catch (err) {
      setProblem((err as Error).message);
      report(err, { source: 'graphql', message: 'Couldn’t send the test message' });
    } finally {
      setBusy(false);
    }
  };
  const live = sub.state === 'live' || sub.state === 'connecting' || sub.state === 'reconnecting';

  return (
    <section className={styles.trip} aria-label="Trace from a broker">
      <div className={styles.row}>
        <Flow16Regular />
        <b>Trace from a broker</b>
        <span className={styles.muted}>A test message (marked test: true, never on PROD), then the event of {sub.name} that carries its value.</span>
        <Button size="small" appearance="subtle" icon={<Dismiss12Regular />} aria-label="Close" onClick={onClose} style={{ marginLeft: 'auto' }} />
      </div>
      <div className={styles.tripGrid}>
        <Field label="Connection" size="small">
          <Dropdown size="small" placeholder={brokers.length ? 'A DEV or test connection' : 'No saved broker outside PROD'} value={brokers.find((c) => c.id === target)?.label ?? ''} selectedOptions={[target]} onOptionSelect={(_, d) => {
            const next = d.optionValue ?? '';
            if (next === target) return;
            setDest(null);
            setTarget(next);
          }}>
            {brokers.map((c) => (
              <Option key={c.id} value={c.id}>
                {c.label}
              </Option>
            ))}
          </Dropdown>
        </Field>
        <Field label="Queue or topic" size="small">
          <Dropdown size="small" disabled={!destinations} placeholder={target ? (destinations ? 'Where it goes' : 'Reading…') : '—'} value={dest?.name ?? ''} selectedOptions={dest ? [`${dest.kind}\u0000${dest.name}`] : []} onOptionSelect={(_, d) => {
            const [kind, name] = (d.optionValue ?? '').split('\u0000');
            if (name) setDest({ kind: kind as EntityKind, name });
          }}>
            {(destinations?.groups ?? []).map((g) => (
              <OptionGroup key={g.kind} label={g.label}>
                {g.names.map((n) => (
                  <Option key={`${g.kind}-${n}`} value={`${g.kind}\u0000${n}`} text={n}>
                    {n}
                  </Option>
                ))}
              </OptionGroup>
            ))}
          </Dropdown>
        </Field>
        <Field label="The value the event carries" size="small" hint="Its path in the message">
          <Input size="small" value={path} onChange={(_, d) => setPath(d.value)} />
        </Field>
        <Field label="In the event" size="small" hint="A key at any depth, or a path; empty: the same name">
          <Input size="small" value={eventKey} placeholder={path.split('.').pop()} onChange={(_, d) => setEventKey(d.value)} />
        </Field>
      </div>
      <Field label="The test message (JSON)" size="small" validationState={'error' in plan ? 'error' : 'none'} validationMessage={'error' in plan ? plan.error : `The event whose ${plan.eventKey} is ${plan.value} ends the trip.`}>
        <Textarea size="small" resize="vertical" value={body} onChange={(_, d) => setBody(d.value)} textarea={{ style: { fontFamily: tokens.fontFamilyMonospace, minHeight: '72px' } }} />
      </Field>
      {/* Only where the destination's environment asks to type names: main says so the first time. */}
      {dest && (confirm || problem?.startsWith(`Type ${dest.name}`)) && (
        <Field label={`Type ${dest.name} where its environment asks to confirm`} size="small">
          <Input size="small" value={confirm} onChange={(_, d) => setConfirm(d.value)} />
        </Field>
      )}
      <div className={styles.row}>
        <Button size="small" appearance="primary" icon={<Send16Regular />} disabled={busy || !dest || 'error' in plan || !live} onClick={() => void send()}>
          {trip ? 'Send another' : 'Send a test message'}
        </Button>
        {!live && <span className={styles.muted}>Listen to the subscription first: the event is watched for here.</span>}
        {trip && !outcome && <span className={styles.muted}>Sent {new Date(trip.sentAt).toLocaleTimeString('en-GB')} to {trip.to} · waiting for the event…</span>}
        {trip && outcome && (
          <span className={styles.latency} aria-label={`From the broker to the API: ${outcome.latencyMs} ms`}>
            From the broker to the API
            <FlapCount from={0} to={outcome.latencyMs} expected={outcome.latencyMs} done />
            ms · matched on {trip.plan.eventKey}
          </span>
        )}
      </div>
      {problem && (
        <MessageBar intent="error">
          <MessageBarBody>{problem}</MessageBarBody>
        </MessageBar>
      )}
    </section>
  );
}

// ─── What assistants proposed (17A) ─────────────────────────────────────────────────────────

export function ProposalsBar({ items, onOpen, onDismiss }: { items: GraphqlAssistantItem[]; onOpen: (item: GraphqlAssistantItem) => void; onDismiss: (id: string) => void }) {
  const styles = useStyles();
  if (!items.length) return null;
  return (
    <div className={styles.proposals} aria-label="Proposed by assistants">
      {items.map((p) => (
        <MessageBar key={p.id} intent="info" layout="multiline" icon={<Bot16Regular />}>
          <MessageBarBody>
            <MessageBarTitle>
              {p.kind === 'mutation' ? 'M' : p.kind === 'subscription' ? 'S' : 'Q'} {p.name ?? '(no name)'}
            </MessageBarTitle>
            <Badge appearance="tint" color="brand" size="small">
              Proposed by {p.client}
            </Badge>{' '}
            {new Date(p.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
            {p.why && <div className={styles.why}>“{p.why}”</div>}
            <div className={styles.muted}>Nothing ran: it opens at the counter, and you run it under this API’s rules.</div>
          </MessageBarBody>
          <MessageBarActions>
            <Button size="small" appearance="primary" onClick={() => onOpen(p)}>
              Open at the counter
            </Button>
            <Button size="small" onClick={() => onDismiss(p.id)}>
              Dismiss
            </Button>
          </MessageBarActions>
        </MessageBar>
      ))}
    </div>
  );
}

// ─── Send to the assistant on standby ───────────────────────────────────────────────────────

export function StandbyDialog({ open, api, getQuery, onClose }: { open: boolean; api: GraphqlApi; getQuery: () => string; onClose: () => void }) {
  const styles = useStyles();
  const notify = useNotify();
  const [request, setRequest] = useState('Explore this API and write the three queries I will need most.');
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (): Promise<void> => {
    try {
      const query = getQuery();
      const r = await api.gqlSendToStandby({ request, ...(query.trim() ? { query } : {}) });
      notify.done(`Sent to the assistant on standby (${r.id})`);
      onClose();
    } catch (err) {
      setProblem((err as Error).message);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Send to Claude Code</DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <span className={styles.muted}>The assistant on standby gets your request and the operation at the counter, never an answer of the API. It reads with graphql_schema and graphql_query and puts what it writes at the counter; it never runs a mutation.</span>
              <Field label="Your request">
                <Textarea value={request} onChange={(_, d) => setRequest(d.value)} resize="vertical" />
              </Field>
              {problem && (
                <MessageBar intent="error">
                  <MessageBarBody>{problem}</MessageBarBody>
                </MessageBar>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={!request.trim()} onClick={() => void send()}>
              Send
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
