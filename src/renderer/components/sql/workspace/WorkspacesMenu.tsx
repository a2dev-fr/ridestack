// The title bar's Workspaces menu (lot 4, decision 15A): the folders open (pick one to show it),
// the recent ones to open again (pin them, or remove them), Open a folder…, and Close the one
// shown. Several can be open at once; a closed one comes back as it was left.
import {
  Button,
  Menu,
  MenuDivider,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Dismiss12Regular, FolderOpen16Regular, FolderOpen20Regular, Pin12Filled, Pin12Regular } from '@fluentui/react-icons';
import type { WorkspacesControl } from './useWorkspaces';

const useStyles = makeStyles({
  btn: { WebkitAppRegion: 'no-drag', minWidth: 0, fontWeight: tokens.fontWeightRegular, gap: '4px' },
  on: { backgroundColor: tokens.colorNeutralBackground1Selected },
  recent: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: '280px' },
  name: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  meta: { fontSize: '11px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '320px' },
  small: { minWidth: 0, width: '22px', height: '22px', padding: 0 },
  kbd: { marginLeft: 'auto', fontSize: '11px', color: tokens.colorNeutralForeground3 },
});

const ago = (at: number): string => {
  const d = Math.round((Date.now() - at) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : `${Math.round(d / 30)} month${d >= 60 ? 's' : ''} ago`;
};

export function WorkspacesMenu({ control }: { control: WorkspacesControl }) {
  const styles = useStyles();
  const { state, shown } = control;
  const current = state.open.find((w) => w.id === shown);
  const recents = state.recents.filter((r) => !state.open.some((o) => o.path === r.path));
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content="Workspaces: folders of queries and migrations" relationship="label">
          <Button className={mergeClasses(styles.btn, current && styles.on)} appearance="subtle" size="small" icon={<FolderOpen20Regular />}>
            {current ? current.name : state.open.length > 0 ? `${state.open.length} open` : null}
          </Button>
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {state.open.length > 0 && <MenuGroupHeader>Open</MenuGroupHeader>}
          {state.open.map((w) => (
            <MenuItem key={w.id} icon={<FolderOpen16Regular />} onClick={() => control.show(w.id)} secondaryContent={w.id === shown ? 'shown' : undefined}>
              <span className={styles.name}>
                {w.name}
                <span className={styles.meta}>{w.path}</span>
              </span>
            </MenuItem>
          ))}
          {recents.length > 0 && (
            <>
              <MenuDivider />
              <MenuGroupHeader>Recent</MenuGroupHeader>
            </>
          )}
          {recents.map((r) => (
            <MenuItem key={r.path} onClick={() => control.open(r.path)}>
              <span className={styles.recent}>
                <span className={styles.name}>
                  {r.name}
                  <span className={styles.meta}>
                    {r.path}
                    {r.branch ? ` · ${r.branch}` : ''} · {ago(r.at)}
                  </span>
                </span>
                <Tooltip content={r.pinned ? 'Unpin' : 'Pin'} relationship="label">
                  <Button
                    className={styles.small}
                    appearance="subtle"
                    size="small"
                    icon={r.pinned ? <Pin12Filled /> : <Pin12Regular />}
                    onClick={(e) => {
                      e.stopPropagation();
                      control.pin(r.path, !r.pinned);
                    }}
                  />
                </Tooltip>
                <Tooltip content="Remove from the recents (the folder stays)" relationship="label">
                  <Button
                    className={styles.small}
                    appearance="subtle"
                    size="small"
                    icon={<Dismiss12Regular />}
                    onClick={(e) => {
                      e.stopPropagation();
                      control.forget(r.path);
                    }}
                  />
                </Tooltip>
              </span>
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuItem icon={<FolderOpen16Regular />} onClick={control.openFolder}>
            Open a folder…
          </MenuItem>
          {current && (
            <MenuItem icon={<Dismiss12Regular />} onClick={() => control.close(current.id)}>
              Close {current.name}
            </MenuItem>
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
