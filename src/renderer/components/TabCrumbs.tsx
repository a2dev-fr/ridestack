import { useContext, useState, type ReactElement, type ReactNode } from 'react';
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ChevronDown12Regular, ChevronRight12Regular, Search16Regular } from '@fluentui/react-icons';
import { useTabEnvironment } from '../hooks/useTabEnvironment';
import { useBrokerInfo } from '../hooks/useBrokerInfo';
import { useUi } from '../hooks/useSettings';
import { BrokerLogo } from '../brokers/BrokerIdentity';
import { EnvironmentBadge } from './EnvironmentBadge';
import { WhereTabContext, openSearchBox, targetsOf, usePlace, type WhereTarget } from '../whereRegistry';
import type { BrokerKind } from '../../shared/types';

/** At most this many neighbours in the entity's menu: the box finds the others. */
const NEIGHBOURS_MAX = 30;

const useStyles = makeStyles({
  crumbs: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    minWidth: 0,
    flexShrink: 1,
    paddingRight: '4px',
    whiteSpace: 'nowrap',
  },
  env: { flexShrink: 0, display: 'inline-flex', marginRight: '4px' },
  crumb: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    height: '28px',
    padding: '0 6px',
    border: 0,
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover:active': { backgroundColor: tokens.colorSubtleBackgroundPressed },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
    '& > svg, & > img': { flexShrink: 0 },
  },
  plain: { cursor: 'default', ':hover': { backgroundColor: 'transparent' } },
  name: { minWidth: '24px', overflow: 'hidden', textOverflow: 'ellipsis' },
  // The connection's name gives up its room before the entity's.
  connName: { maxWidth: '220px', flexShrink: 2 },
  entName: { fontWeight: tokens.fontWeightSemibold, maxWidth: '260px' },
  kind: { color: tokens.colorNeutralForeground3, flexShrink: 0 },
  chevron: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  sep: { flexShrink: 0, display: 'inline-flex', color: tokens.colorNeutralForeground4 },
});

interface Props {
  /** The connection crumb's menu (MenuList's items): the broker's, the server's, the account's. */
  menu?: ReactNode;
  /** What that menu is, for its tooltip ("Namespace configuration and connection"). */
  menuTitle?: string;
  /** The broker's logo; else the connected broker's. */
  broker?: BrokerKind;
  /** The entity shown, as the bar knows it; else what the tab reported (whereRegistry). */
  entity?: { kind: string; name: string; icon?: ReactElement } | null;
  /** Leaves out the entity's kind and the connection's name (a narrow bar). */
  compact?: boolean;
  /** The menu's own trigger content when the bar wants to say more (a beta badge). */
  connectionExtra?: ReactNode;
  className?: string;
}

/**
 * Where the tab is, at the start of its bar (design canvas « Barre de commande discrète », 2A):
 * the environment, the connection ▾ (the broker's menu), then the entity ▾, whose menu lists its
 * neighbours the tab has already listed and finds another in the box. Off with
 * ui.features.whereIAm: the bar keeps its own menu instead.
 */
export function TabCrumbs({ menu, menuTitle, broker, entity, compact, connectionExtra, className }: Props) {
  const styles = useStyles();
  const { environment, connectionLabel } = useTabEnvironment();
  const info = useBrokerInfo();
  const tabId = useContext(WhereTabContext);
  const place = usePlace(tabId ?? '');
  const shown = entity === undefined ? place.entity : entity;
  const logo = broker ?? info?.broker;
  const [neighbours, setNeighbours] = useState<WhereTarget[]>([]);

  const connection = (
    <>
      {logo && <BrokerLogo broker={logo} size={16} />}
      {(!compact || !shown) && <span className={mergeClasses(styles.name, styles.connName)}>{connectionLabel ?? 'Connection'}</span>}
      {connectionExtra}
      {menu && <ChevronDown12Regular className={styles.chevron} />}
    </>
  );

  // The entity's neighbours: those of the same kind the tab listed, read when the menu opens.
  const readNeighbours = (): void => {
    if (!tabId || !shown) return;
    const all = targetsOf(tabId);
    const here = all.find((t) => t.title === shown.name && t.detail.startsWith(shown.kind)) ?? all.find((t) => t.title === shown.name);
    const kind = here?.detail ?? shown.kind;
    setNeighbours(all.filter((t) => t.detail === kind && t.key !== here?.key).slice(0, NEIGHBOURS_MAX));
  };

  return (
    <nav className={mergeClasses(styles.crumbs, className)} aria-label="Where this tab is">
      {environment && (
        <span className={styles.env}>
          <EnvironmentBadge environment={environment} />
        </span>
      )}
      {menu ? (
        <Menu positioning="below-start">
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content={menuTitle ?? 'The connection'} relationship="description">
              <button type="button" className={styles.crumb} aria-label={connectionLabel ? `${connectionLabel}, ${menuTitle ?? 'the connection'}` : undefined}>
                {connection}
              </button>
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>{menu}</MenuList>
          </MenuPopover>
        </Menu>
      ) : (
        <span className={mergeClasses(styles.crumb, styles.plain)}>{connection}</span>
      )}
      {shown && (
        <>
          <span className={styles.sep} aria-hidden="true">
            <ChevronRight12Regular />
          </span>
          <Menu positioning="below-start" onOpenChange={(_, d) => d.open && readNeighbours()}>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className={styles.crumb} title={`${shown.kind} ${shown.name}`.trim()}>
                {entity?.icon}
                {shown.kind && !compact && <span className={styles.kind}>{shown.kind}</span>}
                <span className={mergeClasses(styles.name, styles.entName)}>{shown.name}</span>
                <ChevronDown12Regular className={styles.chevron} />
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {neighbours.map((t) => (
                  <MenuItem key={t.key} onClick={t.open}>
                    {t.title}
                  </MenuItem>
                ))}
                {neighbours.length > 0 && <MenuDivider />}
                <MenuItem icon={<Search16Regular />} secondaryContent="Ctrl K" onClick={() => openSearchBox('entities')}>
                  Find another…
                </MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </>
      )}
    </nav>
  );
}

/** Whether the tab's bar shows its crumbs (Settings › What's shown › Show where I am). */
export function useCrumbsShown(): boolean {
  return useUi().features.whereIAm;
}
