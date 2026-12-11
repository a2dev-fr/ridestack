// Settings › AI assistants › Assistant on standby (decisions 15A–18A): the one command per
// client, Copy, Open in Windows Terminal (in a chosen folder), Add to Claude Code, the options,
// Claude Code's permission prompts, the queue with Cancel, and Stop standby. Ridestack sends
// requests only from a click (Send to Claude Code in the console's Chart tab); the assistant
// acts on them, or on what the user types in its terminal.
import { useEffect, useState } from 'react';
import {
  Button,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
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
  ArrowRepeatAll16Regular,
  Checkmark16Regular,
  Copy16Regular,
  Dismiss16Regular,
  Folder16Regular,
  Open16Regular,
  Play16Regular,
  Stop16Regular,
  Timer20Regular,
} from '@fluentui/react-icons';
import { MAX_ATTEMPTS, standbyStateText } from '../../../shared/standby';
import type { StandbyAddResult, StandbyClient, StandbyPermission, StandbyRequest, StandbyStatus } from '../../../shared/types';
import { clockTime, useMcpState } from '../../hooks/useMcp';
import { SettingCard, useSettingsStyles } from './parts';

const useStyles = makeStyles({
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '24px',
    padding: '0 10px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  pillWait: { color: tokens.colorPaletteGreenForeground1, backgroundColor: tokens.colorPaletteGreenBackground1 },
  pillWork: { color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  pillWarn: { color: tokens.colorPaletteDarkOrangeForeground1, backgroundColor: tokens.colorPaletteDarkOrangeBackground1 },
  dot: { width: '6px', height: '6px', borderRadius: tokens.borderRadiusCircular, backgroundColor: 'currentColor', flexShrink: 0 },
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
  actions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  mono: { fontFamily: tokens.fontFamilyMonospace, overflowWrap: 'anywhere' },
  folder: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  option: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },
  optionText: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: 0 },
  optionTitle: { fontSize: tokens.fontSizeBase300 },
  muted: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  queue: { margin: 0, padding: 0, listStyleType: 'none', display: 'flex', flexDirection: 'column' },
  row: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    flexWrap: 'wrap',
    padding: '8px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  rowId: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, paddingTop: '1px' },
  rowText: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 240px', minWidth: 0 },
  rowTitle: { fontSize: tokens.fontSizeBase300, overflowWrap: 'anywhere' },
  rowSub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  tag: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  tagWork: { color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  tagGood: { color: tokens.colorPaletteGreenForeground1, backgroundColor: tokens.colorPaletteGreenBackground1 },
  tagBad: { color: tokens.colorPaletteRedForeground1, backgroundColor: tokens.colorPaletteRedBackground1 },
  rowEnd: { display: 'flex', alignItems: 'center', gap: '6px' },
  perm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '10px 12px',
    ...shorthands.border('1px', 'solid', tokens.colorPaletteDarkOrangeBorder1),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  preview: {
    margin: 0,
    maxHeight: '160px',
    overflow: 'auto',
    padding: '6px 8px',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  ok: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteGreenForeground1 },
});

const STATUS_TEXT: Record<StandbyRequest['status'], string> = {
  queued: 'Queued',
  working: 'Working',
  done: 'Done',
  failed: 'Failed',
  declined: 'Declined',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
  expired: 'Expired',
};

function CopyCommand({ text }: { text: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className={styles.snippet}>
      <pre className={styles.code}>{text}</pre>
      <Button
        className={styles.copy}
        size="small"
        icon={copied ? <Checkmark16Regular /> : <Copy16Regular />}
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => undefined)}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

/** The state as a pill: Not started, waiting, on r-41, needs you, Stopped. */
export function StandbyPill({ standby }: { standby: StandbyStatus }) {
  const styles = useStyles();
  const current = standby.queue.find((r) => r.status === 'working');
  const tone =
    standby.state === 'waiting'
      ? styles.pillWait
      : standby.state === 'working'
        ? styles.pillWork
        : standby.state === 'needsYou' || standby.state === 'notTaking'
          ? styles.pillWarn
          : undefined;
  return (
    <span className={mergeClasses(styles.pill, tone)}>
      <span className={styles.dot} aria-hidden="true" />
      {standbyStateText(standby.state, standby.client, current)}
    </span>
  );
}

/** A Claude Code permission prompt: what it asks, shown as text, Allow or Deny. */
export function PermissionCard({ permission, onAnswer }: { permission: StandbyPermission; onAnswer: (allow: boolean) => void }) {
  const styles = useStyles();
  return (
    <div className={styles.perm} role="group" aria-label={`${permission.client} asks for a permission`}>
      <b>
        {permission.client} wants to use {permission.toolName}
        {permission.requestId ? ` · ${permission.requestId}` : ''}
      </b>
      <span>{permission.description}</span>
      {permission.inputPreview && <pre className={styles.preview}>{permission.inputPreview}</pre>}
      <span className={styles.muted}>Asked at {clockTime(permission.at)}, also in its terminal: the first answer wins. Written by the assistant, not by Ridestack.</span>
      <div className={styles.actions}>
        <Button size="small" appearance="primary" onClick={() => onAnswer(true)}>
          Allow
        </Button>
        <Button size="small" onClick={() => onAnswer(false)}>
          Deny
        </Button>
      </div>
    </div>
  );
}

function RequestRow({ r, retriedAs, onCancel, onAgain }: { r: StandbyRequest; retriedAs?: string; onCancel: () => void; onAgain: () => void }) {
  const styles = useStyles();
  const tag =
    r.status === 'working' ? styles.tagWork : r.status === 'done' ? styles.tagGood : r.status === 'failed' || r.status === 'declined' || r.status === 'interrupted' ? styles.tagBad : undefined;
  const last = r.progress.at(-1);
  const sub =
    r.status === 'working'
      ? `${r.client ?? 'The assistant'}${last ? `: ${last}` : ' took it'}${r.cancelAsked ? ' · stops at its next call' : ''}`
      : r.status === 'queued'
        ? r.pushedTo
          ? 'Sent, not taken yet'
          : 'Waits for an assistant on standby'
        : (r.summary ?? '');
  return (
    <li className={styles.row}>
      <span className={styles.rowId}>{r.id}</span>
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{r.title}</span>
        <span className={styles.rowSub}>
          {r.from}
          {r.attempt > 1 ? ` · attempt ${r.attempt} of ${MAX_ATTEMPTS}, after ${r.retryOf}` : ''}
        </span>
        {sub && <span className={styles.rowSub}>{sub}</span>}
        {retriedAs && <span className={styles.rowSub}>Tried again as {retriedAs}.</span>}
      </span>
      <span className={styles.rowEnd}>
        <span className={mergeClasses(styles.tag, tag)}>{r.status === 'working' && r.cancelAsked ? 'Cancelling' : STATUS_TEXT[r.status]}</span>
        {(r.status === 'queued' || (r.status === 'working' && !r.cancelAsked)) && (
          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={onCancel}>
            Cancel
          </Button>
        )}
        {(r.status === 'interrupted' || r.status === 'expired' || r.status === 'failed' || r.status === 'cancelled') && !retriedAs && (
          <Button size="small" appearance="subtle" icon={<ArrowRepeatAll16Regular />} onClick={onAgain}>
            Send again
          </Button>
        )}
      </span>
    </li>
  );
}

/** The tabs, Claude Code first: the only one with push. */
const TABS: { id: StandbyClient; label: string; name: string }[] = [
  { id: 'claudeCode', label: 'Claude Code (push)', name: 'Claude Code' },
  { id: 'codex', label: 'Codex (waiting)', name: 'Codex' },
  { id: 'cursor', label: 'Cursor CLI (waiting)', name: 'Cursor CLI' },
  { id: 'opencode', label: 'OpenCode (waiting)', name: 'OpenCode' },
  { id: 'antigravityCli', label: 'Antigravity CLI (waiting)', name: 'Antigravity CLI' },
];

/** Every client but Claude Code waits: none documents a way for a server to push into its session. */
function waitingIntro(name: string): string {
  return `${name} has no push: it asks Ridestack for the next request every 45 s (wait_for_request) and does nothing else. Each empty answer is a short turn.`;
}

const INTRO: Record<StandbyClient, string> = {
  claudeCode:
    'Claude Code waits in its own terminal, idle, and does nothing until Ridestack sends it a request (Send to Claude Code), or you type in it. Ridestack pushes each request into the open session (Claude Code channels): no polling, no tokens while it waits.',
  codex: waitingIntro('Codex'),
  cursor: waitingIntro('The Cursor CLI (agent)'),
  opencode: waitingIntro('OpenCode'),
  antigravityCli: waitingIntro('Antigravity CLI (agy)'),
};

const STILL_APPROVED = 'Ridestack’s changes still wait for your approval in Ridestack.';

const NOTE: Record<StandbyClient, string> = {
  claudeCode:
    'Research preview: until Ridestack is on Anthropic’s list of channels, Claude Code asks you to confirm this flag at start; on Team and Enterprise plans an admin turns channels on. Ridestack’s tools run without asking in the terminal: their changes still wait for your approval in Ridestack.',
  codex: `The command’s prompt makes Codex call wait_for_request in a loop. ${STILL_APPROVED}`,
  cursor: `Ridestack must be in Cursor’s mcp.json (Connect an assistant › Cursor); --approve-mcps loads its servers without asking. If it asks before each of Ridestack’s tools, allow Mcp(ridestack:*) in permissions.allow of %USERPROFILE%\\.cursor\\cli-config.json. ${STILL_APPROVED}`,
  opencode: `Ridestack must be in OpenCode’s configuration (Connect an assistant › OpenCode); the command is OpenCode V2’s (V1: opencode --prompt). OpenCode asks before Ridestack’s tools unless its permissions allow ridestack_*. ${STILL_APPROVED}`,
  antigravityCli: `Ridestack must be in Antigravity’s mcp_config.json (Connect an assistant › Antigravity CLI). --settings allows Ridestack’s tools, mcp(ridestack/*), for this session only: Ridestack writes that file, nothing of agy’s own settings changes. ${STILL_APPROVED}`,
};

/** Settings › AI assistants › Assistant on standby. */
export function StandbyCard({ disabled }: { disabled: boolean }) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { status, standbyAct, addToClaudeCode } = useMcpState();
  const [client, setClient] = useState<StandbyClient>('claudeCode');
  const [opening, setOpening] = useState(false);
  const [added, setAdded] = useState<StandbyAddResult | null>(null);
  const [adding, setAdding] = useState(false);
  const standby = status?.standby;
  if (!standby) return null;
  const stopped = standby.state === 'stopped';
  const working = standby.queue.find((r) => r.status === 'working');
  const queued = standby.queue.filter((r) => r.status === 'queued').length;
  const done = standby.queue.filter((r) => r.status === 'done').length;

  const open = async (): Promise<void> => {
    setOpening(true);
    try {
      await standbyAct((api) => api.openStandbyTerminal(client));
    } finally {
      setOpening(false);
    }
  };
  const add = async (): Promise<void> => {
    setAdding(true);
    try {
      setAdded(await addToClaudeCode());
    } catch (e) {
      setAdded({ added: false, command: '', message: (e as Error)?.message ?? String(e) });
    } finally {
      setAdding(false);
    }
  };

  return (
    <SettingCard
      icon={<Timer20Regular />}
      title="Assistant on standby"
      description="An assistant started with one command waits, and acts only on a request you send it from Ridestack, or on what you type in its terminal."
      control={<StandbyPill standby={standby} />}
    >
      <TabList size="small" selectedValue={client} onTabSelect={(_, d) => setClient(d.value as StandbyClient)} aria-label="Assistant on standby">
        {TABS.map((t) => (
          <Tab key={t.id} value={t.id}>
            {t.label}
          </Tab>
        ))}
      </TabList>
      <p className={s.hint}>{INTRO[client]}</p>
      <CopyCommand text={standby.commands[client]} />
      <div className={styles.actions}>
        <Button appearance="primary" icon={<Open16Regular />} disabled={disabled || opening} onClick={() => void open()}>
          Open in Windows Terminal
        </Button>
        {client === 'claudeCode' && (
          <Button icon={<Add16Regular />} disabled={disabled || adding} onClick={() => void add()}>
            Add to Claude Code
          </Button>
        )}
        {stopped ? (
          <Button icon={<Play16Regular />} disabled={disabled} onClick={() => void standbyAct((api) => api.startStandby())}>
            Start standby
          </Button>
        ) : (
          <Button icon={<Stop16Regular />} disabled={disabled} onClick={() => void standbyAct((api) => api.stopStandby())}>
            Stop standby
          </Button>
        )}
      </div>
      <span className={styles.folder}>
        <Folder16Regular />
        Opens in {standby.options.folder ? <span className={styles.mono}>{standby.options.folder}</span> : 'your user folder'}
        <Button size="small" appearance="transparent" onClick={() => void standbyAct((api) => api.pickStandbyFolder())}>
          Change…
        </Button>
        {standby.options.folder && (
          <Button size="small" appearance="transparent" onClick={() => void standbyAct((api) => api.setStandbyOptions({ folder: null }))}>
            Use my user folder
          </Button>
        )}
      </span>
      {added &&
        (added.added ? (
          <span className={styles.ok}>
            <Checkmark16Regular />
            {added.message} Start the command above in a new terminal.
          </span>
        ) : (
          <div className={s.stack}>
            <p className={s.error}>{added.message}</p>
            {added.command && <CopyCommand text={added.command} />}
          </div>
        ))}
      {client === 'claudeCode' && !added?.added && (
        <p className={s.hint}>
          Add to Claude Code registers Ridestack once in Claude Code’s user settings, as <span className={styles.mono}>ridestack</span> (an entry of that name is replaced): the command names it.
        </p>
      )}
      <p className={s.hint}>{NOTE[client]}</p>

      {standby.state === 'notTaking' && (
        <MessageBar intent="warning" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>{standby.client ?? 'Claude Code'} is connected, but Ridestack’s requests don’t reach it.</MessageBarTitle>
            It wasn’t started with the command above, or your organization hasn’t turned on channels (Team or Enterprise): ask an admin, or wait instead.
          </MessageBarBody>
          <MessageBarActions>
            <Button size="small" onClick={() => setClient('codex')}>
              Use waiting instead
            </Button>
          </MessageBarActions>
        </MessageBar>
      )}
      {stopped && <p className={s.hint}>Stopped: nothing is sent, and its tools refuse until you start it again. The assistant’s session itself stays open.</p>}

      {standby.permissions.map((p) => (
        <PermissionCard key={p.id} permission={p} onAnswer={(allow) => void standbyAct((api) => api.answerStandbyPermission(p.id, allow))} />
      ))}

      <div className={styles.option}>
        <span className={styles.optionText}>
          <span className={styles.optionTitle}>Approve its permission prompts in Ridestack too</span>
          <span className={styles.muted}>
            {client === 'claudeCode'
              ? 'Claude Code sends its permission prompts to Ridestack as well (channel permission relay): answer here or in the terminal, the first answer wins.'
              : `${TABS.find((t) => t.id === client)?.name ?? 'It'} can’t relay its prompts: answer them in its terminal.`}
          </span>
        </span>
        <Switch
          checked={client === 'claudeCode' && standby.options.relayPermissions}
          disabled={client !== 'claudeCode'}
          aria-label="Approve its permission prompts in Ridestack too"
          onChange={(_, d) => void standbyAct((api) => api.setStandbyOptions({ relayPermissions: d.checked }))}
        />
      </div>
      <div className={styles.option}>
        <span className={styles.optionText}>
          <span className={styles.optionTitle}>One request at a time</span>
          <span className={styles.muted}>The next ones wait in the queue, in order; Cancel takes one out, or stops the running one at the assistant’s next call.</span>
        </span>
        <span className={styles.muted}>always</span>
      </div>
      <div className={styles.option}>
        <span className={styles.optionText}>
          <span className={styles.optionTitle}>Try again when the assistant asks</span>
          <span className={styles.muted}>
            When a failure may pass (a timeout, a busy server) the assistant says so and Ridestack sends the request again, up to {MAX_ATTEMPTS} attempts in all, unless you sent something newer for that connection. A refusal that would come again isn’t retried.
          </span>
        </span>
        <Switch
          checked={standby.options.retryFailed}
          aria-label="Try again when the assistant asks"
          onChange={(_, d) => void standbyAct((api) => api.setStandbyOptions({ retryFailed: d.checked }))}
        />
      </div>
      <div className={styles.option}>
        <span className={styles.optionText}>
          <span className={styles.optionTitle}>End the standby after 30 min without a request</span>
          <span className={styles.muted}>
            {client === 'claudeCode'
              ? 'Not needed with push: an idle Claude Code session costs nothing.'
              : `Each empty wait is a short turn of ${TABS.find((t) => t.id === client)?.name ?? 'the assistant'}.`}
          </span>
        </span>
        <Switch
          checked={client !== 'claudeCode' && standby.options.idleEnd}
          disabled={client === 'claudeCode'}
          aria-label="End the standby after 30 min without a request"
          onChange={(_, d) => void standbyAct((api) => api.setStandbyOptions({ idleEnd: d.checked }))}
        />
      </div>

      <div className={s.stack}>
        <span className={styles.optionTitle}>
          Requests{standby.queue.length > 0 ? <span className={styles.muted}> · {done} done · {queued} queued{working ? ` · ${working.id} running` : ''}</span> : null}
        </span>
        {standby.queue.length === 0 ? (
          <p className={s.hint}>None yet. Send to Claude Code, beside Ask in a console’s Chart tab, sends the first one.</p>
        ) : (
          <ul className={styles.queue} aria-label="Requests sent to the assistant">
            {standby.queue.map((r) => (
              <RequestRow
                key={r.id}
                r={r}
                retriedAs={r.status === 'failed' ? standby.queue.find((x) => x.retryOf === r.id)?.id : undefined}
                onCancel={() => void standbyAct((api) => api.cancelStandbyRequest(r.id))}
                onAgain={() => void standbyAct((api) => api.sendStandbyRequestAgain(r.id))}
              />
            ))}
          </ul>
        )}
      </div>
    </SettingCard>
  );
}
