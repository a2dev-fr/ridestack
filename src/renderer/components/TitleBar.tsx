import { makeStyles } from '@fluentui/react-components';
import type { ConnectionsState } from '../hooks/useConnection';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import type { AppFlavor } from '../../shared/types';
import type { WorkspacesControl } from './sql/workspace/useWorkspaces';
import { CommandStrip } from './CommandStrip';
import { TabStrip } from './TabStrip';
import type { WhereFilter } from '../whereTo';
import type { TabStacks } from '../hooks/useTabStacks';

const useStyles = makeStyles({
  // The command bar over the row of tabs (design canvas « Barre de commande et onglets par environnement »).
  header: { display: 'flex', flexDirection: 'column', minWidth: 0 },
});

interface Props {
  connections: ConnectionsState;
  saved: SavedConnectionsState;
  onOpenSettings: () => void;
  /** Settings › AI assistants. */
  onOpenAi: () => void;
  /** Settings › Account (builds with accounts). */
  onOpenAccount: () => void;
  /** Build flavor; the development build gets a visible badge. */
  flavor?: AppFlavor;
  /** The blocking screen of a required update is shown: no field, no tabs, no settings. */
  locked?: boolean;
  /** A required update whose banner is hidden: the date it applies from (ms). */
  updateDue?: number;
  /** Shows the required update's banner again. */
  onShowUpdate?: () => void;
  /** The workspaces' menu (feature sql, lot 4). */
  workspaces?: WorkspacesControl;
  /** Leaves that page (a tab picked in the box). */
  onNavigate: () => void;
  /** Closes a tab, remembered for Reopen closed tab. */
  onCloseTab: (id: string) => void;
  /** Closes several tabs (a tab's Close the other tabs, Close the tabs to the right). */
  onCloseTabs: (ids: readonly string[]) => void;
  /** Reopens the tab closed last; undefined when none was. */
  onReopen?: () => void;
  /** The tabs stacked by environment (7A), and its switch (the ▾ of +, a tab's menu). */
  stacks: TabStacks;
  onStacks: (on: boolean) => void;
  /** Tabs with an operation running or a broker that failed to answer, for a folded stack's label. */
  tabSignals: Record<string, 'op' | 'err'>;
  /** The search box, open (with its first filter), or closed: App's, as the rail opens it too. */
  box: WhereFilter | null;
  onBox: (filter: WhereFilter | null) => void;
  /** The tabs in a row under the bar, or in the rail App puts on the left (8A): then no row here. */
  orientation: 'horizontal' | 'vertical';
  onOrientation: (orientation: 'horizontal' | 'vertical') => void;
  /** Tab settings… (the ▾ of +). */
  onTabSettings: () => void;
}

/**
 * The top of the window: the discreet command bar (CommandStrip: logo, the "Search or paste" field
 * and its box, global buttons) over the row of connection tabs (TabStrip), on the same ground,
 * which a required update's blocking screen hides. With vertical tabs (8A) the bar stays and the row goes: App puts the rail
 * on the left.
 */
export function TitleBar({
  locked,
  onCloseTab,
  onCloseTabs,
  onReopen,
  stacks,
  onStacks,
  tabSignals,
  orientation,
  onOrientation,
  onTabSettings,
  ...rest
}: Props) {
  const styles = useStyles();
  return (
    <header className={styles.header}>
      <CommandStrip {...rest} locked={locked} />
      {!locked && orientation === 'horizontal' && (
        <TabStrip
          connections={rest.connections}
          saved={rest.saved}
          onClose={onCloseTab}
          onCloseMany={onCloseTabs}
          onReopen={onReopen}
          onAllTabs={() => rest.onBox('tabs')}
          stacks={stacks}
          onStacks={onStacks}
          signals={tabSignals}
          orientation="horizontal"
          onOrientation={onOrientation}
          narrowFold={false}
          onTabSettings={onTabSettings}
        />
      )}
    </header>
  );
}
