import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  Input,
  Radio,
  RadioGroup,
  Spinner,
  Switch,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise20Regular,
  ArrowUpload20Regular,
  BoxMultiple20Regular,
  CheckmarkCircle16Regular,
  Delete20Regular,
  DeleteDismiss20Regular,
  Desktop20Regular,
  Dismiss16Regular,
  Dismiss20Regular,
  DocumentText20Regular,
  Globe20Regular,
  Key20Regular,
  LockClosed20Regular,
  Play20Regular,
  Search20Regular,
  Settings20Regular,
  ShieldLock20Regular,
  Storage20Regular,
  TableSettings20Regular,
} from '@fluentui/react-icons';
import type { LocalBrokerRight, LocalBrokerSettings as Settings, SavedConnection } from '../../../shared/types';
import { isLocalKeyName, isLocalPort } from '../../../shared/local';
import { useLocalBrokers } from '../../hooks/useLocalBrokers';
import { useOptionalLogger } from '../../hooks/useLogger';
import type { SavedConnectionsState } from '../../hooks/useSavedConnections';
import { SettingCard } from '../settings/parts';
import { ConfirmDialog } from '../ConfirmDialog';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { runningSince } from './localTotals';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  // As Settings: shown in place of the tabs, sections on the left.
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground2 },
  head: { display: 'flex', alignItems: 'center', gap: '24px', padding: '16px 24px 12px', flexShrink: 0 },
  titleBlock: { width: '236px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase600,
    lineHeight: tokens.lineHeightBase600,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  titleSub: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  search: { width: '360px', maxWidth: '45%' },
  spacer: { flex: 1 },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  nav: {
    // As wide as Settings' (SettingsPage.tsx).
    width: '272px',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '4px 12px 16px 24px',
    boxSizing: 'border-box',
    overflowY: 'auto',
  },
  navBtn: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    width: '100%',
    height: '38px',
    padding: '0 12px',
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase300,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
    '& svg': { color: tokens.colorNeutralForeground3 },
  },
  navOn: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundSelected },
    '::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '11px',
      bottom: '11px',
      width: '3px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
    '& svg': { color: tokens.colorCompoundBrandForeground1 },
  },
  saved: {
    marginTop: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '12px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  content: { flex: 1, minWidth: 0, overflowY: 'auto', padding: '4px 32px 32px 12px' },
  inner: { maxWidth: '980px', display: 'flex', flexDirection: 'column', gap: '4px' },
  secTitle: {
    margin: '16px 0 8px',
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    ':first-child': { marginTop: 0 },
  },
  none: { color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  port: { width: '96px' },
  name: { width: '220px' },
  tableBox: { overflowX: 'auto' },
  table: { width: '100%', minWidth: '520px', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: {
    textAlign: 'left',
    padding: '6px 8px',
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightSemibold,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  td: { padding: '6px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'middle' },
  tdEnd: { padding: '6px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, textAlign: 'right', whiteSpace: 'nowrap' },
  addRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' },
  sub: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 16px',
    padding: '10px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  subText: { flex: '1 1 260px', display: 'flex', flexDirection: 'column' },
  hint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  danger: { color: tokens.colorPaletteRedForeground1 },
  error: { margin: '8px 0 0', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

type SectionId = 'general' | 'keys' | 'network' | 'data' | 'advanced';

const SECTIONS: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: 'general', label: 'General', icon: <Settings20Regular /> },
  { id: 'keys', label: 'Access keys', icon: <Key20Regular /> },
  { id: 'network', label: 'Network', icon: <Globe20Regular /> },
  { id: 'data', label: 'Data', icon: <Storage20Regular /> },
  { id: 'advanced', label: 'Advanced', icon: <TableSettings20Regular /> },
];

/** The words "Find a setting" looks for, per card. */
const CARD_WORDS: Record<string, string> = {
  name: 'name port connection string address',
  quit: 'close quit stop keep running background lifecycle',
  start: 'start ridestack launch startup',
  keys: 'keys access policies send listen manage rights connection string sas',
  checkKeys: 'refuse wrong keys auth sas authentication',
  network: 'network docker firewall lan host who can connect 127.0.0.1',
  tls: 'tls ssl amqps https wss certificate encrypted',
  data: 'data folder disk empty messages copy again export definition file',
  delete: 'delete remove',
  autoCreate: 'create unknown queue auto first use typo',
  emulator: 'emulator log version',
};

const RIGHTS: LocalBrokerRight[] = ['Send', 'Listen', 'Manage'];

interface Props {
  connection: SavedConnection;
  saved: SavedConnectionsState;
  onClose: () => void;
  onExport: (c: SavedConnection) => void;
}

/**
 * A local broker's settings, as a page like Settings (in place of the tabs):
 * name and port, lifecycle, keys, network, data, emulator. Saved as you go.
 */
export function LocalBrokerSettings({ connection: c, saved, onClose, onExport }: Props) {
  const styles = useStyles();
  const local = useLocalBrokers();
  const { log } = useOptionalLogger();
  const [label, setLabel] = useState(c.label);
  const [port, setPort] = useState(String(c.local?.port ?? ''));
  const [keyName, setKeyName] = useState('');
  const [keyRights, setKeyRights] = useState<LocalBrokerRight[]>(['Send']);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'empty' | 'recopy' | 'delete' | null>(null);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<SectionId>('general');
  const contentRef = useRef<HTMLDivElement>(null);
  const picked = useRef<SectionId | null>(null);

  // Esc leaves the page (it first clears a search), as in Settings.
  const latest = useRef({ query, onClose });
  latest.current = { query, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      if (latest.current.query) setQuery('');
      else latest.current.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const info = c.local;
  if (!info) return null;
  const status = local.status(c.id);
  const running = status.state === 'running';
  const source = info.source;
  // What Empty deletes, as last counted by a tab on it.
  const held = info.counts?.messages;

  const run = async (what: string, call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(what);
    setError(null);
    try {
      await call();
      await saved.refresh();
      return true;
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // A running broker restarts with what it reads at start (port, keys, network…), and
  // the tabs on it connect again once it runs (App, through onStarted).
  const update = (patch: Partial<Settings>, what = 'settings'): void => {
    void run(what, () => electronAPI.updateLocalBroker(c.id, patch));
  };

  const commitLabel = (): void => {
    const next = label.trim();
    if (!next || next === c.label) {
      setLabel(c.label);
      return;
    }
    void run('label', () => saved.save({ id: c.id, label: next }));
  };

  const commitPort = (): void => {
    const next = Number(port);
    if (!isLocalPort(next)) {
      setPort(String(info.port));
      setError('Pick a port between 1024 and 55535.');
      return;
    }
    if (next !== info.port) update({ port: next }, 'port');
  };

  const addKey = (): void => {
    const name = keyName.trim();
    void run('key', () => electronAPI.addLocalKey(c.id, name, keyRights)).then((ok) => {
      if (ok) {
        setKeyName('');
        log({ level: 'success', source: 'local', message: `Added the key ${name} to ${c.label}` });
      }
    });
  };

  const switchControl = (checked: boolean, name: string, onChange: (v: boolean) => void): ReactNode => (
    <Switch
      checked={checked}
      label={checked ? 'On' : 'Off'}
      labelPosition="before"
      aria-label={name}
      disabled={busy !== null}
      onChange={(_, d) => onChange(d.checked)}
    />
  );

  const needle = query.trim().toLowerCase();
  const shows = (card: string, title: string): boolean =>
    !needle || `${title} ${CARD_WORDS[card] ?? ''}`.toLowerCase().includes(needle);

  const go = (id: SectionId): void => {
    setSection(id);
    setQuery('');
    picked.current = id;
    requestAnimationFrame(() => contentRef.current?.querySelector(`#local-${id}`)?.scrollIntoView({ block: 'start' }));
  };

  // The section in view lights up in the menu. At the bottom of the page the
  // last sections can't reach the top: the one picked in the menu stays lit.
  const onScroll = (): void => {
    const box = contentRef.current;
    if (!box || needle) return;
    const rect = box.getBoundingClientRect();
    let current: SectionId = 'general';
    for (const x of SECTIONS) {
      const head = box.querySelector(`#local-${x.id}`);
      if (head && head.getBoundingClientRect().top - rect.top <= 24) current = x.id;
    }
    const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    const pickedHead = picked.current ? box.querySelector(`#local-${picked.current}`) : null;
    const pickedTop = pickedHead ? pickedHead.getBoundingClientRect().top : NaN;
    if (atBottom && picked.current && pickedTop >= rect.top && pickedTop < rect.bottom) current = picked.current;
    else picked.current = null;
    setSection(current);
  };

  const cards: Record<SectionId, { key: string; title: string; node: ReactNode }[]> = {
    general: [
      {
        key: 'name',
        title: 'Name and port',
        node: (
          <SettingCard
            icon={<Desktop20Regular />}
            title="Name and port"
            description="Your apps use the port in their connection string. Changing it restarts the emulator; open tabs connect again."
            control={
              <>
                <Input
                  className={styles.name}
                  aria-label="Name"
                  value={label}
                  onChange={(_, d) => setLabel(d.value)}
                  onBlur={commitLabel}
                  onKeyDown={(e) => e.key === 'Enter' && commitLabel()}
                />
                <Input
                  className={mergeClasses(styles.port, styles.mono)}
                  aria-label="Port"
                  value={port}
                  onChange={(_, d) => setPort(d.value.replace(/\D/g, '').slice(0, 5))}
                  onBlur={commitPort}
                  onKeyDown={(e) => e.key === 'Enter' && commitPort()}
                />
              </>
            }
          />
        ),
      },
      {
        key: 'quit',
        title: 'When Ridestack closes',
        node: (
          <SettingCard icon={<Play20Regular />} title="When Ridestack closes" description="Messages and entities are kept on disk either way.">
            <RadioGroup value={info.onQuit} onChange={(_, d) => update({ onQuit: d.value === 'keep' ? 'keep' : 'stop' })}>
              <Radio value="stop" label="Stop the emulator: nothing keeps running once Ridestack is closed" />
              <Radio value="keep" label="Keep it running: your apps keep their namespace, Ridestack finds it again at its next start" />
            </RadioGroup>
          </SettingCard>
        ),
      },
      {
        key: 'start',
        title: 'Start when Ridestack starts',
        node: (
          <SettingCard
            icon={<Play20Regular />}
            title="Start when Ridestack starts"
            description="Otherwise it starts the first time you connect."
            control={switchControl(info.startWithApp, 'Start when Ridestack starts', (v) => update({ startWithApp: v }))}
          />
        ),
      },
    ],
    keys: [
      {
        key: 'keys',
        title: 'Keys',
        node: (
          <SettingCard
            icon={<Key20Regular />}
            title="Keys"
            description="Give each app the rights it will have in Azure, to catch a missing Send or Listen right before deploying. Adding or removing one restarts the emulator."
          >
            <div className={styles.tableBox}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.th}>Name</th>
                    <th className={styles.th}>Rights</th>
                    <th className={styles.th}>Key</th>
                    <th className={styles.th} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {info.keys.map((k) => (
                    <tr key={k.name}>
                      <td className={styles.td}>{k.name}</td>
                      <td className={styles.td}>{k.rights.join(', ')}</td>
                      <td className={mergeClasses(styles.td, styles.mono)}>{k.builtIn ? 'SAS_KEY_VALUE (public)' : '••••••••••••'}</td>
                      <td className={styles.tdEnd}>
                        <Button
                          size="small"
                          appearance="transparent"
                          onClick={() => void local.copyConnectionString(c.id, c.label, k.builtIn ? undefined : k.name)}
                        >
                          Copy connection string
                        </Button>
                        {!k.builtIn && (
                          <Tooltip content={`Delete the key ${k.name}`} relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<Delete20Regular />}
                              disabled={busy !== null}
                              onClick={() => void run('key', () => electronAPI.removeLocalKey(c.id, k.name))}
                            />
                          </Tooltip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={styles.addRow}>
              <Input placeholder="Key name, e.g. orders-api" aria-label="New key name" value={keyName} onChange={(_, d) => setKeyName(d.value)} />
              {RIGHTS.map((r) => (
                <Checkbox
                  key={r}
                  label={r}
                  checked={keyRights.includes(r)}
                  onChange={(_, d) => setKeyRights((prev) => (d.checked ? [...prev, r] : prev.filter((x) => x !== r)))}
                />
              ))}
              <Button disabled={!isLocalKeyName(keyName.trim()) || keyRights.length === 0 || busy !== null} onClick={addKey}>
                Add a key
              </Button>
            </div>
            <span className={styles.hint}>Added keys are random and stored encrypted, like your connection strings.</span>
          </SettingCard>
        ),
      },
      {
        key: 'checkKeys',
        title: 'Refuse wrong keys',
        node: (
          <SettingCard
            icon={<LockClosed20Regular />}
            title="Refuse wrong keys"
            description="As Azure does. Off: any key is accepted, handy for a quick test."
            control={switchControl(info.checkKeys, 'Refuse wrong keys', (v) => update({ checkKeys: v }))}
          />
        ),
      },
    ],
    network: [
      {
        key: 'network',
        title: 'Who can connect',
        node: (
          <SettingCard icon={<Globe20Regular />} title="Who can connect" description="Apps running in Docker need the second choice.">
            <RadioGroup value={info.network} onChange={(_, d) => update({ network: d.value === 'all' ? 'all' : 'local' })}>
              <Radio value="local" label="This computer only: listens on 127.0.0.1, no firewall prompt" />
              <Radio
                value="all"
                label={`Docker containers and other computers: Windows asks to allow it through the firewall. From a container: host.docker.internal:${info.port}`}
              />
            </RadioGroup>
          </SettingCard>
        ),
      },
      {
        key: 'tls',
        title: 'Encrypted connections (TLS)',
        node: (
          <SettingCard
            icon={<ShieldLock20Regular />}
            title="Encrypted connections (TLS)"
            description={`AMQPS, HTTPS and WSS on port ${info.tlsPort}, for apps that refuse plain AMQP. A certificate for localhost (tls-cert.pem) is created in the data folder: trust it in your app.`}
            control={switchControl(info.tls, 'Encrypted connections', (v) => update({ tls: v }))}
          />
        ),
      },
    ],
    data: [
      {
        key: 'data',
        title: 'Stored on this computer',
        node: (
          <SettingCard
            icon={<Storage20Regular />}
            title="Stored on this computer"
            description={<span className={styles.mono}>{info.dataDir}</span>}
            control={<Button onClick={() => void electronAPI.openLocalFolder(c.id)}>Open folder</Button>}
          >
            <div className={styles.sub}>
              <span className={styles.subText}>
                <span>Empty all messages</span>
                <span className={styles.hint}>Keeps queues, topics, subscriptions and rules.</span>
              </span>
              <Button icon={<DeleteDismiss20Regular />} disabled={busy !== null} onClick={() => setConfirm('empty')}>
                Empty…
              </Button>
            </div>
            {source.kind === 'copy' && (
              <div className={styles.sub}>
                <span className={styles.subText}>
                  <span>Copy {source.label} again</span>
                  <span className={styles.hint}>Brings in what changed there since {new Date(source.at).toLocaleString()}. Messages are deleted.</span>
                </span>
                <Button icon={<ArrowClockwise20Regular />} disabled={busy !== null} onClick={() => setConfirm('recopy')}>
                  Copy again…
                </Button>
              </div>
            )}
            <div className={styles.sub}>
              <span className={styles.subText}>
                <span>Export configuration</span>
                <span className={styles.hint}>
                  The definition file: queues, topics, subscriptions and rules, without messages or keys. Commit it next to your code.
                </span>
              </span>
              <Button icon={<ArrowUpload20Regular />} onClick={() => onExport(c)}>
                Export…
              </Button>
            </div>
          </SettingCard>
        ),
      },
      {
        key: 'delete',
        title: 'Delete this local broker',
        node: (
          <SettingCard
            icon={<Delete20Regular className={styles.danger} />}
            title="Delete this local broker"
            description="Stops the emulator and deletes its folder. The connection it was copied from is not touched."
            control={
              <Button className={styles.danger} onClick={() => setConfirm('delete')}>
                Delete…
              </Button>
            }
          />
        ),
      },
    ],
    advanced: [
      {
        key: 'autoCreate',
        title: 'Create a queue when an app uses an unknown name',
        node: (
          <SettingCard
            icon={<BoxMultiple20Regular />}
            title="Create a queue when an app uses an unknown name"
            description="Azure would refuse it: leave off to catch a typo in a queue name."
            control={switchControl(info.autoCreate, 'Create unknown queues', (v) => update({ autoCreate: v }))}
          />
        ),
      },
      {
        key: 'emulator',
        title: 'Emulator',
        node: (
          <SettingCard
            icon={<DocumentText20Regular />}
            title="Emulator"
            description={`Ridestack emulator ${local.emulator?.version ?? ''} · ${
              running && status.since ? `running since ${runningSince(status.since)}` : status.state
            } · log of the last start`}
            control={<Button onClick={() => local.openLog(c.id)}>Show the log</Button>}
          />
        ),
      },
    ],
  };

  const visible = SECTIONS.map((x) => ({ ...x, cards: cards[x.id].filter((card) => shows(card.key, card.title)) })).filter(
    (x) => x.cards.length > 0,
  );

  return (
    <div className={styles.root} role="region" aria-label={`Settings of ${c.label}`}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title} title={c.label}>
            {c.label}
          </h1>
          <span className={styles.titleSub}>
            <BrokerLogo broker="servicebus" size={16} />
            Local broker · Azure Service Bus
            {busy && <Spinner size="extra-tiny" />}
          </span>
        </div>
        <Input
          className={styles.search}
          placeholder="Find a setting"
          aria-label="Find a setting"
          value={query}
          onChange={(_, d) => setQuery(d.value)}
          contentBefore={<Search20Regular />}
          contentAfter={
            query ? (
              <Button size="small" appearance="transparent" icon={<Dismiss16Regular />} aria-label="Clear the search" onClick={() => setQuery('')} />
            ) : undefined
          }
        />
        <span className={styles.spacer} />
        <Tooltip content="Close (Esc)" relationship="description">
          <Button appearance="subtle" aria-label="Close the settings" icon={<Dismiss20Regular />} onClick={onClose} />
        </Tooltip>
      </div>
      <div className={styles.body}>
        <nav className={styles.nav} aria-label="Settings sections">
          {SECTIONS.map((x) => (
            <button
              key={x.id}
              type="button"
              className={mergeClasses(styles.navBtn, !needle && section === x.id && styles.navOn)}
              aria-current={!needle && section === x.id ? 'page' : undefined}
              onClick={() => go(x.id)}
            >
              {x.icon}
              {x.label}
            </button>
          ))}
          <p className={styles.saved}>
            <CheckmarkCircle16Regular />
            Changes are saved as you go
          </p>
        </nav>
        <div className={styles.content} ref={contentRef} onScroll={onScroll}>
          <div className={styles.inner}>
            {visible.map((x) => (
              <section key={x.id} aria-labelledby={`local-${x.id}`} style={{ display: 'contents' }}>
                <h2 id={`local-${x.id}`} className={styles.secTitle}>
                  {x.label}
                </h2>
                {x.cards.map((card) => (
                  <div key={card.key}>{card.node}</div>
                ))}
              </section>
            ))}
            {visible.length === 0 && <p className={styles.none}>Nothing found. Try “port”, “keys”, “docker” or “log”.</p>}
            {error && <p className={styles.error}>{error}</p>}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirm === 'empty' || confirm === 'recopy'}
        title={confirm === 'recopy' ? `Copy ${source.kind === 'copy' ? source.label : ''} again?` : `Empty ${c.label}?`}
        confirmLabel={confirm === 'recopy' ? 'Copy again' : 'Empty'}
        confirmIcon={confirm === 'recopy' ? <ArrowClockwise20Regular /> : <DeleteDismiss20Regular />}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const action = confirm === 'recopy' ? 'recopy' : 'empty';
          setConfirm(null);
          setBusy(action);
          await local.act(c.id, c.label, action);
          await saved.refresh();
          setBusy(null);
        }}
      >
        {confirm === 'recopy'
          ? 'The emulator restarts with the current queues, topics, subscriptions and rules of the copied connection. Every message here is deleted, and none is copied again.'
          : `The emulator restarts with the same queues, topics, subscriptions and rules, and no message${held !== undefined ? `: ${held.toLocaleString('en-US')} ${held === 1 ? 'message is' : 'messages are'} deleted (when last counted)` : ''}.`}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        title={`Delete ${c.label}?`}
        confirmLabel="Delete"
        confirmIcon={<Delete20Regular />}
        onCancel={() => setConfirm(null)}
        secondaryAction={
          <Button appearance="subtle" icon={<ArrowUpload20Regular />} onClick={() => onExport(c)}>
            Export configuration…
          </Button>
        }
        onConfirm={async () => {
          await saved.remove(c.id);
          setConfirm(null);
          onClose();
        }}
      >
        The emulator stops and its folder is deleted from this computer, messages included.
        {source.kind === 'copy' ? ` ${source.label} is not touched.` : ''} To keep the structure, export the configuration first.
      </ConfirmDialog>
    </div>
  );
}
