import {
  MessageBar,
  MessageBarBody,
  Radio,
  RadioGroup,
  Select,
  Switch,
  makeStyles,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { LockClosed20Regular, ShieldKeyhole20Regular } from '@fluentui/react-icons';
import {
  MCP_UNTAGGED,
  PROD_ENVIRONMENT_ID,
  type ConnectionEnvironment,
  type McpAccessChoice,
  type McpConnectionAccess,
  type McpEnvironmentAccess,
  type McpEnvironmentPolicy,
  type SavedConnection,
} from '../../../shared/types';
import { useMcpState } from '../../hooks/useMcp';
import { FEATURE_ENTRA } from '../../../shared/features';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { SettingCard, useSettingsStyles } from './parts';

const useStyles = makeStyles({
  tableBox: {
    overflowX: 'auto',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
  },
  table: { width: '100%', minWidth: '640px', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: {
    textAlign: 'left',
    padding: '8px 10px',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    whiteSpace: 'nowrap',
  },
  td: { padding: '8px 10px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'middle' },
  env: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  count: { color: tokens.colorNeutralForeground3 },
  muted: { color: tokens.colorNeutralForeground3 },
  select: { minWidth: '160px' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' },
  rowText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, flex: '1 1 260px' },
  rowTitle: { color: tokens.colorNeutralForeground1 },
});

/** The words of each access, in Settings and the start page's menu. */
export const ACCESS_LABEL: Record<McpEnvironmentAccess, string> = {
  locked: 'Locked',
  read: 'Read',
  change: 'Read & change',
  none: 'Not shared',
};

/** "PROD", "No environment". */
export function policyName(policy: Pick<McpEnvironmentPolicy, 'id'>, environments: ConnectionEnvironment[]): string {
  if (policy.id === MCP_UNTAGGED) return 'No environment';
  return environments.find((e) => e.id === policy.id)?.name ?? 'An environment';
}

/** The choices a connection's dropdown offers, as [value, label]: "Like its environment" first. */
export function accessOptions(
  c: SavedConnection,
  a: McpConnectionAccess | undefined,
  policy: McpEnvironmentPolicy | undefined,
  environmentName: string,
): [McpAccessChoice, string][] {
  const prod = c.environment === PROD_ENVIRONMENT_ID;
  if (a?.reason === 'prodNamespace') {
    return [
      ['auto', 'Locked: same namespace or broker as PROD'],
      ['none', 'Not shared'],
    ];
  }
  // What "auto" gives: its environment's policy, but a production-looking name locks it.
  const follows =
    policy && policy.access !== 'none' && !prod && a?.looksProd === 'name'
      ? 'Locked (its name)'
      : policy
        ? ACCESS_LABEL[policy.access]
        : 'Read';
  const auto: [McpAccessChoice, string] = ['auto', `Like ${environmentName} · ${follows}`];
  if (prod) return [auto, ['none', 'Not shared']];
  if (!c.environment) return [auto, ['read', 'Read'], ['none', 'Not shared']];
  return [auto, ['read', 'Read'], ['change', 'Read & change'], ['none', 'Not shared']];
}

/** What a policy means for message content. */
function contentOf(p: McpEnvironmentPolicy): string {
  if (p.access === 'none') return '—';
  if (p.access === 'locked') return 'Hidden, unless you include it when unlocking';
  return 'Shared';
}

/** What a policy means for changes. */
function changesOf(p: McpEnvironmentPolicy): string {
  if (p.access === 'none') return '—';
  if (p.id === PROD_ENVIRONMENT_ID) return 'Never: PROD is read-only';
  if (p.id === MCP_UNTAGGED) return 'Never: tag them first';
  if (p.access === 'change') return 'Each one asked in Ridestack';
  if (p.access === 'locked') return 'Never: unlocks are read-only';
  return 'None (Read)';
}

/** Settings › AI assistants › Access by environment: a policy per environment; a connection can differ. */
export function EnvironmentsCard({ environments }: { environments: ConnectionEnvironment[] }) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { policies, setEnvironmentAccess } = useMcpState();
  return (
    <SettingCard
      icon={<LockClosed20Regular />}
      title="Access by environment"
      description="What assistants may do with each environment’s connections. A connection can also differ, below or from its ⋯ menu on the start page."
      indent={false}
    >
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.th}>Environment</th>
              <th className={styles.th}>AI access</th>
              <th className={styles.th}>Message content</th>
              <th className={styles.th}>Changes</th>
            </tr>
          </thead>
          <tbody>
            {policies.map((p) => {
              const env = environments.find((e) => e.id === p.id);
              const name = policyName(p, environments);
              return (
                <tr key={p.id}>
                  <td className={styles.td}>
                    <span className={styles.env}>
                      {env ? <EnvironmentBadge environment={env} /> : <span>{name}</span>}
                      <span className={styles.count}>
                        {p.connections === 1 ? '1 connection' : `${p.connections} connections`}
                      </span>
                    </span>
                  </td>
                  <td className={styles.td}>
                    <Select
                      className={styles.select}
                      size="small"
                      aria-label={`AI access of ${name}`}
                      value={p.access}
                      onChange={(_, d) => void setEnvironmentAccess(p.id, d.value as McpEnvironmentAccess)}
                    >
                      {p.choices.map((c) => (
                        <option key={c} value={c}>
                          {ACCESS_LABEL[c]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className={styles.td}>{contentOf(p)}</td>
                  <td className={styles.td}>
                    <span className={p.access === 'change' ? undefined : styles.muted}>{changesOf(p)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={s.hint}>
        Read: list entities and counts, read settings and rules, peek and search messages. Read &amp; change: also send,
        resubmit, move to dead-letter, delete, purge, create or edit entities and rules, each one asked here first, within
        what the environment allows (Settings › Environments). Locked: nothing, until you unlock a connection for a while,
        read-only.
      </p>
    </SettingCard>
  );
}

const UNLOCK_CHOICES: { value: string; minutes: 15 | 60 | null; label: string }[] = [
  { value: '15', minutes: 15, label: '15 min' },
  { value: '60', minutes: 60, label: '1 hour' },
  { value: 'close', minutes: null, label: 'Until Ridestack closes' },
];

/** Settings › AI assistants › Production: how locked connections are unlocked. */
export function ProductionCard() {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { status, setOptions } = useMcpState();
  const options = status?.options;
  if (!options) return null;
  const unlockValue = UNLOCK_CHOICES.find((c) => c.minutes === options.unlockDefault)?.value ?? '60';
  return (
    <SettingCard
      icon={<ShieldKeyhole20Regular />}
      title="Production"
      description="PROD connections stay locked until you unlock one. Unlocking is read-only and ends by itself."
    >
      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowTitle}>Unlock for</span>
          <span className={s.hint}>What the unlock dialog offers first.</span>
        </div>
        <RadioGroup
          layout="horizontal"
          aria-label="Unlock for"
          value={unlockValue}
          onChange={(_, d) => void setOptions({ unlockDefault: UNLOCK_CHOICES.find((c) => c.value === d.value)?.minutes ?? 60 })}
        >
          {UNLOCK_CHOICES.map((c) => (
            <Radio key={c.value} value={c.value} label={c.label} />
          ))}
        </RadioGroup>
      </div>
      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowTitle}>Lock again when Windows locks</span>
          <span className={s.hint}>Unlocks always end when Ridestack closes.</span>
        </div>
        <Switch
          checked={options.relockOnScreenLock}
          aria-label="Lock again when Windows locks"
          onChange={(_, d) => void setOptions({ relockOnScreenLock: d.checked })}
        />
      </div>
      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowTitle}>Let assistants ask for access</span>
          <span className={s.hint}>
            A locked connection shows a request here instead of a plain refusal. One per connection every 5 minutes at most.
          </span>
        </div>
        <Switch
          checked={options.accessRequests}
          aria-label="Let assistants ask for access"
          onChange={(_, d) => void setOptions({ accessRequests: d.checked })}
        />
      </div>
      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowTitle}>Message content</span>
          <span className={s.hint}>Bodies and application properties are sent only if you tick it when unlocking.</span>
        </div>
        <span className={styles.muted}>Off by default, asked each time</span>
      </div>
      <MessageBar intent="info" layout="multiline">
        <MessageBarBody>
          Strongest protection: save PROD connections with a Listen-only key (Azure portal › Shared access policies)
          {FEATURE_ENTRA ? ', or sign them in with Microsoft Entra ID and an account that only has Azure Service Bus Data Receiver' : ''}. Azure
          then refuses any change, whatever an assistant or Ridestack does.
        </MessageBarBody>
      </MessageBar>
      {FEATURE_ENTRA && (
        <MessageBar intent="info" layout="multiline">
          <MessageBarBody>
            On connections that sign in with Microsoft Entra ID, assistants use your Azure account: your roles are their limit, then
            these rules, and Azure’s logs show your name for what they read or change.
          </MessageBarBody>
        </MessageBar>
      )}
    </SettingCard>
  );
}
