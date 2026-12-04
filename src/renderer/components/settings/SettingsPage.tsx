import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Button,
  Input,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Archive20Regular,
  CheckmarkCircle16Regular,
  ChevronRight16Regular,
  Color20Regular,
  Dismiss16Regular,
  Dismiss20Regular,
  Info20Regular,
  LayoutColumnTwo20Regular,
  Mail20Regular,
  Person20Regular,
  PersonKey20Regular,
  PersonLock20Regular,
  Search20Regular,
  Shield20Regular,
  Sparkle20Regular,
} from '@fluentui/react-icons';
import type { AppSettings, UiSettings } from '../../hooks/useSettings';
import type {
  ConnectionEnvironment,
  ConnectionEnvironmentInput,
  EnvironmentRules,
  SavedConnection,
} from '../../../shared/types';
import { ThemeSection, type ThemeTab } from './ThemeSection';
import { LayoutSection, type ZoneId } from './LayoutSection';
import { MessagesSection } from './MessagesSection';
import { SnapshotSettings } from './SnapshotSettings';
import { EnvironmentsSection } from './EnvironmentsSection';
import { BackupSection, PrivacySection } from './OtherSections';
import { AboutSection } from './AboutSection';
import { AiSection } from './AiSection';
import { AccountSection } from './AccountSection';
import { AzureAccountsSection } from './AzureAccountsSection';
import { SettingCard } from './parts';
import { SoonChip } from '../SoonChip';
import { ProBadge } from '../account/AccountParts';
import {
  FEATURE_ACCOUNTS,
  FEATURE_AI,
  FEATURE_ENTRA,
  FEATURE_OTHER_BROKERS,
  FEATURE_QUEUE_STORAGE,
  FEATURE_TEAM,
} from '../../../shared/features';

import { SETTINGS_INDEX, SETTINGS_SECTION_LABELS, SOON, sectionInBuild, type SettingsPlace, type SettingsSectionId } from './settingsIndex';

export type { SettingsSectionId } from './settingsIndex';

const ALL_SECTIONS: { id: SettingsSectionId; label: string; icon: ReactElement; desc: string; pro?: boolean }[] = [
  {
    id: 'account',
    label: SETTINGS_SECTION_LABELS.account,
    icon: <Person20Regular />,
    desc: `Only for ${FEATURE_TEAM ? 'Pro and Team' : 'Pro'}. Everything Ridestack does for free works without signing in.`,
  },
  {
    id: 'theme',
    label: SETTINGS_SECTION_LABELS.theme,
    icon: <Color20Regular />,
    desc: 'Pick a ready-made theme, or tune every color. Changes show at once, here and in the window.',
  },
  {
    id: 'layout',
    label: SETTINGS_SECTION_LABELS.layout,
    icon: <LayoutColumnTwo20Regular />,
    desc: 'Keep only the parts of the window you need. The rest stays out of the way.',
  },
  {
    id: 'messages',
    label: SETTINGS_SECTION_LABELS.messages,
    icon: <Mail20Regular />,
    desc: 'How many messages Ridestack reads at a time, and how often Live checks for new ones.',
  },
  {
    id: 'environments',
    label: SETTINGS_SECTION_LABELS.environments,
    icon: <Shield20Regular />,
    desc: 'Tags for saved connections. The colour marks the connection tab, the line under the title bar and the start page. Each environment also says what Ridestack may change on its connections, and so do connections without one.',
  },
  {
    id: 'azure',
    label: SETTINGS_SECTION_LABELS.azure,
    icon: <PersonKey20Regular />,
    desc: 'The Microsoft Entra ID accounts that open Service Bus namespaces with their Azure roles, without any key.',
  },
  {
    id: 'ai',
    label: SETTINGS_SECTION_LABELS.ai,
    icon: <Sparkle20Regular />,
    pro: true,
    desc: `Let Claude, Codex, Antigravity and other MCP clients read your queues and messages through Ridestack${FEATURE_AI ? ', within the limits shown here' : ''}.`,
  },
  {
    id: 'privacy',
    label: SETTINGS_SECTION_LABELS.privacy,
    icon: <PersonLock20Regular />,
    desc: 'What leaves this computer, and what never does.',
  },
  {
    id: 'backup',
    label: SETTINGS_SECTION_LABELS.backup,
    icon: <Archive20Regular />,
    desc: 'Keep your preferences, move them to another computer, or start over.',
  },
  {
    id: 'about',
    label: SETTINGS_SECTION_LABELS.about,
    icon: <Info20Regular />,
    desc: 'This version of Ridestack, and the open-source software it is built with.',
  },
];

/** The sections of this build (src/shared/features.ts). */
const SECTIONS = ALL_SECTIONS.filter((s) => sectionInBuild(s.id));

/**
 * The card of a setting named in the search index: its title the same, or the start of the index's
 * ("Tabs" for "Tabs: horizontal or vertical"), or else a card that says it.
 */
function cardTitled(root: HTMLElement, title: string): HTMLElement | null {
  const cards = [...root.querySelectorAll<HTMLElement>('[data-setting-card]')];
  const wanted = title.toLowerCase();
  const head = (card: HTMLElement): string => (card.querySelector('[data-setting-title]')?.textContent ?? '').trim().toLowerCase();
  return (
    cards.find((c) => head(c) === wanted) ??
    cards.find((c) => head(c).length > 2 && wanted.startsWith(head(c))) ??
    cards.find((c) => (c.textContent ?? '').toLowerCase().includes(wanted)) ??
    null
  );
}



const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '24px',
    padding: '16px 24px 12px',
    flexShrink: 0,
  },
  title: {
    margin: 0,
    width: '236px',
    flexShrink: 0,
    fontSize: tokens.fontSizeBase600,
    lineHeight: tokens.lineHeightBase600,
    fontWeight: tokens.fontWeightSemibold,
  },
  search: { width: '360px', maxWidth: '45%' },
  spacer: { flex: 1 },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  nav: {
    // Room for "AI assistants" and its Pro and Soon badges on one line.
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
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
    '& svg': { color: tokens.colorNeutralForeground3 },
  },
  // Fluent navigation: neutral selected background and a short brand pill.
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
  inner: { maxWidth: '980px' },
  secTitle: {
    margin: 0,
    fontSize: tokens.fontSizeBase500,
    lineHeight: tokens.lineHeightBase500,
    fontWeight: tokens.fontWeightSemibold,
  },
  secDesc: { margin: '4px 0 16px', color: tokens.colorNeutralForeground3, maxWidth: '760px' },
  result: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    width: '100%',
    padding: '10px 16px',
    marginBottom: '4px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    '& svg': { color: tokens.colorNeutralForeground3, flexShrink: 0 },
  },
  resultText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  resultWhere: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  none: { color: tokens.colorNeutralForeground3 },
  soonTitle: { display: 'inline-flex', alignItems: 'center', gap: '8px' },
});

interface Props {
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
  /** A purge or bulk action is running: import/reset (which reload) would stop it. */
  operationRunning?: boolean;
  environments: ConnectionEnvironment[];
  /** Saved connections, to say how many use each environment. */
  connections: SavedConnection[];
  onSaveEnvironment: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onDeleteEnvironment: (id: string) => Promise<void>;
  /** The rules of connections without an environment. */
  untagged: EnvironmentRules;
  onSaveUntagged: (rules: EnvironmentRules) => Promise<void>;
  /** Environments: the card open at first (an environment id, or 'none'). */
  initialEnvironment?: string;
  /** Puts a saved connection in an environment (AI assistants: "Tag as PROD"). */
  onTagConnection: (id: string, environmentId: string) => Promise<void>;
  initialSection?: SettingsSectionId;
  /** Where in the section (the command bar's box, 4A): a part of the window, a theme tab, a setting's card. */
  initialAt?: Omit<SettingsPlace, 'section'>;
}

/**
 * Settings, as in Windows 11: sections on the left, one card per setting,
 * every change saved at once. Shown in place of the connection tabs.
 */
export function SettingsPage({
  settings,
  onClose,
  onSave,
  operationRunning,
  environments,
  connections,
  onSaveEnvironment,
  onDeleteEnvironment,
  untagged,
  onSaveUntagged,
  initialEnvironment,
  onTagConnection,
  initialSection = 'theme',
  initialAt,
}: Props) {
  const styles = useStyles();
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [query, setQuery] = useState('');
  const [themeTab, setThemeTab] = useState<ThemeTab>(initialAt?.themeTab ?? 'themes');
  const [zone, setZone] = useState<ZoneId>(initialAt?.zone ?? 'toolbar');
  const contentRef = useRef<HTMLDivElement>(null);
  // Opened from the command bar's box on a setting: its card comes into view, and the keyboard
  // goes to its first control (the switch, the choice).
  useEffect(() => {
    if (!initialAt?.title && !initialAt?.zone) return;
    const id = requestAnimationFrame(() => {
      const root = contentRef.current;
      if (!root) return;
      const target = initialAt.title ? cardTitled(root, initialAt.title) : null;
      const at = target ?? (initialAt.zone ? root.querySelector<HTMLElement>('[aria-label="Parts of the window"]') : null);
      if (!at) return;
      at.scrollIntoView({ block: target ? 'center' : 'start' });
      const control = at.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [role="switch"]:not([aria-disabled="true"]), [role="radio"]:not([aria-disabled="true"])',
      );
      if (control) control.focus({ preventScroll: true });
      else {
        // Nothing to change there now (a switch greyed by another): the card itself takes the focus.
        at.tabIndex = -1;
        at.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(id);
    // Once, as the page opens there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ui = settings.ui;
  const setUi = (next: UiSettings): void => onSave({ ...settings, ui: next });

  // Esc leaves the settings (it first clears a search).
  const latest = useRef({ query, onClose });
  latest.current = { query, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (latest.current.query) setQuery('');
      else latest.current.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (id: SettingsSectionId, at?: { zone?: ZoneId; themeTab?: ThemeTab }): void => {
    setSection(id);
    setQuery('');
    if (at?.themeTab) setThemeTab(at.themeTab);
    contentRef.current?.scrollTo({ top: 0 });
    if (at?.zone) {
      setZone(at.zone);
      // A part of the window: bring its map into view once the section shows.
      requestAnimationFrame(() =>
        contentRef.current?.querySelector('[aria-label="Parts of the window"]')?.scrollIntoView({ block: 'start' }),
      );
    }
  };

  const sections = ui.showUpcoming ? SECTIONS : SECTIONS.filter((x) => !SOON.has(x.id));
  const needle = query.trim().toLowerCase();
  const results = useMemo(
    () =>
      needle
        ? SETTINGS_INDEX.filter(
            (e) =>
              (ui.showUpcoming || !SOON.has(e.section)) &&
              `${e.title} ${e.desc} ${e.words}`.toLowerCase().includes(needle),
          ).slice(0, 12)
        : [],
    [needle, ui.showUpcoming],
  );
  const current = sections.find((x) => x.id === section) ?? sections[0];

  return (
    <div className={styles.root} role="region" aria-label="Settings">
      <div className={styles.head}>
        <h1 className={styles.title}>Settings</h1>
        <Input
          className={styles.search}
          placeholder="Find a setting"
          aria-label="Find a setting"
          value={query}
          onChange={(_, d) => setQuery(d.value)}
          contentBefore={<Search20Regular />}
          contentAfter={
            query ? (
              <Button
                size="small"
                appearance="transparent"
                icon={<Dismiss16Regular />}
                aria-label="Clear the search"
                onClick={() => setQuery('')}
              />
            ) : undefined
          }
        />
        <span className={styles.spacer} />
        <Tooltip content="Close (Esc)" relationship="description">
          <Button appearance="subtle" aria-label="Close settings" icon={<Dismiss20Regular />} onClick={onClose} />
        </Tooltip>
      </div>
      <div className={styles.body}>
        <nav className={styles.nav} aria-label="Settings sections">
          {sections.map((x) => (
            <button
              key={x.id}
              type="button"
              className={mergeClasses(styles.navBtn, !needle && section === x.id && styles.navOn)}
              aria-current={!needle && section === x.id ? 'page' : undefined}
              onClick={() => go(x.id)}
            >
              {x.icon}
              {x.label}
              {SOON.has(x.id) ? <SoonChip pro={x.pro} /> : FEATURE_ACCOUNTS && x.pro && <ProBadge size="small" />}
            </button>
          ))}
          <p className={styles.saved}>
            <CheckmarkCircle16Regular />
            Changes are saved as you go
          </p>
        </nav>
        <div className={styles.content} ref={contentRef}>
          <div className={styles.inner}>
            {needle ? (
              <>
                <h2 className={styles.secTitle} style={{ marginBottom: 16 }}>
                  Results for “{query.trim()}”
                </h2>
                {results.map((e) => {
                  const where = sections.find((x) => x.id === e.section);
                  return (
                    <button
                      key={`${e.section}-${e.zone ?? ''}-${e.title}`}
                      type="button"
                      className={styles.result}
                      onClick={() => go(e.section, e)}
                    >
                      {where?.icon}
                      <span className={styles.resultText}>
                        <span>{e.title}</span>
                        <span className={styles.resultWhere}>
                          {where?.label} · {e.desc}
                        </span>
                      </span>
                      <ChevronRight16Regular />
                    </button>
                  );
                })}
                {results.length === 0 && (
                  <p className={styles.none}>Nothing found. Try “accent”, “live”, “columns” or “production”.</p>
                )}
              </>
            ) : (
              <>
                <h2 className={styles.secTitle}>{current.label}</h2>
                <p className={styles.secDesc}>{current.desc}</p>
                {section === 'theme' && (
                  <ThemeSection
                    settings={settings}
                    onSave={onSave}
                    onOpenEnvironments={() => go('environments')}
                    tab={themeTab}
                    onTab={setThemeTab}
                  />
                )}
                {section === 'layout' && <LayoutSection ui={ui} setUi={setUi} zone={zone} onZone={setZone} />}
                {section === 'messages' && (
                  <>
                    <MessagesSection settings={settings} onSave={onSave} />
                    {(FEATURE_OTHER_BROKERS || FEATURE_QUEUE_STORAGE) && (
                      <SnapshotSettings settings={settings} onSave={onSave} environments={environments} connections={connections} />
                    )}
                  </>
                )}
                {section === 'environments' && (
                  <EnvironmentsSection
                    environments={environments}
                    connections={connections}
                    untagged={untagged}
                    onSave={onSaveEnvironment}
                    onDelete={onDeleteEnvironment}
                    onSaveUntagged={onSaveUntagged}
                    initialOpen={initialEnvironment}
                  />
                )}
                {FEATURE_ACCOUNTS && section === 'account' && <AccountSection />}
                {FEATURE_ENTRA && section === 'azure' && <AzureAccountsSection connections={connections} />}
                {FEATURE_AI && section === 'ai' && (
                  <AiSection environments={environments} connections={connections} onTagConnection={onTagConnection} />
                )}
                {!FEATURE_AI && current.id === 'ai' && (
                  <SettingCard
                    icon={<Sparkle20Regular />}
                    title={
                      <span className={styles.soonTitle}>
                        Coming in a future version
                        <SoonChip pro />
                      </span>
                    }
                    description="Your assistants will list your connections and queues, read messages and run your local brokers. PROD stays locked, keys never leave Ridestack, and every request shows in an activity log."
                  />
                )}
                {section === 'privacy' && <PrivacySection settings={settings} onSave={onSave} />}
                {section === 'backup' && <BackupSection operationRunning={operationRunning} />}
                {section === 'about' && <AboutSection />}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
