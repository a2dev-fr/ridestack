import {
  Menu,
  MenuDivider,
  MenuGroupHeader,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components';
import { LockClosed16Regular, LockOpen16Regular, Sparkle16Regular } from '@fluentui/react-icons';
import { MCP_UNTAGGED, PROD_ENVIRONMENT_ID, type ConnectionEnvironment, type McpAccessChoice, type SavedConnection } from '../../../shared/types';
import { timeLeft, useMcpState } from '../../hooks/useMcp';
import { accessOptions } from '../settings/AiPolicies';

/**
 * A start page card's ⋯ › AI access, while AI access is on: the
 * connection's own choice (its environment's by default), and unlocking
 * it when it is locked.
 */
export function AiAccessMenu({ connection, environments }: { connection: SavedConnection; environments: ConnectionEnvironment[] }) {
  const { status, access, policies, setAccess, showUnlock, lock } = useMcpState();
  if (!status?.enabled || connection.unreadable) return null;
  const a = access[connection.id];
  const env = environments.find((e) => e.id === connection.environment);
  const policy = policies.find((p) => p.id === (connection.environment ?? MCP_UNTAGGED));
  const options = accessOptions(connection, a, policy, env?.name ?? 'no environment');
  const value = a && options.some(([v]) => v === a.choice) ? a.choice : 'auto';
  // "Read & change" is shown but can't be picked where it is never allowed, with why.
  const why = connection.environment === PROD_ENVIRONMENT_ID ? 'PROD is read-only' : !connection.environment ? 'Tag it first' : undefined;
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<Sparkle16Regular />}>AI access</MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList
          checkedValues={{ access: [value] }}
          onCheckedValueChange={(_, d) => {
            const next = d.checkedItems[0] as McpAccessChoice | undefined;
            if (next) void setAccess(connection.id, next);
          }}
        >
          <MenuGroupHeader>
            {connection.label}
            {env ? ` · ${env.name}` : ''}
          </MenuGroupHeader>
          {options.map(([v, label]) => (
            <MenuItemRadio key={v} name="access" value={v} secondaryContent={v === 'auto' ? 'default' : undefined}>
              {label}
            </MenuItemRadio>
          ))}
          {why && a?.reason !== 'prodNamespace' && (
            <MenuItemRadio name="access" value="change" disabled secondaryContent={why}>
              Read &amp; change
            </MenuItemRadio>
          )}
          {(a?.unlocked || a?.access === 'locked') && <MenuDivider />}
          {a?.unlocked ? (
            <MenuItem icon={<LockClosed16Regular />} secondaryContent={timeLeft(a.unlocked.until)} onClick={() => void lock(connection.id)}>
              Lock again now
            </MenuItem>
          ) : (
            a?.access === 'locked' && (
              <MenuItem icon={<LockOpen16Regular />} onClick={() => showUnlock({ connectionId: connection.id })}>
                Unlock for AI, read-only…
              </MenuItem>
            )
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
