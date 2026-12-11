// The gate of a GraphQL API (design canvas « Ridestack — Module GraphQL », Portique prototype,
// decisions 5A with Basic, 6A, 23A): paste an address or a request copied from the browser's
// DevTools (cURL, fetch, PowerShell), Ridestack asks the API who it is (the 401 read), the token's
// source is picked (pasted, Basic, Entra ID) with its boarding pass, the checks run, and the
// connection is saved or opened once. Main holds the draft: a token pasted with a cURL goes
// straight there, the window only ever gets its masked form and its pass.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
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
  Radio,
  RadioGroup,
  Spinner,
  Switch,
  Textarea,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  CheckmarkCircle16Filled,
  Delete16Regular,
  DismissCircle16Filled,
  Info16Regular,
  LockClosed16Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import type {
  ConnectionEnvironment,
  ConnectionEnvironmentInput,
  GraphqlAuth,
  GraphqlDraftView,
  GraphqlProbeReport,
  SavedConnection,
  SavedConnectionInput,
} from '../../../shared/types';
import { FEATURE_ENTRA } from '../../../shared/features';
import { summarizeGraphql } from '../../../shared/gqlPaste';
import { electronAPI } from '../../electronApi';
import { useEntra } from '../../hooks/useEntra';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { EnvironmentPicker } from '../EnvironmentPicker';
import { FlapCount } from '../FlapCount';
import { BoardingPassCard } from './GraphqlPass';
import { setPendingOperation } from './pending';

const useStyles = makeStyles({
  surface: { maxWidth: '1000px', width: 'calc(100vw - 48px)' },
  title: { display: 'flex', alignItems: 'center', gap: '10px' },
  steps: { display: 'flex', gap: '4px', marginBottom: '14px', flexWrap: 'wrap' },
  step: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 12px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':disabled': { cursor: 'default', opacity: 0.6 },
  },
  stepOn: { ...shorthands.borderColor(tokens.colorBrandStroke1), color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2, fontWeight: tokens.fontWeightSemibold },
  columns: { display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(300px, 1fr)', gap: '22px', alignItems: 'start', '@media (max-width: 820px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  form: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
  paste: { fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', minHeight: '120px' },
  hint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  found: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px', borderRadius: tokens.borderRadiusLarge, border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2 },
  foundRow: { display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', gap: '8px', fontSize: tokens.fontSizeBase200 },
  foundKey: { color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace, overflowWrap: 'anywhere' },
  sources: { display: 'flex', flexDirection: 'column', gap: '2px' },
  sourceLabel: { display: 'flex', flexDirection: 'column' },
  sourceDesc: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  headers: { display: 'flex', flexDirection: 'column', gap: '6px' },
  headerRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr) auto auto', gap: '6px', alignItems: 'center' },
  checks: { display: 'flex', flexDirection: 'column', gap: '8px' },
  check: { display: 'grid', gridTemplateColumns: '20px 1fr', gap: '2px 8px', alignItems: 'start' },
  checkTitle: { fontWeight: tokens.fontWeightSemibold },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  warn: { color: tokens.colorPaletteMarigoldForeground1 },
  fail: { color: tokens.colorPaletteRedForeground1 },
  counts: { display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'baseline', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  count: { display: 'inline-flex', alignItems: 'baseline', gap: '6px' },
  error: { color: tokens.colorPaletteRedForeground1 },
  saveHint: { marginRight: 'auto', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  kept: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, display: 'flex', flexDirection: 'column', gap: '4px' },
});

type Step = 'paste' | 'token' | 'check' | 'save';
const STEPS: { id: Step; label: string }[] = [
  { id: 'paste', label: 'Address' },
  { id: 'token', label: 'Token' },
  { id: 'check', label: 'Checks' },
  { id: 'save', label: 'Save' },
];

interface HeaderDraft {
  name: string;
  secret: boolean;
  /** A simple header's value, or a secret one's new value (empty: keep the sealed one). */
  value: string;
  mask?: string;
}

interface Props {
  open: boolean;
  /** The connection to edit; null adds one. */
  editing: SavedConnection | null;
  /** What was pasted on the start page (an address, a cURL…). */
  pasted?: string;
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
  onCreateEnvironment: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onClose: () => void;
  onSave: (input: SavedConnectionInput) => Promise<SavedConnection | void>;
  /** Opens a saved connection in a tab (Save and open). */
  onOpenSaved?: (saved: SavedConnection) => void;
  /** Opens the draft once in a tab, without saving it. */
  onOpenDraft?: (draftId: string, name: string) => void;
}

const SOURCE_TEXT: Record<GraphqlAuth, { label: string; desc: string }> = {
  none: { label: 'No token', desc: 'The API is open, or a header below carries the key.' },
  bearer: { label: 'A pasted token', desc: 'A personal access token, or one copied from DevTools. Ridestack can’t renew it.' },
  basic: { label: 'Basic', desc: 'A user and a password, sealed in the Windows keystore.' },
  entra: { label: 'Microsoft Entra ID', desc: 'An account signed in to Ridestack: tokens renewed silently, the browser only on a click.' },
  'oauth-client': { label: 'OAuth 2.0 · client credentials', desc: 'A service’s client ID and secret (or certificate): Ridestack asks the provider for each token, never you.' },
  'oauth-browser': { label: 'OAuth 2.0 · in the browser', desc: 'You sign in at the provider (code and PKCE on this computer); the refresh token is sealed, renewed silently.' },
};

export function GraphqlConnectDialog({ open, editing, pasted, connections, environments, onCreateEnvironment, onClose, onSave, onOpenSaved, onOpenDraft }: Props) {
  const styles = useStyles();
  const entra = useEntra();
  const [step, setStep] = useState<Step>('paste');
  const [pasteText, setPasteText] = useState('');
  const [draft, setDraft] = useState<GraphqlDraftView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [probe, setProbe] = useState<GraphqlProbeReport | null>(null);
  const [probing, setProbing] = useState(false);
  // What the token step edits before it goes to main.
  const [token, setToken] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [accountId, setAccountId] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [scope, setScope] = useState('');
  const [audience, setAudience] = useState('');
  const [headers, setHeaders] = useState<HeaderDraft[]>([]);
  // OAuth 2.0 (5A): the provider and the client; the secret and the certificate go to main, then are forgotten here.
  const [oIssuer, setOIssuer] = useState('');
  const [oTokenUrl, setOTokenUrl] = useState('');
  const [oAuthorizeUrl, setOAuthorizeUrl] = useState('');
  const [oClientId, setOClientId] = useState('');
  const [oSecret, setOSecret] = useState('');
  const [oCert, setOCert] = useState('');
  const [oScope, setOScope] = useState('');
  const [oResource, setOResource] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [label, setLabel] = useState('');
  const [environment, setEnvironment] = useState('none');
  const [pinned, setPinned] = useState(false);
  const draftId = useRef<string | null>(null);

  const adopt = useCallback((view: GraphqlDraftView) => {
    draftId.current = view.draftId;
    setDraft(view);
    setUser(view.user ?? '');
    setAccountId(view.accountId ?? '');
    setTenantId(view.tenantId ?? '');
    setScope(view.scope ?? '');
    setAudience(view.audience ?? '');
    setHeaders(view.headers.map((h) => ({ name: h.name, secret: h.secret, value: h.secret ? '' : (h.value ?? ''), ...(h.mask ? { mask: h.mask } : {}) })));
    if (view.oauth) {
      setOIssuer(view.oauth.issuer ?? '');
      setOTokenUrl(view.oauth.tokenUrl ?? '');
      setOAuthorizeUrl(view.oauth.authorizeUrl ?? '');
      setOClientId(view.oauth.clientId);
      setOScope(view.oauth.scope ?? '');
      setOResource(view.oauth.resource ?? '');
    }
  }, []);

  const read = useCallback(
    async (text: string) => {
      setBusy(true);
      setError(null);
      try {
        const view = await electronAPI.gqlDraft({ paste: text });
        if (draftId.current) void electronAPI.gqlDraftDrop(draftId.current);
        adopt(view);
        // The token is in main now: the box keeps the address only.
        setPasteText(view.url);
        setLabel((l) => l || summarizeGraphql({ broker: 'graphql', url: view.url, auth: 'none' })?.name || '');
        setProbe(null);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [adopt],
  );

  // Each opening starts afresh (reset while rendering, not in an effect).
  const openedFor = open ? `${editing?.id ?? ''}|${pasted ?? ''}` : null;
  const [lastOpenedFor, setLastOpenedFor] = useState<string | null>(null);
  if (openedFor !== lastOpenedFor) {
    setLastOpenedFor(openedFor);
    if (open) {
      setStep('paste');
      setError(null);
      setProbe(null);
      setToken('');
      setPassword('');
      setPinned(false);
      setLabel(editing?.label ?? '');
      setEnvironment(editing?.environment ?? 'none');
      setBusy(!!editing);
      if (!editing && !pasted?.trim()) {
        setDraft(null);
        setPasteText('');
      }
    }
  }

  // Opening: the start page's paste, or the saved connection to edit, read into a draft in main.
  useEffect(() => {
    if (!open) return;
    if (editing) {
      electronAPI.gqlDraft({ savedId: editing.id }).then(
        (view) => {
          adopt(view);
          setPasteText(view.url);
          setBusy(false);
        },
        (e: unknown) => {
          setError((e as Error).message);
          setBusy(false);
        },
      );
    } else if (pasted?.trim()) {
      void Promise.resolve().then(() => read(pasted));
    }
    return () => {
      if (draftId.current) void electronAPI.gqlDraftDrop(draftId.current);
      draftId.current = null;
    };
  }, [open, editing, pasted, adopt, read]);

  /** Sends what the token step holds to main (the token, then forgotten here). */
  const commit = useCallback(
    async (auth?: GraphqlAuth): Promise<GraphqlDraftView | null> => {
      if (!draftId.current || !draft) return null;
      const a = auth ?? draft.auth;
      const account = entra.state?.accounts.find((x) => x.id === accountId);
      const view = await electronAPI.gqlDraftUpdate(draftId.current, {
        ...(pasteText.trim() && pasteText.trim() !== draft.url && /^https?:\/\//i.test(pasteText.trim()) ? { url: pasteText.trim() } : {}),
        auth: a,
        ...(token.trim() ? { token: token.trim() } : {}),
        user,
        ...(password ? { password } : {}),
        accountId,
        tenantId: tenantId || account?.homeTenantId || '',
        username: account?.username ?? '',
        scope,
        audience,
        headers: headers.filter((h) => h.name.trim()).map((h) => ({ name: h.name.trim(), secret: h.secret, ...(h.secret && !h.value ? {} : { value: h.value }) })),
        ...(a === 'oauth-client' || a === 'oauth-browser'
          ? { oauth: { issuer: oIssuer, tokenUrl: oTokenUrl, authorizeUrl: oAuthorizeUrl, clientId: oClientId, scope: oScope, resource: oResource, ...(oSecret ? { clientSecret: oSecret } : {}), ...(oCert.trim() ? { certificate: oCert } : {}) } }
          : {}),
      });
      setToken('');
      setPassword('');
      setOSecret('');
      setOCert('');
      adopt(view);
      return view;
    },
    [draft, pasteText, token, user, password, accountId, tenantId, scope, audience, headers, entra.state, adopt, oIssuer, oTokenUrl, oAuthorizeUrl, oClientId, oSecret, oCert, oScope, oResource],
  );

  // A pasted token updates the boarding pass at once (its claims, its expiry), not only when the field loses the focus.
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });
  useEffect(() => {
    if (!token.trim()) return;
    const t = window.setTimeout(() => void commitRef.current(), 400);
    return () => window.clearTimeout(t);
  }, [token]);

  const runProbe = useCallback(async () => {
    setProbing(true);
    setError(null);
    try {
      await commit();
      if (!draftId.current) return;
      const report = await electronAPI.gqlProbe(draftId.current);
      setProbe(report);
      // The 401 may have given the audience: the pass is drawn again with it.
      if (draftId.current) adopt(await electronAPI.gqlDraftUpdate(draftId.current, {}));
      // What the 401 said fills what's empty.
      if (report.advice?.scope) setScope((s) => s || report.advice!.scope!);
      if (report.advice?.audience) setAudience((v) => v || report.advice!.audience!);
      if (report.advice?.tenant) setTenantId((v) => v || report.advice!.tenant!);
      // A Bearer challenge's authorization_uri names the provider: OAuth's issuer, when it is empty.
      if (report.advice?.authorizationUri && /^https?:\/\//i.test(report.advice.authorizationUri) && report.advice.source !== 'entra') setOIssuer((v) => v || report.advice!.authorizationUri!.replace(/\/(oauth2\/)?(v2\.0\/)?authorize\/?$/i, ''));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProbing(false);
    }
  }, [commit, adopt]);

  const go = async (next: Step): Promise<void> => {
    setError(null);
    try {
      if (draft) await commit();
      if (!draft && next !== 'paste') {
        await read(pasteText);
      }
      setStep(next);
      if ((next === 'token' && !probe) || next === 'check') void runProbe();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pickSource = async (a: GraphqlAuth): Promise<void> => {
    try {
      await commit(a);
      setProbe((p) => (p ? { ...p, steps: p.steps.filter((s) => s.id === 'reach' || s.id === 'probe') } : p));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const oauthSignIn = async (): Promise<void> => {
    setSigningIn(true);
    setError(null);
    try {
      await commit();
      if (!draftId.current) return;
      adopt(await electronAPI.gqlDraftOAuthSignIn(draftId.current));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSigningIn(false);
    }
  };

  const suggested = probe?.advice?.source;
  const pass = draft?.pass ?? probe?.pass;
  const failed = probe?.steps.some((s) => s.state === 'fail') ?? false;
  const shownLabel = label.trim() || (draft ? (summarizeGraphql({ broker: 'graphql', url: draft.url, auth: 'none' })?.name ?? '') : '');
  const sameLabel = useMemo(
    () => (shownLabel ? connections.find((c) => c.id !== editing?.id && c.label.trim().toLowerCase() === shownLabel.toLowerCase()) : undefined),
    [connections, editing, shownLabel],
  );

  const save = async (openAfter: boolean): Promise<void> => {
    if (!draftId.current) return;
    setBusy(true);
    setError(null);
    try {
      await commit();
      const saved = await onSave({
        id: editing?.id,
        label: shownLabel,
        graphqlDraft: draftId.current,
        environment: environment === 'none' ? null : environment,
        ...(pinned ? { pinned: true } : {}),
      });
      onClose();
      if (openAfter && saved) {
        setPendingOperation(saved.id, draft?.operation);
        onOpenSaved?.(saved);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openOnce = async (): Promise<void> => {
    if (!draftId.current || !draft) return;
    try {
      await commit();
      const id = draftId.current;
      // The draft goes with the tab: it isn't dropped when the dialog closes.
      draftId.current = null;
      setPendingOperation('once', draft.operation);
      onOpenDraft?.(id, shownLabel);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const index = STEPS.findIndex((s) => s.id === step);
  const address = draft?.address;

  // ── Step 1: the address ──
  const pasteStep = (
    <div className={styles.columns}>
      <div className={styles.form}>
        <Field label="An address, or a request copied from the browser’s DevTools" hint="Copy as cURL (bash, cmd or PowerShell), Copy as fetch, or Copy as PowerShell. Nothing is sent before you go on.">
          <Textarea
            className={styles.paste}
            value={pasteText}
            disabled={!!editing}
            placeholder="https://api.contoso.com/graphql"
            resize="vertical"
            onChange={(_, d) => setPasteText(d.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              if (text.trim() && !editing) {
                e.preventDefault();
                void read(text);
              }
            }}
          />
        </Field>
        <span className={styles.hint}>
          <LockClosed16Regular /> A token found in a cURL goes straight to the Windows keystore: the window only ever shows it masked.
        </span>
        {!draft && (
          <div>
            <Button appearance="secondary" disabled={!pasteText.trim() || busy} onClick={() => void read(pasteText)}>
              Read it
            </Button>
          </div>
        )}
      </div>
      <div className={styles.found}>
        <strong>What Ridestack found</strong>
        {busy && <Spinner size="tiny" label="Reading…" />}
        {!draft && !busy && <span className={styles.hint}>Paste something on the left.</span>}
        {draft && (
          <>
            <div className={styles.foundRow}>
              <span className={styles.foundKey}>Address</span>
              <span className={styles.mono}>
                {draft.url}
                {address && 'error' in address && <div className={styles.error}>{address.error}</div>}
                {address && !('error' in address) && address.insecure && (
                  <div className={styles.warn}>{address.local ? 'http, on this computer.' : 'http is not encrypted: only for a DEV API.'}</div>
                )}
              </span>
            </div>
            {draft.pass && (
              <div className={styles.foundRow}>
                <span className={styles.foundKey}>Token</span>
                <span className={styles.mono}>Bearer {draft.pass.mask} → moved to the Windows keystore</span>
              </div>
            )}
            {draft.auth === 'basic' && (
              <div className={styles.foundRow}>
                <span className={styles.foundKey}>Basic</span>
                <span>{draft.user} · password sealed</span>
              </div>
            )}
            {draft.headers.length > 0 && (
              <div className={styles.foundRow}>
                <span className={styles.foundKey}>Headers kept</span>
                <span className={styles.mono}>{draft.headers.map((h) => `${h.name}: ${h.secret ? h.mask : h.value}`).join(' · ')}</span>
              </div>
            )}
            {draft.dropped.length > 0 && (
              <div className={styles.foundRow}>
                <span className={styles.foundKey}>Left out</span>
                <span>
                  {draft.dropped.join(', ')}
                  {draft.cookie && <div className={styles.hint}>The browser’s cookie is never kept: Ridestack doesn’t sign in to a website.</div>}
                </span>
              </div>
            )}
            {draft.operation && (
              <div className={styles.foundRow}>
                <span className={styles.foundKey}>Operation</span>
                <span className={styles.mono}>
                  {draft.operation.query.replace(/\s+/g, ' ').slice(0, 120)}
                  {draft.operation.query.length > 120 ? '…' : ''} → opens at the counter once connected
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  // ── Step 2: the token ──
  const accounts = entra.state?.accounts ?? [];
  const tokenStep = draft && (
    <div className={styles.columns}>
      <div className={styles.form}>
        {probe?.advice && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              <strong>The API asked for a token.</strong> POST {'{__typename}'} without one → {probe.advice.status}
              {probe.advice.challenges.length ? ` · WWW-Authenticate: ${probe.advice.challenges.join(', ')}` : ''}
              {probe.advice.source === 'entra' ? ' · Microsoft is the issuer.' : ''}
            </MessageBarBody>
          </MessageBar>
        )}
        {probing && !probe && <Spinner size="tiny" label="Asking the API who it is…" />}
        <Field label="Where the token comes from">
          <RadioGroup value={draft.auth} onChange={(_, d) => void pickSource(d.value as GraphqlAuth)}>
            {(['none', 'bearer', 'basic', ...(FEATURE_ENTRA ? ['entra' as const] : []), 'oauth-client', 'oauth-browser'] as GraphqlAuth[]).map((a) => (
              <Radio
                key={a}
                value={a}
                label={
                  <span className={styles.sourceLabel}>
                    <span>
                      {SOURCE_TEXT[a].label}{' '}
                      {suggested === a && (
                        <Badge appearance="tint" color="brand" size="small">
                          Suggested by the 401
                        </Badge>
                      )}
                    </span>
                    <span className={styles.sourceDesc}>{SOURCE_TEXT[a].desc}</span>
                  </span>
                }
              />
            ))}
          </RadioGroup>
        </Field>
        {draft.auth === 'bearer' && (
          <Field label="Token" hint={draft.pass ? `Kept: ${draft.pass.mask}. Paste another to replace it.` : 'Paste the token alone, without “Bearer”.'}>
            <Input type="password" value={token} onChange={(_, d) => setToken(d.value)} onBlur={() => void commit()} placeholder={draft.pass ? 'Paste a new token to replace it' : 'eyJ0eXAiOi…'} autoComplete="off" />
          </Field>
        )}
        {draft.auth === 'basic' && (
          <div style={{ display: 'flex', gap: '10px' }}>
            <Field label="User" style={{ flex: 1 }}>
              <Input value={user} onChange={(_, d) => setUser(d.value)} autoComplete="off" />
            </Field>
            <Field label="Password" hint={draft.hasPassword ? 'Leave empty to keep the sealed one.' : undefined} style={{ flex: 1 }}>
              <Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} autoComplete="off" />
            </Field>
          </div>
        )}
        {(draft.auth === 'oauth-client' || draft.auth === 'oauth-browser') && (
          <>
            <Field label="Issuer" hint="Ridestack reads its /.well-known/openid-configuration for the endpoints. Or give them below.">
              <Input value={oIssuer} onChange={(_, d) => setOIssuer(d.value)} onBlur={() => void commit()} placeholder="https://login.contoso.com" />
            </Field>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Field label="Token endpoint" hint="When the issuer has no OpenID configuration." style={{ flex: 1 }}>
                <Input value={oTokenUrl} onChange={(_, d) => setOTokenUrl(d.value)} onBlur={() => void commit()} placeholder="https://…/oauth2/token" />
              </Field>
              {draft.auth === 'oauth-browser' && (
                <Field label="Authorization endpoint" style={{ flex: 1 }}>
                  <Input value={oAuthorizeUrl} onChange={(_, d) => setOAuthorizeUrl(d.value)} onBlur={() => void commit()} placeholder="https://…/oauth2/authorize" />
                </Field>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Field label="Client ID" style={{ flex: 1 }}>
                <Input value={oClientId} onChange={(_, d) => setOClientId(d.value)} onBlur={() => void commit()} autoComplete="off" />
              </Field>
              <Field label="Scope" style={{ flex: 1 }}>
                <Input value={oScope} onChange={(_, d) => setOScope(d.value)} onBlur={() => void commit()} placeholder="orders.read orders.write" />
              </Field>
            </div>
            {draft.auth === 'oauth-client' && (
              <>
                <Field label="Client secret" hint={draft.oauth?.hasSecret ? 'Sealed. Leave empty to keep it, or paste another.' : 'Or a certificate below.'}>
                  <Input type="password" value={oSecret} onChange={(_, d) => setOSecret(d.value)} onBlur={() => void commit()} autoComplete="off" />
                </Field>
                <Field label="Or a certificate (PEM: the private key, and the certificate)" hint={draft.oauth?.hasCertificate ? 'Sealed. Paste another to replace it.' : 'Ridestack signs a client assertion with it (RFC 7523); the key never leaves this computer.'}>
                  <Textarea value={oCert} onChange={(_, d) => setOCert(d.value)} onBlur={() => void commit()} placeholder="-----BEGIN PRIVATE KEY-----" resize="vertical" />
                </Field>
              </>
            )}
            <Field label="Resource" hint="RFC 8707, for the providers that want one (often the API’s address). Optional.">
              <Input value={oResource} onChange={(_, d) => setOResource(d.value)} onBlur={() => void commit()} />
            </Field>
            {draft.auth === 'oauth-browser' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <Button appearance="primary" disabled={!oClientId.trim() || (!oIssuer.trim() && !oAuthorizeUrl.trim()) || signingIn} onClick={() => void oauthSignIn()}>
                  {signingIn ? 'Waiting for the browser…' : draft.oauth?.signedIn ? 'Sign in again' : 'Sign in with the browser'}
                </Button>
                <span className={styles.hint}>
                  {draft.oauth?.signedIn
                    ? `Signed in${draft.oauth.signedIn.user ? ` as ${draft.oauth.signedIn.user}` : ''}: the refresh token is sealed.`
                    : 'The provider must allow the redirect address http://127.0.0.1 (any port), as RFC 8252 asks of native apps.'}
                </span>
              </div>
            )}
          </>
        )}
        {draft.auth === 'entra' && (
          <>
            <Field label="Account" hint={accounts.length ? 'Signed in to Ridestack: Ridestack asks Microsoft for the token silently, and renews it.' : 'No account is signed in to Ridestack yet.'}>
              {accounts.length ? (
                <Dropdown
                  value={accounts.find((a) => a.id === accountId)?.username ?? ''}
                  selectedOptions={accountId ? [accountId] : []}
                  placeholder="Pick an account"
                  onOptionSelect={(_, d) => {
                    setAccountId(d.optionValue ?? '');
                    const acc = accounts.find((a) => a.id === d.optionValue);
                    if (acc && !tenantId) setTenantId(acc.homeTenantId);
                  }}
                >
                  {accounts.map((a) => (
                    <Option key={a.id} value={a.id} text={a.username}>
                      {a.username}
                      {a.signInNeeded ? ' · sign in needed' : ''}
                    </Option>
                  ))}
                </Dropdown>
              ) : (
                <Button
                  appearance="primary"
                  onClick={() =>
                    void entra.signIn(undefined, tenantId || undefined).then((acc) => {
                      if (acc) {
                        setAccountId(acc.id);
                        setTenantId((t) => t || acc.homeTenantId);
                      }
                    })
                  }
                >
                  Sign in with Microsoft
                </Button>
              )}
            </Field>
            <Field label="Scope" hint="Read from the 401 (resource_id) when the API says it: api://…/.default.">
              <Input value={scope} onChange={(_, d) => setScope(d.value)} onBlur={() => void commit()} placeholder="api://orders-api/.default" />
            </Field>
            <Field label="Directory">
              <Input value={tenantId} onChange={(_, d) => setTenantId(d.value)} placeholder="contoso.onmicrosoft.com or its ID" />
            </Field>
          </>
        )}
        {draft.auth !== 'none' && (
          <Field label="Audience the API expects" hint="Known, a token for another API is never sent. Read from the 401 when it says it.">
            <Input value={audience} onChange={(_, d) => setAudience(d.value)} onBlur={() => void commit()} placeholder="api://orders-api" />
          </Field>
        )}
        <Field label="Headers sent with every request" hint="Secret ones (x-api-key, Ocp-Apim-Subscription-Key…) are sealed and shown masked.">
          <div className={styles.headers}>
            {headers.map((h, i) => (
              <div key={i} className={styles.headerRow}>
                <Input size="small" value={h.name} placeholder="x-tenant" onChange={(_, d) => setHeaders((list) => list.map((x, j) => (j === i ? { ...x, name: d.value } : x)))} />
                <Input
                  size="small"
                  type={h.secret ? 'password' : 'text'}
                  value={h.value}
                  placeholder={h.secret ? (h.mask ? `${h.mask}: type to replace` : 'its value') : 'its value'}
                  onChange={(_, d) => setHeaders((list) => list.map((x, j) => (j === i ? { ...x, value: d.value } : x)))}
                />
                <Tooltip content="Secret: sealed, never shown again" relationship="label">
                  <Switch checked={h.secret} onChange={(_, d) => setHeaders((list) => list.map((x, j) => (j === i ? { ...x, secret: d.checked } : x)))} />
                </Tooltip>
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Remove" onClick={() => setHeaders((list) => list.filter((_, j) => j !== i))} />
              </div>
            ))}
            <div>
              <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setHeaders((list) => [...list, { name: '', secret: false, value: '' }])}>
                Add a header
              </Button>
            </div>
          </div>
        </Field>
      </div>
      <div className={styles.form}>
        {pass ? (
          <BoardingPassCard pass={pass} gate={address && !('error' in address) ? address.host : draft.url} />
        ) : (
          <div className={styles.found}>
            <strong>Boarding pass</strong>
            <span className={styles.hint}>
              {draft.auth === 'entra'
                ? 'Drawn once Ridestack has the account’s token (the checks read it).'
                : draft.auth === 'basic'
                  ? 'Basic has no token to read: the API checks the password.'
                  : draft.auth === 'none'
                    ? 'No token.'
                    : 'Paste a token to see who it is for and until when.'}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  // ── Step 3: the checks ──
  const checkStep = (
    <div className={styles.columns}>
      <div className={styles.checks}>
        {probing && <Spinner size="tiny" label="Checking the API…" />}
        {probe?.steps.map((s) => (
          <div key={s.id} className={styles.check}>
            {s.state === 'ok' ? (
              <CheckmarkCircle16Filled className={styles.ok} />
            ) : s.state === 'warn' ? (
              <Warning16Filled className={styles.warn} />
            ) : s.state === 'fail' ? (
              <DismissCircle16Filled className={styles.fail} />
            ) : (
              <Info16Regular />
            )}
            <span className={styles.checkTitle}>{s.title}</span>
            <span />
            <span className={styles.hint}>{s.detail}</span>
          </div>
        ))}
        {probe?.signInNeeded && (
          <div>
            <Button appearance="primary" onClick={() => void entra.signIn(probe.signInNeeded?.username, tenantId || undefined).then(() => runProbe())}>
              Sign in
            </Button>
          </div>
        )}
        {probe && !probing && (
          <div>
            <Button appearance="subtle" onClick={() => void runProbe()}>
              Check again
            </Button>
          </div>
        )}
      </div>
      <div className={styles.form}>
        {probe?.counts && (
          <div className={styles.found}>
            <strong>The schema, counted</strong>
            <div className={styles.counts}>
              {(
                [
                  ['types', probe.counts.types],
                  ['queries', probe.counts.queries],
                  ['mutations', probe.counts.mutations],
                  ['subscriptions', probe.counts.subscriptions],
                ] as const
              ).map(([k, n]) => (
                <span key={k} className={styles.count}>
                  <FlapCount from={0} to={n} expected={n} done />
                  {k}
                </span>
              ))}
            </div>
            <span className={styles.hint}>Read with the token on this computer; read again each time the tab opens.</span>
          </div>
        )}
        {pass && <BoardingPassCard pass={pass} gate={address && !('error' in address) ? address.host : ''} compact />}
      </div>
    </div>
  );

  // ── Step 4: save ──
  const saveStep = draft && (
    <div className={styles.columns}>
      <div className={styles.form}>
        <Field label="Label" validationState={sameLabel ? 'warning' : 'none'} validationMessage={sameLabel ? 'Another connection has this name.' : undefined}>
          <Input value={label} placeholder={shownLabel} onChange={(_, d) => setLabel(d.value)} />
        </Field>
        <EnvironmentPicker
          environments={environments}
          value={environment}
          onChange={setEnvironment}
          onCreate={onCreateEnvironment}
          hint="PROD runs queries; mutations follow its rules (Settings › Environments). Read only: queries only."
        />
        {!editing && <Checkbox checked={pinned} onChange={(_, d) => setPinned(!!d.checked)} label="Pin it on the start page" />}
      </div>
      <div className={styles.kept}>
        <strong>What will be kept</strong>
        <span>
          The address, the source of the token ({draft.auth === 'entra' ? 'Entra ID: the account and the scope, nothing secret' : SOURCE_TEXT[draft.auth].label.toLowerCase()}), the headers (secret ones sealed).
        </span>
        <span>Never kept: the token itself when it comes from Entra ID (Ridestack asks again), response bodies, the browser’s cookie.</span>
        <span>Secrets stay in this computer’s keystore.</span>
      </div>
    </div>
  );

  const next: Record<Step, Step | null> = { paste: 'token', token: 'check', check: 'save', save: null };
  const back: Record<Step, Step | null> = { paste: null, token: 'paste', check: 'token', save: 'check' };
  const addressError = !!address && 'error' in address;

  return (
    <Dialog
      open={open}
      onOpenChange={(_, d) => {
        if (!d.open) onClose();
      }}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>
            <span className={styles.title}>
              <BrokerLogo broker="graphql" size={24} />
              {editing ? `Edit ${editing.label}` : 'Open a GraphQL API'}
            </span>
          </DialogTitle>
          <DialogContent>
            <div className={styles.steps} role="tablist" aria-label="Steps">
              {STEPS.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={s.id === step}
                  disabled={!draft && i > 0}
                  className={mergeClasses(styles.step, s.id === step && styles.stepOn)}
                  onClick={() => void go(s.id)}
                >
                  <span>{i + 1}</span>
                  {s.label}
                </button>
              ))}
            </div>
            {step === 'paste' && pasteStep}
            {step === 'token' && tokenStep}
            {step === 'check' && checkStep}
            {step === 'save' && saveStep}
            {error && <p className={styles.error}>{error}</p>}
          </DialogContent>
          <DialogActions>
            <span className={styles.saveHint}>
              {step === 'check' && failed ? 'A check failed: you can still save it and fix it later.' : index === 0 ? 'Nothing is sent before you go on.' : ''}
            </span>
            {back[step] && (
              <Button appearance="secondary" onClick={() => void go(back[step]!)}>
                Back
              </Button>
            )}
            {next[step] ? (
              <Button appearance="primary" disabled={busy || (!draft && !pasteText.trim()) || addressError} onClick={() => void go(next[step]!)}>
                {step === 'paste' ? 'Next: the token' : step === 'token' ? 'Next: check the API' : 'Next: save it'}
              </Button>
            ) : (
              <>
                {!editing && onOpenDraft && (
                  <Button appearance="secondary" disabled={busy || addressError} onClick={() => void openOnce()}>
                    Open without saving
                  </Button>
                )}
                <Button appearance="primary" disabled={busy || addressError || !shownLabel} onClick={() => void save(!editing)}>
                  {editing ? 'Save' : 'Save and open'}
                </Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
