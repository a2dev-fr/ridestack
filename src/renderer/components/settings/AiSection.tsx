import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Select,
  Switch,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  Checkmark16Regular,
  History16Regular,
  LockOpen16Regular,
  Pause16Regular,
  Play16Regular,
  PowerRegular,
  Copy16Regular,
  Dismiss16Regular,
  PlugConnected20Regular,
  ShieldLock20Regular,
  Sparkle20Regular,
  Warning16Regular,
  WindowConsole20Regular,
} from '@fluentui/react-icons';
import {
  MCP_UNTAGGED,
  PROD_ENVIRONMENT_ID,
  type ConnectionEnvironment,
  type McpAccessChoice,
  type McpClientConfig,
  type McpConfigClient,
  type McpStatus,
  type McpTestResult,
  type SavedConnection,
} from '../../../shared/types';
import { clockTime, describeClients, timeLeft, useMcpState } from '../../hooks/useMcp';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { SettingCard, useSettingsStyles } from './parts';
import { EnvironmentsCard, ProductionCard, accessOptions } from './AiPolicies';
import { ActivityCard, ActivityPage, formatTime } from './AiActivity';
import { FEATURE_LOCAL_BROKERS, FEATURE_STANDBY } from '../../../shared/features';
import { StandbyCard } from './AiStandby';

const useStyles = makeStyles({
  state: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  dot: {
    width: '8px',
    height: '8px',
    flexShrink: 0,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralForeground4,
  },
  dotOn: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  clients: { margin: 0, padding: 0, listStyleType: 'none', display: 'flex', flexDirection: 'column', gap: '4px' },
  client: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase200 },
  muted: { color: tokens.colorNeutralForeground3 },
  snippet: { position: 'relative' },
  code: {
    margin: 0,
    padding: '10px 96px 10px 12px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke3),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    userSelect: 'text',
  },
  copy: { position: 'absolute', top: '6px', right: '6px' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  lists: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '16px 32px' },
  listTitle: { margin: '0 0 6px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  list: { margin: 0, padding: 0, listStyleType: 'none', display: 'flex', flexDirection: 'column', gap: '6px' },
  item: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: tokens.fontSizeBase200, '& svg': { flexShrink: 0, marginTop: '1px' } },
  yes: { color: tokens.colorPaletteGreenForeground1 },
  no: { color: tokens.colorPaletteRedForeground1 },
  tableBox: {
    overflowX: 'auto',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
  },
  table: { width: '100%', minWidth: '720px', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: {
    textAlign: 'left',
    padding: '8px 10px',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    whiteSpace: 'nowrap',
  },
  td: {
    padding: '8px 10px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    verticalAlign: 'top',
  },
  time: { whiteSpace: 'nowrap', color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  where: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
  result: { display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' },
  done: { color: tokens.colorPaletteGreenForeground1 },
  locked: { color: tokens.colorPaletteDarkOrangeForeground1 },
  failed: { color: tokens.colorPaletteRedForeground1 },
  detail: { display: 'block', marginTop: '2px', color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  connRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  connLabel: { fontWeight: tokens.fontWeightSemibold },
  endpoint: {
    display: 'block',
    marginTop: '2px',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    overflowWrap: 'anywhere',
  },
  select: { minWidth: '230px' },
  unlocked: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '6px',
    marginTop: '6px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorPaletteDarkOrangeForeground1,
    '& svg': { flexShrink: 0 },
  },
  unlockBtn: { display: 'flex', marginTop: '6px' },
  filters: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  actions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  testResult: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, '& svg': { flexShrink: 0 } },
  testOk: { color: tokens.colorPaletteGreenForeground1 },
  testFail: { color: tokens.colorPaletteRedForeground1 },
  stopBtn: { color: tokens.colorPaletteRedForeground1 },
  added: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteGreenForeground1 },
  warn: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    marginTop: '6px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorPaletteDarkOrangeForeground1,
    '& svg': { flexShrink: 0 },
  },
});

type ClientKind = 'desktop' | 'code' | 'codex' | 'cursor' | 'opencode' | 'antigravity' | 'antigravityCli';

const CLIENTS: { id: ClientKind; label: string }[] = [
  { id: 'desktop', label: 'Claude Desktop' },
  { id: 'code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'antigravityCli', label: 'Antigravity CLI' },
];

/** The tabs whose configuration file Ridestack writes itself (Add to …), and how the assistant then reads it. */
const FILE_CLIENTS: Partial<Record<ClientKind, { client: McpConfigClient; name: string; then: string }>> = {
  desktop: { client: 'claudeDesktop', name: 'Claude Desktop', then: 'Then restart Claude Desktop.' },
  cursor: { client: 'cursor', name: 'Cursor', then: 'Cursor and its CLI (agent) read it: Ridestack shows in Cursor’s Settings › MCP & Integrations.' },
  opencode: { client: 'opencode', name: 'OpenCode', then: 'OpenCode reads it when it starts: start a session that was open again.' },
  antigravity: { client: 'antigravity', name: 'Antigravity', then: 'Antigravity and its CLI (agy) read the same file: refresh Manage MCP Servers.' },
  antigravityCli: { client: 'antigravity', name: 'Antigravity', then: 'Antigravity and its CLI (agy) read the same file: agy mcp list shows it.' },
};

/** A TOML literal string: no escapes, so a Windows path stays as it is. */
function tomlLiteral(value: string): string {
  return value.includes("'") ? JSON.stringify(value) : `'${value}'`;
}

/** What to add to each assistant's configuration: one or two ways, each with where it goes. */
function snippets(kind: ClientKind, command: McpStatus['command']): { where: string; text: string }[] {
  const server = { command: command.path, args: command.args };
  const mcpServers = JSON.stringify({ mcpServers: { ridestack: server } }, null, 2);
  const openCode = JSON.stringify(
    { $schema: 'https://opencode.ai/config.json', mcp: { servers: { ridestack: { type: 'local', command: [command.path, ...command.args] } } } },
    null,
    2,
  );
  // A shell splits on spaces: quote what has any (a data folder like "Ridestack Dev", a user name).
  const quoted = (arg: string): string => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);
  const commandLine = `-- "${command.path}" ${command.args.map(quoted).join(' ')}`;
  switch (kind) {
    case 'desktop':
      return [
        {
          where: 'In Claude Desktop: Settings › Developer › Edit Config. Add this to claude_desktop_config.json, then restart Claude Desktop:',
          text: mcpServers,
        },
      ];
    case 'code':
      return [
        {
          where: 'Run once in a terminal (add --scope user to have it in every project):',
          text: `claude mcp add ridestack ${commandLine}`,
        },
      ];
    case 'codex':
      return [
        { where: 'Run once in a terminal:', text: `codex mcp add ridestack ${commandLine}` },
        {
          where: 'Or add it to %USERPROFILE%\\.codex\\config.toml (the Codex IDE extension reads the same file):',
          text: [
            '[mcp_servers.ridestack]',
            `command = ${tomlLiteral(command.path)}`,
            `args = [${command.args.map((a) => JSON.stringify(a)).join(', ')}]`,
          ].join('\n'),
        },
      ];
    case 'cursor':
      return [
        {
          where: 'Or add this to %USERPROFILE%\\.cursor\\mcp.json (Settings › MCP & Integrations › New MCP Server opens it). The Cursor CLI (agent) reads the same file:',
          text: mcpServers,
        },
      ];
    case 'opencode':
      return [
        { where: 'Or run once in a terminal (OpenCode V2):', text: `opencode mcp add ridestack --global ${commandLine}` },
        {
          where:
            'Or add it to %USERPROFILE%\\.config\\opencode\\opencode.json. OpenCode V1 keeps servers right under "mcp", each with "enabled": true; Add to OpenCode writes the shape your file already uses.',
          text: openCode,
        },
      ];
    case 'antigravity':
      return [
        {
          where:
            'In Antigravity: ⋯ at the top of the agent panel › MCP Servers › Manage MCP Servers › View raw config. Add this to mcp_config.json:',
          text: mcpServers,
        },
      ];
    default:
      // agy reads its MCP servers from that one file, shared with Antigravity (not from a project's .agents folder).
      return [
        { where: 'Run once in a terminal (check it with agy mcp list):', text: `agy mcp add ridestack ${commandLine}` },
        {
          where:
            'Or add it to %USERPROFILE%\\.gemini\\config\\mcp_config.json, the file Antigravity uses too: already done if you added Ridestack there.',
          text: mcpServers,
        },
      ];
  }
}

function CopyButton({ text }: { text: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button
      className={styles.copy}
      size="small"
      icon={copied ? <Checkmark16Regular /> : <Copy16Regular />}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true), () => undefined);
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

/** "Add to <assistant>": where its configuration file is, then Ridestack written in it once confirmed. */
function ClientAdd({ client, name, then }: { client: McpConfigClient; name: string; then: string }) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { clientConfig, addToClient } = useMcpState();
  const [config, setConfig] = useState<McpClientConfig | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    clientConfig(client).then(
      (c) => alive && setConfig(c),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [client, clientConfig]);

  const add = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setConfig(await addToClient(client));
      setAsking(false);
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!config || config.client !== client) return null;
  return (
    <div className={s.stack}>
      {config.added ? (
        <span className={styles.added}>
          <Checkmark16Regular />
          Ridestack is in {name}’s configuration. {then}
        </span>
      ) : (
        <div className={styles.actions}>
          <Button icon={<Add16Regular />} onClick={() => setAsking(true)} disabled={!!config.unreadable}>
            {config.otherCommand ? `Update in ${name}…` : `Add to ${name}…`}
          </Button>
          <span className={s.hint}>{config.unreadable ? `Its configuration can’t be read: ${config.unreadable}` : 'Or copy it by hand: both work.'}</span>
        </div>
      )}
      <Dialog open={asking} onOpenChange={(_, d) => !d.open && setAsking(false)}>
        <DialogSurface style={{ maxWidth: '560px' }}>
          <DialogBody>
            <DialogTitle>{config.otherCommand ? `Update Ridestack in ${name}?` : `Add Ridestack to ${name}?`}</DialogTitle>
            <DialogContent className={s.stack}>
              <p className={s.hint}>
                Ridestack writes its entry, <span className={styles.mono}>ridestack</span>, in{' '}
                <span className={styles.mono}>{config.path}</span>
                {config.exists ? '. The rest of the file stays as it is.' : ', which it creates.'}
              </p>
              {config.otherCommand && <p className={s.hint}>An entry named ridestack is there with another command, or turned off: it is replaced.</p>}
              <p className={s.hint}>{then}</p>
              {error && (
                <p className={s.error} role="alert">
                  {error}
                </p>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setAsking(false)}>Cancel</Button>
              <Button appearance="primary" disabled={busy} onClick={() => void add()}>
                {config.otherCommand ? 'Update' : 'Add'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}

/** Each saved connection with what assistants may do with it: its environment's policy, or its own. */
function ConnectionsCard({
  connections,
  environments,
  onTagConnection,
}: {
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
  onTagConnection: (id: string, environmentId: string) => Promise<void>;
}) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { access, setAccess, status, showUnlock, lock, policies } = useMcpState();
  const readable = connections.filter((c) => !c.unreadable);
  const enabled = !!status?.enabled;
  return (
    <SettingCard
      icon={<PlugConnected20Regular />}
      title="Connections"
      description="Each connection follows its environment unless you choose otherwise here. PROD stays locked until you unlock it for a while, read-only; changes need an environment."
      indent={false}
    >
      {readable.length === 0 ? (
        <p className={s.hint}>No saved connection yet.</p>
      ) : (
        <div className={styles.tableBox}>
          <table className={styles.table} style={{ minWidth: '560px' }}>
            <thead>
              <tr>
                <th className={styles.th}>Connection</th>
                <th className={styles.th}>AI assistants</th>
              </tr>
            </thead>
            <tbody>
              {readable.map((c) => {
                const a = access[c.id];
                const env = environments.find((e) => e.id === c.environment);
                const policy = policies.find((p) => p.id === (c.environment ?? MCP_UNTAGGED));
                const options = accessOptions(c, a, policy, env?.name ?? 'no environment');
                const value = a && options.some(([v]) => v === a.choice) ? a.choice : 'auto';
                return (
                  <tr key={c.id}>
                    <td className={styles.td}>
                      <span className={styles.connRow}>
                        <BrokerLogo broker={c.broker} labelled />
                        <span className={styles.connLabel}>{c.label}</span>
                        {env && <EnvironmentBadge environment={env} />}
                      </span>
                      {c.endpoint && <span className={styles.endpoint}>{c.endpoint}</span>}
                      {a?.reason === 'prodNamespace' && (
                        <span className={styles.warn}>
                          <Warning16Regular />
                          Same namespace or broker as a PROD connection.
                        </span>
                      )}
                      {a?.reason === 'looksProd' && (
                        <span className={styles.warn}>
                          <Warning16Regular />
                          {a.looksProd === 'environment'
                            ? 'Its environment asks to confirm destructive actions.'
                            : 'Its name looks like production.'}
                          <Button
                            size="small"
                            appearance="subtle"
                            onClick={() => void onTagConnection(c.id, PROD_ENVIRONMENT_ID)}
                          >
                            Tag as PROD
                          </Button>
                        </span>
                      )}
                    </td>
                    <td className={styles.td}>
                      <Select
                        className={styles.select}
                        size="small"
                        aria-label={`AI assistants and ${c.label}`}
                        value={value}
                        onChange={(_, d) => void setAccess(c.id, d.value as McpAccessChoice)}
                      >
                        {options.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </Select>
                      {a?.unlocked ? (
                        <span className={styles.unlocked}>
                          <LockOpen16Regular />
                          Unlocked, read-only · {timeLeft(a.unlocked.until)}
                          {a.unlocked.content ? ' · with content' : ' · metadata only'}
                          <Button size="small" appearance="subtle" onClick={() => void lock(c.id)}>
                            Lock now
                          </Button>
                        </span>
                      ) : (
                        a?.access === 'locked' &&
                        enabled && (
                          <Button
                            className={styles.unlockBtn}
                            size="small"
                            icon={<LockOpen16Regular />}
                            onClick={() => showUnlock({ connectionId: c.id })}
                          >
                            Unlock for AI, read-only…
                          </Button>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SettingCard>
  );
}

/** "Test the connection": the relay started as an assistant would, and what answered. */
function TestConnection({ disabled }: { disabled: boolean }) {
  const styles = useStyles();
  const { test } = useMcpState();
  const [result, setResult] = useState<McpTestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await test());
    } catch (e) {
      setResult({ ok: false, message: (e as Error)?.message ?? String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.actions}>
      <Button icon={<PlugConnected20Regular />} disabled={disabled || busy} onClick={() => void run()}>
        {busy ? 'Testing…' : 'Test the connection'}
      </Button>
      {result && (
        <span className={mergeClasses(styles.testResult, result.ok ? styles.testOk : styles.testFail)} role="status">
          {result.ok ? <Checkmark16Regular /> : <Dismiss16Regular />}
          {result.message}
        </span>
      )}
    </div>
  );
}

/** Settings › AI assistants: the MCP server, how to connect an assistant, what it may do, its activity. */
export function AiSection({
  environments,
  connections,
  onTagConnection,
}: {
  environments: ConnectionEnvironment[];
  connections: SavedConnection[];
  onTagConnection: (id: string, environmentId: string) => Promise<void>;
}) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { status, setEnabled, error, pause, stopAll } = useMcpState();
  const [client, setClient] = useState<ClientKind>('desktop');
  const [switching, setSwitching] = useState(false);
  const [view, setView] = useState<'settings' | 'activity'>('settings');
  const paused = status?.pausedUntil !== undefined;

  const enabled = status?.enabled ?? false;
  const listening = !!status?.listening;
  const configs = status ? snippets(client, status.command) : [];
  const fileClient = FILE_CLIENTS[client];

  const toggle = async (on: boolean): Promise<void> => {
    setSwitching(true);
    try {
      await setEnabled(on);
    } finally {
      setSwitching(false);
    }
  };

  if (view === 'activity') return <ActivityPage environments={environments} onBack={() => setView('settings')} />;

  return (
    <div className={s.stack}>
      <SettingCard
        icon={<Sparkle20Regular />}
        title="Let AI assistants use Ridestack"
        description="Runs an MCP server inside Ridestack. It answers only while Ridestack is open, and only to programs of your Windows account on this computer: they must show a key only your account can read."
        control={
          <Switch
            checked={enabled}
            disabled={!status || switching}
            label={enabled ? 'On' : 'Off'}
            labelPosition="before"
            aria-label="Let AI assistants use Ridestack"
            onChange={(_, d) => void toggle(d.checked)}
          />
        }
      >
        <span className={styles.state}>
          <span className={mergeClasses(styles.dot, listening && !paused && styles.dotOn)} aria-hidden="true" />
          {!enabled
            ? 'Off: assistants that try are told to turn this on.'
            : paused
              ? `Paused until ${clockTime(status?.pausedUntil ?? 0)}: assistants stay connected, every request is refused.`
              : listening
                ? `Ready · ${describeClients(status)}`
                : 'Not ready'}
        </span>
        {enabled && (
          <div className={styles.actions}>
            <Button size="small" icon={<History16Regular />} onClick={() => setView('activity')}>
              Activity
            </Button>
            {paused ? (
              <Button size="small" icon={<Play16Regular />} onClick={() => void pause(null)}>
                Resume
              </Button>
            ) : (
              <Button size="small" icon={<Pause16Regular />} onClick={() => void pause(60)}>
                Pause for 1 hour
              </Button>
            )}
          </div>
        )}
        {enabled && listening && status && status.clients.length > 0 && (
          <ul className={styles.clients} aria-label="Connected assistants">
            {status.clients.map((c) => (
              <li key={c.id} className={styles.client}>
                <span className={mergeClasses(styles.dot, c.busy > 0 && styles.dotOn)} aria-hidden="true" />
                <span>{c.name}</span>
                {c.version && <span className={styles.muted}>{c.version}</span>}
                <span className={styles.muted}>
                  · connected {formatTime(c.connectedAt)}
                  {c.lastRequestAt ? ` · last request ${formatTime(c.lastRequestAt)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        {status?.error && (
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>AI assistants can’t reach Ridestack.</MessageBarTitle>
              {status.error}
            </MessageBarBody>
          </MessageBar>
        )}
        {error && <p className={s.error}>{error}</p>}
      </SettingCard>

      <SettingCard
        icon={<WindowConsole20Regular />}
        title="Connect an assistant"
        description="Add Ridestack to your assistant once. The configuration holds a command, never a key or a connection string."
      >
        <TabList
          size="small"
          selectedValue={client}
          onTabSelect={(_, d) => setClient(d.value as ClientKind)}
          aria-label="Assistant"
        >
          {CLIENTS.map((c) => (
            <Tab key={c.id} value={c.id}>
              {c.label}
            </Tab>
          ))}
        </TabList>
        {fileClient && status && !status.commandMissing && <ClientAdd key={fileClient.client} client={fileClient.client} name={fileClient.name} then={fileClient.then} />}
        {configs.map((c) => (
          <div key={c.where} className={s.stack}>
            <p className={s.hint}>{c.where}</p>
            <div className={styles.snippet}>
              <pre className={styles.code}>{c.text}</pre>
              <CopyButton text={c.text} />
            </div>
          </div>
        ))}
        {status?.commandMissing && (
          <MessageBar intent="warning" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>The relay isn’t there yet.</MessageBarTitle>
              This development build expects it at <span className={styles.mono}>{status.command.path}</span>:
              build it with <span className={styles.mono}>npm run relay</span>.
            </MessageBarBody>
          </MessageBar>
        )}
        <p className={s.hint}>
          The command starts a small relay that talks to this Ridestack window. While Ridestack is closed, or this
          is off, the assistant is told to open it: nothing starts in the background.
        </p>
        <TestConnection disabled={!enabled || !listening || !!status?.commandMissing} />
      </SettingCard>

      {FEATURE_STANDBY && enabled && <StandbyCard disabled={!listening || paused} />}

      <EnvironmentsCard environments={environments} />

      <ConnectionsCard connections={connections} environments={environments} onTagConnection={onTagConnection} />

      <ProductionCard />

      <SettingCard
        icon={<ShieldLock20Regular />}
        title="What assistants can do"
        description={
          FEATURE_LOCAL_BROKERS
            ? 'On shared connections, within the access above. Local brokers can also be run and created; emptying one asks you first.'
            : 'On shared connections, within the access above.'
        }
      >
        <div className={styles.lists}>
          <div>
            <p className={styles.listTitle}>Can</p>
            <ul className={styles.list}>
              {[
                'List saved connections, queues, topics and subscriptions with their counts',
                'Read entity settings and subscription rules, export a namespace’s configuration',
                'Peek and search messages and dead-letters: never received, delivery counts don’t change',
                'Count messages by hour or day, group dead-letters by reason',
                'Ask you to unlock a locked connection, read-only and for a while',
                'With Read & change, once you allow it: send, resubmit, move to dead-letter, delete, purge, create or edit entities and rules',
                ...(FEATURE_LOCAL_BROKERS ? ['Start, stop, create and empty local brokers, read their emulator logs'] : []),
              ].map((t) => (
                <li key={t} className={styles.item}>
                  <Checkmark16Regular className={styles.yes} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className={styles.listTitle}>Never</p>
            <ul className={styles.list}>
              {[
                'Read anything of a locked connection you haven’t unlocked, or see one that isn’t shared',
                'Change anything on PROD, on a connection without an environment, or on one unlocked read-only',
                'Change anything without your approval, or beyond what its environment allows',
                'Delete an entity, import a configuration, or touch connections, environments or these settings',
                ...(FEATURE_LOCAL_BROKERS ? ['Delete a local broker, or copy messages into one'] : []),
                FEATURE_LOCAL_BROKERS
                  ? 'See a connection string or a key, but a local broker’s public development key'
                  : 'See a connection string or a key',
                'Work while Ridestack is closed or this is off',
              ].map((t) => (
                <li key={t} className={styles.item}>
                  <Dismiss16Regular className={styles.no} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className={s.hint}>
          Message bodies go to the assistant’s AI provider: production messages are kept out for that reason too.
        </p>
      </SettingCard>

      <ActivityCard onOpen={() => setView('activity')} />

      <SettingCard
        icon={<PowerRegular />}
        title="Stop all AI access"
        description="Locks every connection unlocked for a while, withdraws what waits for you, disconnects the assistants and turns the server off. Also in the AI menu of the title bar."
        control={
          <Button className={styles.stopBtn} disabled={!enabled} onClick={() => void stopAll()}>
            Stop now
          </Button>
        }
      />
    </div>
  );
}
