// A connection's settings for lot ③, nothing secret (kept in its library, on this computer):
// subscriptions (12A: the protocol, their address, where connection_init carries the credential,
// with its masked preview), the trace (21A: the traceparent sent or not, the tool's address
// template) and APQ (13A). And the trusted documents (13A): a manifest picked in main's dialog,
// read again at each opening, its operations opened at the counter, "this API takes only these".
import { useEffect, useState } from 'react';
import {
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
  MessageBarBody,
  Option,
  Switch,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { GraphqlConnectionSettings, GraphqlInitTemplate, GraphqlLivePlan, GraphqlRegistryView, GraphqlTrustedSend, GraphqlTrustedView, SavedConnection } from '../../../shared/types';
import { REGISTRY_NAMES } from '../../../shared/gqlRegistry';
import { DatabaseBehind } from './GraphqlBridges';
import { TRACE_TOOLS, traceTemplateProblem } from '../../../shared/gqlTrace';
import { FORMAT_LABEL, SEND_LABEL } from '../../../shared/gqlPersisted';
import { useErrors } from '../../hooks/useErrors';
import type { GraphqlApi } from './useGraphql';

const useStyles = makeStyles({
  surface: { width: '640px', maxWidth: 'calc(100vw - 48px)' },
  form: { display: 'flex', flexDirection: 'column', gap: '12px' },
  h: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, margin: '8px 0 0' },
  pre: { margin: 0, padding: '8px 10px', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium, whiteSpace: 'pre-wrap', maxHeight: '160px', overflow: 'auto' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  ops: { display: 'flex', flexDirection: 'column', gap: '2px', maxHeight: '300px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: '4px' },
  op: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px', border: 'none', background: 'transparent', textAlign: 'left', cursor: 'pointer', borderRadius: tokens.borderRadiusSmall, ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  kind: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, width: '64px' },
  id: { marginLeft: 'auto', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground4 },
});

const PROTOCOLS: { value: GraphqlConnectionSettings['liveProtocol']; label: string }[] = [
  { value: 'auto', label: 'Auto: graphql-transport-ws or the older one, as the server picks, then graphql-sse' },
  { value: 'graphql-transport-ws', label: 'graphql-transport-ws (graphql-ws)' },
  { value: 'graphql-ws', label: 'subscriptions-transport-ws (Apollo, older)' },
  { value: 'sse', label: 'graphql-sse (server-sent events: passes proxies)' },
];
const TEMPLATES: { value: GraphqlInitTemplate; label: string }[] = [
  { value: 'authorization', label: 'Authorization (payload.Authorization)' },
  { value: 'headers', label: 'headers.Authorization (payload.headers)' },
  { value: 'authToken', label: 'authToken (the token alone)' },
  { value: 'none', label: 'Nothing in connection_init' },
];

export function SettingsDialog({ open, api, onClose, sqlConnections = [], backend }: { open: boolean; api: GraphqlApi; onClose: () => void; sqlConnections?: SavedConnection[]; backend?: string }) {
  const styles = useStyles();
  const { report } = useErrors();
  const [s, setS] = useState<GraphqlConnectionSettings | null>(null);
  const [plan, setPlan] = useState<GraphqlLivePlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void Promise.all([api.gqlSettings(), api.gqlLivePlan()]).then(
      ([settings, p]) => {
        if (!live) return;
        setS(settings);
        setPlan(p);
        setProblem(null);
      },
      (err: unknown) => report(err, { source: 'graphql', message: 'Couldn’t read the settings', toast: { title: 'Couldn’t read the settings' } }),
    );
    return () => {
      live = false;
    };
  }, [open, api, report]);

  const set = (patch: Partial<GraphqlConnectionSettings>): void => setS((x) => (x ? { ...x, ...patch } : x));
  const traceProblem = s?.traceUrl ? traceTemplateProblem(s.traceUrl) : null;

  const save = async (): Promise<void> => {
    if (!s) return;
    try {
      await api.gqlSaveSettings(s);
      onClose();
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Live, trace and persisted queries</DialogTitle>
          <DialogContent>
            {s && (
              <div className={styles.form}>
                <h4 className={styles.h}>Subscriptions</h4>
                <Field label="Protocol">
                  <Dropdown value={PROTOCOLS.find((p) => p.value === s.liveProtocol)?.label} selectedOptions={[s.liveProtocol]} onOptionSelect={(_, d) => set({ liveProtocol: d.optionValue as GraphqlConnectionSettings['liveProtocol'] })}>
                    {PROTOCOLS.map((p) => (
                      <Option key={p.value} value={p.value}>
                        {p.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Field label="Their address" hint={`Empty: the API’s own, ws(s)://. Now: ${plan?.url ?? '…'}`}>
                  <Input value={s.subscriptionUrl ?? ''} placeholder="wss://api.contoso.com/graphql" onChange={(_, d) => set({ subscriptionUrl: d.value })} />
                </Field>
                <Field label="Where connection_init carries the credential" hint="Servers differ. The token is masked here; it never reaches this window.">
                  <Dropdown value={TEMPLATES.find((t) => t.value === s.initTemplate)?.label} selectedOptions={[s.initTemplate]} onOptionSelect={(_, d) => set({ initTemplate: d.optionValue as GraphqlInitTemplate })}>
                    {TEMPLATES.map((t) => (
                      <Option key={t.value} value={t.value}>
                        {t.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                {plan && <pre className={styles.pre}>{plan.initPreview}</pre>}
                <span className={styles.muted}>Saved as it was read: the preview follows the template once saved.</span>
                <h4 className={styles.h}>The trace</h4>
                <Switch checked={s.traceparent} onChange={(_, d) => set({ traceparent: d.checked })} label="Send a W3C traceparent with each request" />
                <Field label="Open the trace in" validationState={traceProblem ? 'error' : 'none'} validationMessage={traceProblem ?? `The tool’s address with {traceId} (and {spanId}), e.g. ${TRACE_TOOLS[0].example}`}>
                  <Input value={s.traceUrl ?? ''} placeholder="http://localhost:16686/trace/{traceId}" onChange={(_, d) => set({ traceUrl: d.value })} />
                </Field>
                <span className={styles.muted}>
                  {TRACE_TOOLS.map((t) => (
                    <Button key={t.id} size="small" appearance="transparent" onClick={() => set({ traceUrl: t.example })}>
                      {t.label}
                    </Button>
                  ))}
                </span>
                <h4 className={styles.h}>A federated gateway</h4>
                <Switch checked={s.gatewayPlan === true} onChange={(_, d) => set({ gatewayPlan: d.checked })} label="Ask the gateway for its plan (Apollo Router, Fusion): a line per subgraph on the map" />
                <span className={styles.muted}>Only where the gateway allows it, usually on DEV: it is sent as Apollo-Expose-Query-Plan and GraphQL-Query-Plan headers.</span>
                <h4 className={styles.h}>Persisted queries</h4>
                <Switch checked={s.persisted !== 'off'} onChange={(_, d) => set({ persisted: d.checked ? 'auto' : 'off' })} label="APQ: the hash first, the text when the server asks for it" />
                <h4 className={styles.h}>The database behind</h4>
                <DatabaseBehind sqlConnections={sqlConnections} value={s.sqlLink} {...(backend ? { backend } : {})} onChange={(v) => setS((x) => { if (!x) return x; const next = { ...x }; if (v) next.sqlLink = v; else delete next.sqlLink; return next; })} />
                {problem && (
                  <MessageBar intent="error">
                    <MessageBarBody>{problem}</MessageBarBody>
                  </MessageBar>
                )}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={!s || !!traceProblem} onClick={() => void save()}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function TrustedDialog({ open, api, onClose, onOpen, registry = null }: { open: boolean; api: GraphqlApi; onClose: () => void; onOpen: (op: { query: string; operationName?: string }) => void; registry?: GraphqlRegistryView | null }) {
  const styles = useStyles();
  const { report } = useErrors();
  const [view, setView] = useState<GraphqlTrustedView | null | undefined>(undefined);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!open) return;
    let live = true;
    api.gqlTrusted().then(
      (v) => live && setView(v),
      (err: unknown) => report(err, { source: 'graphql', message: 'Couldn’t read the trusted documents' }),
    );
    return () => {
      live = false;
    };
  }, [open, api, report]);

  const call = (work: Promise<GraphqlTrustedView | null>, what: string): void => {
    work.then(
      (v) => setView((old) => (v === null && old && what === 'load' ? old : v)),
      (err: unknown) => report(err, { source: 'graphql', message: `Couldn’t ${what} the manifest`, toast: { title: `Couldn’t ${what} the manifest` } }),
    );
  };
  const shownOps = (view?.operations ?? []).filter((o) => !filter.trim() || `${o.name ?? ''} ${o.body}`.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Trusted documents</DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <span className={styles.muted}>An API that takes only registered operations (Apollo, Relay, Hasura) refuses free text. Load its manifest: its operations open at the counter and go by their id; on a connection that takes only them, a text that isn’t one is refused before it goes.</span>
              {view === undefined ? null : view === null ? (
                <span>No manifest for this connection.</span>
              ) : (
                <>
                  <b>
                    {view.file} · {view.format ? FORMAT_LABEL[view.format] : 'unread'} · {view.operations.length.toLocaleString()} operations · read {new Date(view.readAt).toLocaleTimeString()}
                  </b>
                  {view.error && (
                    <MessageBar intent="warning">
                      <MessageBarBody>{view.error}</MessageBarBody>
                    </MessageBar>
                  )}
                  <Switch checked={view.required} onChange={(_, d) => call(api.gqlSetTrusted({ required: d.checked }), 'change')} label="This API takes only these: refuse free text before it goes" />
                  <Field label="How they go">
                    <Dropdown value={SEND_LABEL[view.send]} selectedOptions={[view.send]} onOptionSelect={(_, d) => call(api.gqlSetTrusted({ send: d.optionValue as GraphqlTrustedSend }), 'change')}>
                      {(Object.keys(SEND_LABEL) as GraphqlTrustedSend[]).map((k) => (
                        <Option key={k} value={k}>
                          {SEND_LABEL[k]}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>
                  <Input placeholder="Find an operation" value={filter} onChange={(_, d) => setFilter(d.value)} />
                  <div className={styles.ops} role="list">
                    {shownOps.slice(0, 500).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="listitem"
                        className={styles.op}
                        onClick={() => {
                          onOpen({ query: o.body, ...(o.name ? { operationName: o.name } : {}) });
                          onClose();
                        }}
                        title={o.body}
                      >
                        <span className={styles.kind}>{o.kind ?? '?'}</span>
                        <span>{o.name ?? '(no name)'}</span>
                        <span className={styles.id}>{o.id.length > 16 ? `${o.id.slice(0, 12)}…` : o.id}</span>
                      </button>
                    ))}
                    {!shownOps.length && <span className={styles.muted}>No operation.</span>}
                  </div>
                </>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            {view && (
              <Button appearance="subtle" onClick={() => call(api.gqlSetTrusted({ drop: true }), 'drop')}>
                Forget the manifest
              </Button>
            )}
            {registry && <Button onClick={() => call(api.gqlUseRegistryClients(), 'read')}>{`The clients published in ${REGISTRY_NAMES[registry.kind]}`}</Button>}
            <Button onClick={() => call(api.gqlLoadManifest(), 'load')}>{view ? 'Another manifest…' : 'Load a manifest…'}</Button>
            {view && <Button onClick={() => call(api.gqlTrusted(), 'read')}>Read it again</Button>}
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
