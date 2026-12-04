import { Checkbox, Switch, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  Cloud20Regular,
  Lightbulb20Regular,
  PersonKey20Regular,
  PersonFeedback20Regular,
  Receipt20Regular,
  Layer20Regular,
  Keyboard20Regular,
  TextChangeCase20Regular,
  Location20Regular,
  PanelLeftContract20Regular,
  Sparkle20Regular,
  Star20Regular,
  Desktop20Regular,
  WindowWrench20Regular,
} from '@fluentui/react-icons';
import { CLASSIC_UI, FULL_UI, type UiSettings } from '../../hooks/useSettings';
import { SettingCard, Tile, useMiniStyles, useSettingsStyles } from './parts';
import { FEATURE_AI, FEATURE_ENTRA, FEATURE_LOCAL_BROKERS } from '../../../shared/features';

type FlagGroup = 'tabs' | 'toolbar' | 'detail' | 'sidebar' | 'topBar' | 'columns';
export type ZoneId = 'top' | 'side' | 'tabs' | 'toolbar' | 'list' | 'panel';

export interface Flag {
  group: FlagGroup;
  key: string;
  label: string;
  desc?: string;
  /** More words "Find a setting" knows it by. */
  words?: string;
}

/** The parts of the window, and the elements each one can show. */
export const ZONES: { id: ZoneId; label: string; desc: string; columns?: boolean; flags: Flag[] }[] = [
  {
    id: 'top',
    label: 'Command bar',
    desc: 'The bar of commands under the title',
    flags: [
      { group: 'topBar', key: 'newMessage', label: 'New message', desc: 'The button to write and send a message.' },
      { group: 'topBar', key: 'openFile', label: 'Open a message file', desc: 'Send one message, or a batch, saved as JSON.' },
      { group: 'topBar', key: 'namespaceTools', label: 'Namespace menu', desc: 'The connection menu (Namespace, Broker): overview, new entities, export or import of the configuration, disconnect.' },
    ],
  },
  {
    id: 'side',
    label: 'Entity list',
    desc: 'Queues and topics on the left',
    flags: [
      {
        group: 'sidebar',
        key: 'counts',
        label: 'Message counts',
        desc: 'Pending, dead-letter and transfer dead-letter (Service Bus) numbers next to each entity.',
      },
      { group: 'sidebar', key: 'scheduledCount', label: 'Scheduled count', desc: 'Messages planned for later, in a column of their own.' },
    ],
  },
  {
    id: 'tabs',
    label: 'Tabs',
    desc: 'Tabs above the messages of an entity',
    flags: [
      { group: 'tabs', key: 'deadLetter', label: 'Dead-letter', desc: 'Messages that could not be delivered.' },
      {
        group: 'tabs',
        key: 'transferDeadLetter',
        label: 'Transfer dead-letter',
        desc: 'Service Bus: messages the entity could not forward.',
        words: 'transfer dead-letter transferred dead letters tdlq forward forwarding',
      },
      { group: 'tabs', key: 'timeline', label: 'Activity', desc: 'Messages enqueued per hour.' },
      { group: 'tabs', key: 'rules', label: 'Rules', desc: 'Filters of a subscription.' },
      { group: 'tabs', key: 'properties', label: 'Properties', desc: 'Settings of the queue or subscription.' },
    ],
  },
  {
    id: 'toolbar',
    label: 'Toolbar',
    desc: 'Tools above the message list',
    flags: [
      { group: 'toolbar', key: 'search', label: 'Search', desc: 'Find messages by ID, label or body.' },
      { group: 'toolbar', key: 'dateFilter', label: 'Date filter', desc: 'Show the messages of a period. A purge can reuse it.' },
      { group: 'toolbar', key: 'live', label: 'Live', desc: 'Follow new messages as they arrive.' },
      { group: 'toolbar', key: 'loadAll', label: 'Load all', desc: 'Read every message instead of page by page.' },
      { group: 'toolbar', key: 'refresh', label: 'Refresh', desc: 'Read the list again.' },
      { group: 'toolbar', key: 'purge', label: 'Purge', desc: 'Delete messages in bulk, from the Purge menu.' },
      { group: 'toolbar', key: 'export', label: 'Export', desc: 'Save messages to a JSON file.' },
      {
        group: 'toolbar',
        key: 'quickSend',
        label: 'Quick send',
        desc: 'Under the list: type a body, Ctrl Enter sends it to the entity open.',
        words: 'quick send message compose bar chat ctrl enter',
      },
    ],
  },
  {
    id: 'list',
    label: 'Columns',
    desc: 'Columns of the message list',
    columns: true,
    flags: [
      { group: 'columns', key: 'seq', label: '#' },
      { group: 'columns', key: 'subject', label: 'Label' },
      { group: 'columns', key: 'enqueued', label: 'Enqueued' },
      { group: 'columns', key: 'deliveryCount', label: 'Deliveries' },
      { group: 'columns', key: 'state', label: 'State' },
      { group: 'columns', key: 'deadLetterReason', label: 'Dead-letter reason' },
      { group: 'columns', key: 'messageId', label: 'Message ID' },
      { group: 'columns', key: 'correlationId', label: 'Correlation ID' },
      { group: 'columns', key: 'sessionId', label: 'Session ID' },
      { group: 'columns', key: 'contentType', label: 'Content type' },
      { group: 'columns', key: 'expiresAt', label: 'Expires' },
    ],
  },
  {
    id: 'panel',
    label: 'Message panel',
    desc: 'Details of the message you open',
    flags: [
      {
        group: 'detail',
        key: 'systemProperties',
        label: 'System properties',
        desc: 'Sequence number, delivery count, expiry and so on.',
      },
      {
        group: 'detail',
        key: 'applicationProperties',
        label: 'Application properties',
        desc: 'Properties set by the sender, with their type.',
      },
    ],
  },
];

const useStyles = makeStyles({
  map: {
    display: 'grid',
    gridTemplateRows: '26px 1fr',
    gap: '4px',
    width: '100%',
    maxWidth: '560px',
    height: '210px',
    padding: '6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  mapBody: { display: 'grid', gridTemplateColumns: '24% 1fr 26%', gap: '4px', minHeight: 0 },
  mapMain: { display: 'grid', gridTemplateRows: '24px 24px 1fr', gap: '4px', minHeight: 0 },
  zone: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 0,
    padding: '0 4px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground2,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  zoneOn: {
    border: `2px solid ${tokens.colorCompoundBrandStroke}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover },
  },
  zoneHead: { margin: '4px 0 0', fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  flagRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '6px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  flagText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  flagDesc: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  columns: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' },
});

interface Props {
  ui: UiSettings;
  setUi: (next: UiSettings) => void;
  /** The part of the window chosen in the map (kept by the page, so a search result can pick it). */
  zone: ZoneId;
  onZone: (zone: ZoneId) => void;
}

/** Settings › What's shown: message details, presets, and the window's optional parts. */
export function LayoutSection({ ui, setUi, zone, onZone: setZone }: Props) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const mini = useMiniStyles();

  const kept = { theme: ui.theme, detailDock: ui.detailDock, tabOrientation: ui.tabOrientation };
  const sameAs = (preset: UiSettings): boolean => JSON.stringify({ ...preset, ...kept }) === JSON.stringify(ui);
  // A preset changes what's shown, not the theme, where messages open or where the tabs go.
  const apply = (preset: UiSettings): void => setUi({ ...preset, ...kept });
  const preset = sameAs(FULL_UI) ? 'complete' : sameAs(CLASSIC_UI) ? 'classic' : 'custom';

  const current = ZONES.find((z) => z.id === zone) ?? ZONES[0];
  const flagValue = (f: Flag): boolean => (ui[f.group] as Record<string, boolean>)[f.key];
  const setFlag = (f: Flag, on: boolean): void =>
    setUi({ ...ui, [f.group]: { ...(ui[f.group] as Record<string, boolean>), [f.key]: on } });
  const zoneCount = `${current.flags.filter(flagValue).length} of ${current.flags.length} shown`;

  const zoneButton = (id: ZoneId, label: string) => (
    <button
      type="button"
      className={mergeClasses(styles.zone, zone === id && styles.zoneOn)}
      aria-pressed={zone === id}
      onClick={() => setZone(id)}
    >
      {label}
    </button>
  );

  return (
    <>
      <h3 className={s.groupTitle} style={{ marginTop: 0 }}>
        Message details
      </h3>
      <p className={s.hint} style={{ marginBottom: 8 }}>
        Where a message opens when you click it. You can also switch from the panel itself.
      </p>
      <div className={s.tiles} role="group" aria-label="Message details position">
        <Tile
          selected={ui.detailDock === 'right'}
          onClick={() => setUi({ ...ui, detailDock: 'right' })}
          label="On the right"
          sublabel="Body, properties and system in tabs"
          preview={
            <span className={mini.win} style={{ gridTemplateColumns: '22% 1fr 30%', gridTemplateRows: '1fr' }}>
              <span className={mini.side} />
              <span className={mini.main} />
              <span className={mini.soft} />
            </span>
          }
        />
        <Tile
          selected={ui.detailDock === 'bottom'}
          onClick={() => setUi({ ...ui, detailDock: 'bottom' })}
          label="At the bottom"
          sublabel="Body and every property side by side, as before"
          preview={
            <span className={mini.win} style={{ gridTemplateColumns: '22% 1fr', gridTemplateRows: '1fr 40%' }}>
              <span className={mini.side} style={{ gridRow: '1 / 3' }} />
              <span className={mini.main} />
              <span className={mini.soft} />
            </span>
          }
        />
      </div>

      <h3 className={s.groupTitle}>Window</h3>
      <p className={s.hint} style={{ marginBottom: 8 }}>
        Where the tabs of your connections go: a row under the command bar, or a rail on the left. Also in the ▾ of + and a tab’s right-click menu.
      </p>
      <div className={s.tiles} role="group" aria-label="Tabs">
        <Tile
          selected={ui.tabOrientation === 'horizontal'}
          onClick={() => setUi({ ...ui, tabOrientation: 'horizontal' })}
          label="Horizontal"
          sublabel="A row of tabs under the command bar"
          preview={
            <span className={mini.win} style={{ gridTemplateRows: '10% 8% 1fr', gridTemplateColumns: '22% 1fr' }}>
              <span className={mini.bar} style={{ gridColumn: '1 / 3' }} />
              <span className={mini.soft} style={{ gridColumn: '1 / 3' }} />
              <span className={mini.side} />
              <span className={mini.main} />
            </span>
          }
        />
        <Tile
          selected={ui.tabOrientation === 'vertical'}
          onClick={() => setUi({ ...ui, tabOrientation: 'vertical' })}
          label="Vertical"
          sublabel="A rail on the left: each environment a line, each tab a stop"
          preview={
            <span className={mini.win} style={{ gridTemplateRows: '10% 1fr', gridTemplateColumns: '18% 20% 1fr' }}>
              <span className={mini.bar} style={{ gridColumn: '1 / 4' }} />
              <span className={mini.soft} />
              <span className={mini.side} />
              <span className={mini.main} />
            </span>
          }
        />
      </div>
      <div className={s.stack} style={{ marginTop: 12 }}>
        <SettingCard
          icon={<Layer20Regular />}
          title="Stack tabs by environment"
          description="PROD, RECETTE, DEV… each in its colour, folded with a click. A tab stays in its connection’s environment’s stack. Off: the tabs in the order you put them, each with its environment’s badge."
          control={
            <Switch
              checked={ui.features.tabStacks}
              label={ui.features.tabStacks ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, tabStacks: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<PanelLeftContract20Regular />}
          title="Fold the rail on narrow windows"
          description="Under 1,100 px wide, the rail of vertical tabs keeps its stops and logos; it opens over the tab while the pointer rests on it."
          control={
            <Switch
              checked={ui.features.railNarrowFold}
              disabled={ui.tabOrientation !== 'vertical'}
              label={ui.features.railNarrowFold ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, railNarrowFold: d.checked } })}
            />
          }
        />
      </div>

      <h3 className={s.groupTitle}>Starting point</h3>
      <p className={s.hint} style={{ marginBottom: 8 }}>
        {preset === 'custom' ? 'Your own mix. Pick a preset to start again from it.' : 'Pick a preset, then adjust it below.'}
      </p>
      <div className={s.tiles} role="group" aria-label="Layout preset">
        <Tile
          selected={preset === 'complete'}
          onClick={() => apply(FULL_UI)}
          label="Complete"
          sublabel="Every tool, tab and action"
          preview={
            <span className={mini.win} style={{ gridTemplateRows: '12% 1fr', gridTemplateColumns: '22% 1fr' }}>
              <span className={mini.accent} style={{ gridColumn: '1 / 3' }} />
              <span className={mini.side} />
              <span className={mini.main} />
            </span>
          }
        />
        <Tile
          selected={preset === 'classic'}
          onClick={() => apply(CLASSIC_UI)}
          label="Classic"
          sublabel="Reading only, the first layout"
          preview={
            <span className={mini.win} style={{ gridTemplateRows: '12% 1fr', gridTemplateColumns: '22% 1fr' }}>
              <span className={mini.bar} style={{ gridColumn: '1 / 3' }} />
              <span className={mini.side} />
              <span className={mini.main} />
            </span>
          }
        />
      </div>

      <h3 className={s.groupTitle}>Customize</h3>
      <SettingCard
        icon={<WindowWrench20Regular />}
        title="What each part of the window shows"
        description="Click a part of the window, then choose what it shows."
      >
        <div className={styles.map} role="group" aria-label="Parts of the window">
          {zoneButton('top', 'Command bar')}
          <div className={styles.mapBody}>
            {zoneButton('side', 'Entity list')}
            <div className={styles.mapMain}>
              {zoneButton('tabs', 'Tabs')}
              {zoneButton('toolbar', 'Toolbar')}
              {zoneButton('list', 'Columns')}
            </div>
            {zoneButton('panel', 'Message panel')}
          </div>
        </div>
        <div>
          <p className={styles.zoneHead}>{current.label}</p>
          <p className={s.hint}>
            {current.desc} · {zoneCount}
          </p>
        </div>
        {current.columns ? (
          <div className={styles.columns}>
            {current.flags.map((f) => (
              <Checkbox
                key={f.key}
                label={f.label}
                checked={flagValue(f)}
                onChange={(_, d) => setFlag(f, !!d.checked)}
              />
            ))}
          </div>
        ) : (
          <div>
            {current.flags.map((f) => (
              <div key={`${f.group}.${f.key}`} className={styles.flagRow}>
                <div className={styles.flagText}>
                  <span>{f.label}</span>
                  {f.desc && <span className={styles.flagDesc}>{f.desc}</span>}
                </div>
                <Switch
                  checked={flagValue(f)}
                  aria-label={f.label}
                  label={flagValue(f) ? 'On' : 'Off'}
                  labelPosition="before"
                  onChange={(_, d) => setFlag(f, d.checked)}
                />
              </div>
            ))}
          </div>
        )}
      </SettingCard>

      <div className={s.stack} style={{ marginTop: 12 }}>
        <SettingCard
          icon={<Lightbulb20Regular />}
          title="Upcoming features"
          description="Show the buttons of features coming in a later version, marked “Soon”."
          control={
            <Switch
              checked={ui.showUpcoming}
              label={ui.showUpcoming ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, showUpcoming: d.checked })}
            />
          }
        />
        <SettingCard
          icon={<Location20Regular />}
          title="Show where I am in the tab’s bar"
          description="The tab’s bar starts with where it is: its environment, its connection and its menu, the entity open and its neighbours. Off, the connection’s menu goes back to the end of the bar."
          control={
            <Switch
              checked={ui.features.whereIAm}
              label={ui.features.whereIAm ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, whereIAm: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<Keyboard20Regular />}
          title="Show keyboard shortcuts on buttons"
          description="A command’s keys next to its name, such as F5 on Run or Ctrl S on Save. Off, they are only in its tooltip."
          control={
            <Switch
              checked={ui.features.shortcutHints}
              label={ui.features.shortcutHints ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, shortcutHints: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<TextChangeCase20Regular />}
          title="Copy as… in the right-click menu"
          description="A right-click on a value also copies it in UPPERCASE, lowercase, camelCase, snake_case, as a SQL literal… Off, the menu keeps Copy, Cut and Paste."
          control={
            <Switch
              checked={ui.features.copyAs}
              label={ui.features.copyAs ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, copyAs: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<Receipt20Regular />}
          title="Confirm finished actions"
          description="When a purge, a delete or another action on several messages ends, a card at the bottom right says what was done and the count read again."
          control={
            <Switch
              checked={ui.features.actionReceipts}
              label={ui.features.actionReceipts ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, actionReceipts: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<PersonFeedback20Regular />}
          title="Feedback & roadmap"
          description="The card of the start page to rate this version, vote for the next feature or send feedback."
          control={
            <Switch
              checked={ui.features.feedback}
              label={ui.features.feedback ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, feedback: d.checked } })}
            />
          }
        />
        <SettingCard
          icon={<Star20Regular />}
          title="Ask me to rate new versions"
          description="Once per version, in the Feedback & roadmap card, after a few days of use. The stars stay there either way."
          control={
            <Switch
              checked={ui.features.feedback && ui.features.askToRate}
              disabled={!ui.features.feedback}
              label={ui.features.feedback && ui.features.askToRate ? 'On' : 'Off'}
              labelPosition="before"
              onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, askToRate: d.checked } })}
            />
          }
        />
        {FEATURE_ENTRA && (
          <SettingCard
            icon={<Cloud20Regular />}
            title="Your Azure on the start page"
            description="Signed in with Microsoft Entra ID: the namespaces and storage accounts your account sees and you haven’t saved yet, above your connections."
            control={
              <Switch
                checked={ui.features.yourAzure}
                label={ui.features.yourAzure ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, yourAzure: d.checked } })}
              />
            }
          />
        )}
        {FEATURE_ENTRA && (
          <SettingCard
            icon={<PersonKey20Regular />}
            title="Suggest signing in with Entra ID"
            description="When saved connections hold an Azure key and no Azure account is signed in, one line on the start page says Ridestack needs no key with your account."
            control={
              <Switch
                checked={ui.features.entraInvite}
                label={ui.features.entraInvite ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, entraInvite: d.checked } })}
              />
            }
          />
        )}
        {FEATURE_AI && (
          <SettingCard
            icon={<Sparkle20Regular />}
            title="AI assistants"
            description="The card of the start page about AI assistants. While AI access is on, the title bar always shows it."
            control={
              <Switch
                checked={ui.features.aiAssistants}
                label={ui.features.aiAssistants ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, aiAssistants: d.checked } })}
              />
            }
          />
        )}
        {FEATURE_LOCAL_BROKERS && (
          <SettingCard
            icon={<Desktop20Regular />}
            title="Local brokers"
            description="Service Bus emulators Ridestack runs on this computer: their section and New local broker on the start page. Turning it off stops none of them."
            control={
              <Switch
                checked={ui.features.localBrokers}
                label={ui.features.localBrokers ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, localBrokers: d.checked } })}
              />
            }
          />
        )}
        {FEATURE_LOCAL_BROKERS && navigator.userAgent.includes('Windows') && (
          <SettingCard
            icon={<Desktop20Regular />}
            title="Icon in the notification area"
            description="Ridestack by the clock, with a menu to open it, start or stop local brokers, copy their connection strings, and quit."
            control={
              <Switch
                checked={ui.features.trayIcon}
                label={ui.features.trayIcon ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setUi({ ...ui, features: { ...ui.features, trayIcon: d.checked } })}
              />
            }
          />
        )}
      </div>
    </>
  );
}
