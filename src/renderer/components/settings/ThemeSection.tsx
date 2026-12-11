import { useState, type CSSProperties } from 'react';
import {
  Button,
  ColorSwatch,
  FluentProvider,
  Input,
  MessageBar,
  MessageBarBody,
  Switch,
  SwatchPicker,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  ArrowClockwise16Regular,
  ArrowDownload16Regular,
  ArrowDownload20Regular,
  ArrowReset20Regular,
  ArrowUpload20Regular,
  Channel16Regular,
  Checkmark16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Color20Regular,
  ColorBackground20Regular,
  DarkTheme20Regular,
  Delete16Regular,
  ErrorCircle16Regular,
  FolderOpen16Regular,
  Info16Regular,
  Live16Regular,
  Mail16Regular,
  Search16Regular,
  Settings16Regular,
  TextBulletListSquare16Regular,
  TextDensity20Regular,
  Warning16Regular,
  WeatherSunny16Regular,
  WindowWrench20Regular,
} from '@fluentui/react-icons';
import type { AppSettings, UiSettings } from '../../hooks/useSettings';
import { Segmented } from '../Segmented';
import { appTokens } from '../../theme/appTokens';
import { useAppearance } from '../../hooks/useResolvedTheme';
import { useSaveFile } from '../../hooks/useSaveFile';
import { useErrors } from '../../hooks/useErrors';
import { isAppMarker } from '../../legacyStorage';
import {
  ACCENTS,
  ATTN_COLORS,
  CODE_PALETTES,
  DEFAULT_LOOK,
  HIT_COLORS,
  LOOK_PRESETS,
  buildLook,
  contrastRatio,
  nearColors,
  normalizeLook,
  sameLook,
  sameTheme,
  type BuiltLook,
  type CodePaletteId,
  type LookSettings,
} from '../../theme/look';
import { SettingCard, Tile, useMiniStyles, useSettingsStyles } from './parts';
import { electronAPI } from '../../electronApi';

export type ThemeTab = 'themes' | 'accent' | 'signals' | 'body' | 'surfaces';

const useStyles = makeStyles({
  previews: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px', marginBottom: '8px' },
  previewHead: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' },
  lookName: { fontWeight: tokens.fontWeightSemibold },
  tabs: { margin: '12px 0 12px -8px' },
  swatches: { flexWrap: 'wrap' },
  hexRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  colorInput: {
    width: '36px',
    height: '32px',
    padding: 0,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    cursor: 'pointer',
  },
  hex: { width: '120px', fontFamily: 'Consolas, "Cascadia Code", monospace' },
  ramp: { display: 'flex', borderRadius: tokens.borderRadiusMedium, overflow: 'hidden', height: '24px', maxWidth: '520px' },
  rampCell: { flex: 1 },
  note: { display: 'flex', alignItems: 'center', gap: '6px', margin: 0, fontSize: tokens.fontSizeBase200 },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  warn: { color: tokens.colorPaletteMarigoldForeground1 },
  muted: { color: tokens.colorNeutralForeground3 },
  info: { color: tokens.colorNeutralForeground3 },
  // A setting inside a card: text on the left, its switch or swatches on the right.
  subRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 16px',
    padding: '10px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  subText: { flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column' },
  subDesc: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  sample: { flexShrink: 0, fontSize: tokens.fontSizeBase200 },
  sampleAttn: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '18px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${appTokens.attnBorder}`,
    backgroundColor: appTokens.attnBackground,
    color: appTokens.attnForeground,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
  },
  sampleHit: { backgroundColor: appTokens.hit, color: 'inherit', borderRadius: tokens.borderRadiusSmall, padding: '0 2px' },
  code: {
    display: 'block',
    padding: '10px',
    fontFamily: 'Consolas, "Cascadia Code", monospace',
    fontSize: '11px',
    lineHeight: '16px',
    whiteSpace: 'pre',
    textAlign: 'left',
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '20px' },
  linkBtn: { minWidth: 0, padding: '0 2px', height: 'auto', verticalAlign: 'baseline' },
});

interface Props {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onOpenEnvironments: () => void;
  /** The tab shown (kept by the page, so a search result can pick it). */
  tab: ThemeTab;
  onTab: (tab: ThemeTab) => void;
}

/** Settings › Theme & colors: mode, ready-made themes, and every colour, with a live preview. */
export function ThemeSection({ settings, onSave, onOpenEnvironments, tab, onTab: setTab }: Props) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const mini = useMiniStyles();
  const saveFile = useSaveFile();
  const { report } = useErrors();
  const { built, accent } = useAppearance();
  const ui = settings.ui;
  const look = settings.look;
  const setUi = (next: UiSettings): void => onSave({ ...settings, ui: next });
  const setLook = (patch: Partial<LookSettings>): void => onSave({ ...settings, look: { ...look, ...patch } });
  const [hexText, setHexText] = useState(look.accent);
  const [hexFor, setHexFor] = useState(look.accent);
  if (hexFor !== look.accent) {
    setHexFor(look.accent);
    setHexText(look.accent);
  }
  const hexValid = /^#[0-9a-fA-F]{6}$/.test(hexText.trim());

  const preset = LOOK_PRESETS.find((p) => sameTheme(look, p.look));
  const raw = contrastRatio('#ffffff', accent);
  const used = contrastRatio('#ffffff', built.ramp[80]);
  const clash = nearColors(look.attn, accent);

  const [exported, setExported] = useState<string | null>(null);
  const exportTheme = async (): Promise<void> => {
    const name = `ridestack-theme-${(preset?.id ?? 'custom').toLowerCase()}.json`;
    setExported(null);
    const result = await saveFile(name, JSON.stringify({ app: 'ridestack', kind: 'theme', version: 1, look }, null, 2), 'the theme');
    if (result.saved) setExported(name);
  };
  // Rows of a density tile: as many as fit at that height.
  const densityPreview = (row: number) => (
    <span className={mini.win} style={{ gridTemplateColumns: '1fr', gridTemplateRows: 'auto', alignContent: 'start', gap: row === 36 ? 6 : 3 }}>
      {Array.from({ length: row === 36 ? 4 : 6 }, (_, i) => (
        <span key={i} style={{ height: row === 36 ? 8 : 6, borderRadius: 2, backgroundColor: i === 1 ? built.ramp[80] : 'currentColor', opacity: i === 1 ? 1 : 0.25 }} />
      ))}
    </span>
  );
  const importTheme = async (): Promise<void> => {
    try {
      const result = await electronAPI.showOpenDialog();
      if (result.canceled || !result.content) return;
      const data = JSON.parse(result.content) as { app?: string; kind?: string; look?: unknown };
      // A theme saved under the app's former name (Busrider) says so.
      if (!isAppMarker(data.app) || data.kind !== 'theme' || !data.look) {
        throw new Error('This file is not a Ridestack theme.');
      }
      onSave({ ...settings, look: normalizeLook(data.look) });
    } catch (e) {
      report(e, { source: 'app', message: 'Could not open the theme file', op: 'openThemeFile', toast: { title: 'Couldn’t open the theme file' } });
    }
  };

  const modeWindow = (dark: boolean) => (
    <span
      className={mini.win}
      style={{ gridTemplateColumns: '24% 1fr', gridTemplateRows: '14% 1fr', backgroundColor: dark ? '#1f1f1f' : '#f5f5f5' }}
    >
      <span style={{ gridColumn: '1 / 3', borderRadius: 2, backgroundColor: dark ? '#2b2b2b' : '#ffffff' }} />
      <span style={{ borderRadius: 2, backgroundColor: dark ? '#292929' : '#fafafa' }} />
      <span style={{ borderRadius: 2, backgroundColor: dark ? '#141414' : '#ffffff', display: 'grid', placeItems: 'center' }}>
        <span style={{ width: '50%', height: 6, borderRadius: 3, backgroundColor: built.ramp[80] }} />
      </span>
    </span>
  );

  return (
    <>
      <div className={styles.previewHead}>
        <span className={styles.lookName}>{preset ? `${preset.name} theme` : 'Your own theme'}</span>
        <span className={styles.muted}>Preview in both modes. It changes as you adjust anything below.</span>
      </div>
      <div className={styles.previews}>
        <LookPreview built={built} mode="dark" density={look.density} />
        <LookPreview built={built} mode="light" density={look.density} />
      </div>

      <TabList
        className={styles.tabs}
        aria-label="Theme options"
        selectedValue={tab}
        onTabSelect={(_, d) => setTab(d.value as ThemeTab)}
      >
        <Tab value="themes" icon={<DarkTheme20Regular />}>
          Themes
        </Tab>
        <Tab value="accent" icon={<Color20Regular />}>
          Accent color
        </Tab>
        <Tab value="signals" icon={<Info16Regular />}>
          Signal colors
        </Tab>
        <Tab value="body" icon={<WindowWrench20Regular />}>
          Message body
        </Tab>
        <Tab value="surfaces" icon={<ColorBackground20Regular />}>
          Backgrounds &amp; density
        </Tab>
      </TabList>

      {tab === 'themes' && (
        <>
          <h3 className={s.groupTitle} style={{ marginTop: 0 }}>
            Mode
          </h3>
          <p className={s.hint} style={{ marginBottom: 8 }}>
            Dark, light, or the same as Windows. Colors below apply to both.
          </p>
          <div className={s.tiles}>
            <Tile selected={ui.theme === 'dark'} onClick={() => setUi({ ...ui, theme: 'dark' })} label="Dark" preview={modeWindow(true)} />
            <Tile selected={ui.theme === 'light'} onClick={() => setUi({ ...ui, theme: 'light' })} label="Light" preview={modeWindow(false)} />
            <Tile
              selected={ui.theme === 'system'}
              onClick={() => setUi({ ...ui, theme: 'system' })}
              label="Same as Windows"
              preview={
                <span className={mini.win} style={{ gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr', padding: 0, gap: 0 }}>
                  {modeWindow(true)}
                  {modeWindow(false)}
                </span>
              }
            />
          </div>
          <h3 className={s.groupTitle}>Ready-made themes</h3>
          <p className={s.hint} style={{ marginBottom: 8 }}>
            A starting point. Every color stays adjustable in the other tabs.
          </p>
          <div className={s.tiles}>
            {LOOK_PRESETS.map((p) => {
              const ramp = buildLook(p.look, p.look.accent).ramp;
              return (
                <Tile
                  key={p.id}
                  selected={preset?.id === p.id}
                  onClick={() => onSave({ ...settings, look: { ...p.look, density: look.density } })}
                  label={p.name}
                  sublabel={p.desc}
                  preview={
                    <span className={mini.win} style={{ gridTemplateColumns: '28% 1fr', gridTemplateRows: '16% 1fr' }}>
                      <span style={{ gridColumn: '1 / 3', borderRadius: 2, backgroundColor: ramp[80] }} />
                      <span style={{ borderRadius: 2, backgroundColor: ramp[20] }} />
                      <span style={{ borderRadius: 2, backgroundColor: ramp[40], display: 'grid', placeItems: 'center' }}>
                        <span style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: p.look.attn }} />
                      </span>
                    </span>
                  }
                />
              );
            })}
          </div>
        </>
      )}

      {tab === 'accent' && (
        <div className={s.stack}>
          <SettingCard
            icon={<Color20Regular />}
            title="Accent color"
            description="Buttons, selection, tabs, links and switches. Ridestack works out the darker and lighter shades for both modes."
          >
            <div className={styles.subRow}>
              <div className={styles.subText}>
                <label htmlFor="sw-windows">Follow the Windows accent color</label>
                <span className={styles.subDesc}>Changes along with Windows. Turn it off to pick your own.</span>
              </div>
              <Switch
                id="sw-windows"
                checked={look.followWindows}
                label={look.followWindows ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setLook({ followWindows: d.checked })}
              />
            </div>
            <SwatchPicker
              className={styles.swatches}
              aria-label="Accent colors"
              shape="circular"
              size="medium"
              selectedValue={look.followWindows ? undefined : look.accent}
              onSelectionChange={(_, d) => setLook({ accent: d.selectedValue, followWindows: false })}
            >
              {ACCENTS.map(([hex, name]) => (
                <ColorSwatch key={hex} color={hex} value={hex} aria-label={name} disabled={look.followWindows} />
              ))}
            </SwatchPicker>
            <div className={styles.hexRow}>
              <label className={styles.muted} htmlFor="accent-hex">
                Any color
              </label>
              <input
                type="color"
                className={styles.colorInput}
                aria-label="Pick any color"
                value={look.accent}
                disabled={look.followWindows}
                onChange={(e) => setLook({ accent: e.target.value.toLowerCase(), followWindows: false })}
              />
              <Input
                id="accent-hex"
                className={styles.hex}
                value={hexText}
                disabled={look.followWindows}
                onChange={(_, d) => {
                  setHexText(d.value);
                  if (/^#[0-9a-fA-F]{6}$/.test(d.value.trim())) setLook({ accent: d.value.trim().toLowerCase() });
                }}
              />
              {!hexValid && <span className={styles.warn}>Use the form #RRGGBB.</span>}
            </div>
            <p className={s.hint}>Shades used</p>
            <div className={styles.ramp} aria-label="Shades of the accent">
              {Object.entries(built.ramp).map(([shade, hex]) => (
                <span key={shade} className={styles.rampCell} title={`${shade} · ${hex}`} style={{ backgroundColor: hex }} />
              ))}
            </div>
            <p className={mergeClasses(styles.note, raw >= 4.5 ? styles.ok : look.readable ? styles.info : styles.warn)}>
              {raw >= 4.5 ? <Checkmark16Regular /> : look.readable ? <Info16Regular /> : <Warning16Regular />}
              {raw >= 4.5
                ? `White text on this color: ${raw.toFixed(1)}:1. Easy to read.`
                : look.readable
                  ? `Too light for white text (${raw.toFixed(1)}:1). Buttons and selections use a darker shade: ${used.toFixed(1)}:1.`
                  : `Too light for white text: ${raw.toFixed(1)}:1. Turn on “Keep text readable”.`}
            </p>
          </SettingCard>
          <SettingCard
            title="Keep text readable"
            description="Use a darker shade wherever white text sits on the accent, so it keeps a contrast of 4.5:1 or more."
            control={
              <Switch
                checked={look.readable}
                label={look.readable ? 'On' : 'Off'}
                labelPosition="before"
                onChange={(_, d) => setLook({ readable: d.checked })}
              />
            }
          />
        </div>
      )}

      {tab === 'signals' && (
        <div className={s.stack}>
          <SettingCard
            icon={<Info16Regular />}
            title="Signal colors"
            description="Colors that ask for attention. Keep them apart from the accent and from each other."
          >
            <div className={styles.subRow}>
              <div className={styles.subText}>
                <span>Dead-letters</span>
                <span className={styles.subDesc}>Counts and reasons that need a look.</span>
              </div>
              <span className={styles.sample}>
                <span className={styles.sampleAttn}>5 dead-letter</span>
              </span>
              <SwatchPicker
                aria-label="Dead-letters"
                shape="circular"
                selectedValue={look.attn}
                onSelectionChange={(_, d) => setLook({ attn: d.selectedValue })}
              >
                {ATTN_COLORS.map(([hex, name]) => (
                  <ColorSwatch key={hex} color={hex} value={hex} aria-label={name} />
                ))}
              </SwatchPicker>
            </div>
            <div className={styles.subRow}>
              <div className={styles.subText}>
                <span>Search highlight</span>
                <span className={styles.subDesc}>The part of a name that matches your search.</span>
              </div>
              <span className={styles.sample}>
                orders_<mark className={styles.sampleHit}>eu</mark>_archive
              </span>
              <SwatchPicker
                aria-label="Search highlight"
                shape="circular"
                selectedValue={look.hit}
                onSelectionChange={(_, d) => setLook({ hit: d.selectedValue })}
              >
                {HIT_COLORS.map(([hex, name]) => (
                  <ColorSwatch key={hex} color={hex} value={hex} aria-label={name} />
                ))}
              </SwatchPicker>
            </div>
          </SettingCard>
          <p className={mergeClasses(styles.note, styles.muted)}>
            <Info16Regular />
            The colours of environments, PROD included, are set in
            <Button className={styles.linkBtn} appearance="transparent" size="small" onClick={onOpenEnvironments}>
              Environments
            </Button>
          </p>
          {clash && (
            <MessageBar intent="warning">
              <MessageBarBody>Dead-letters are close to the accent color: they may not stand out.</MessageBarBody>
            </MessageBar>
          )}
        </div>
      )}

      {tab === 'body' && (
        <SettingCard
          icon={<WindowWrench20Regular />}
          title="Message body colors"
          description="Colors of keys, text, numbers and true / false when a body is JSON."
        >
          <div className={s.tiles} role="group" aria-label="Message body colors">
            {(Object.keys(CODE_PALETTES) as CodePaletteId[]).map((id) => {
              const mode = settings.ui.theme === 'light' ? 'light' : 'dark';
              const c = CODE_PALETTES[id][mode];
              const bg = mode === 'dark' ? '#1f1f1f' : '#fafafa';
              const punc = mode === 'dark' ? '#adadad' : '#616161';
              return (
                <Tile
                  key={id}
                  selected={look.code === id}
                  onClick={() => setLook({ code: id })}
                  label={CODE_PALETTES[id].name}
                  preview={
                    <span className={styles.code} style={{ backgroundColor: bg, color: punc, height: '100%' }}>
                      {'{ '}
                      <span style={{ color: c.key }}>"id"</span>: <span style={{ color: c.num }}>42</span>,{'\n  '}
                      <span style={{ color: c.key }}>"ville"</span>: <span style={{ color: c.str }}>"Lyon"</span>,{'\n  '}
                      <span style={{ color: c.key }}>"ok"</span>: <span style={{ color: c.bool }}>true</span>
                      {' }'}
                    </span>
                  }
                />
              );
            })}
          </div>
        </SettingCard>
      )}

      {tab === 'surfaces' && (
        <div className={s.stack}>
          <SettingCard
            icon={<ColorBackground20Regular />}
            title="Background tint"
            description="Mix a touch of the accent into the backgrounds, like Mica in Windows."
            control={
              <Segmented
                label="Background tint"
                value={look.tint}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'subtle', label: 'Subtle' },
                  { value: 'strong', label: 'Strong' },
                ]}
                onChange={(v) => setLook({ tint: v })}
              />
            }
          />
          <SettingCard
            icon={<DarkTheme20Regular />}
            title="Contrast"
            description="Stronger borders and darker secondary text, easier to read in a bright room."
            control={
              <Segmented
                label="Contrast"
                value={look.contrast}
                options={[
                  { value: 'standard', label: 'Standard' },
                  { value: 'high', label: 'Higher' },
                ]}
                onChange={(v) => setLook({ contrast: v })}
              />
            }
          />
          <SettingCard
            icon={<TextDensity20Regular />}
            title="Density"
            description="Row height in the entity list and the message list."
          >
            <div className={s.tiles} role="group" aria-label="Density">
              <Tile
                selected={look.density === 'comfortable'}
                onClick={() => setLook({ density: 'comfortable' })}
                label="Comfortable"
                sublabel="36 px rows"
                preview={densityPreview(36)}
              />
              <Tile
                selected={look.density === 'compact'}
                onClick={() => setLook({ density: 'compact' })}
                label="Compact"
                sublabel="28 px rows, more on screen"
                preview={densityPreview(28)}
              />
            </div>
          </SettingCard>
        </div>
      )}

      <div className={styles.actions}>
        <Button icon={<ArrowDownload20Regular />} onClick={() => void exportTheme()}>
          Export theme…
        </Button>
        <Button icon={<ArrowUpload20Regular />} onClick={() => void importTheme()}>
          Import theme…
        </Button>
        <Button
          icon={<ArrowReset20Regular />}
          appearance="subtle"
          disabled={sameLook(look, DEFAULT_LOOK)}
          onClick={() => onSave({ ...settings, look: DEFAULT_LOOK })}
        >
          Reset to Ridestack
        </Button>
        {exported && <span className={mergeClasses(styles.note, styles.muted)}>Saved as {exported}</span>}
      </div>
    </>
  );
}

// --- Preview ------------------------------------------------------------------

/** Row heights of the preview's lists: the window's (32/26 and 36/28 px) at about half size. */
const PREVIEW_ROWS: Record<LookSettings['density'], { entity: number; message: number }> = {
  comfortable: { entity: 18, message: 20 },
  compact: { entity: 15, message: 16 },
};

/** Narrower than this, the preview drops the message panel. */
const PREVIEW_NARROW = '@container (max-width: 400px)';

const selectionPill = {
  content: '""',
  position: 'absolute',
  left: 0,
  top: '50%',
  width: '2px',
  height: '8px',
  marginTop: '-4px',
  borderRadius: tokens.borderRadiusCircular,
  backgroundColor: tokens.colorCompoundBrandStroke,
} as const;

const usePreviewStyles = makeStyles({
  frame: {
    display: 'grid',
    gridTemplateRows: '22px 24px minmax(0, 1fr) 16px',
    height: '236px',
    containerType: 'inline-size',
    borderRadius: tokens.borderRadiusLarge,
    overflow: 'hidden',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: '10px',
    lineHeight: '14px',
    textAlign: 'left',
    cursor: 'default',
    userSelect: 'none',
  },
  // Title bar: the app, the connection tabs, settings.
  titleBar: {
    display: 'flex',
    alignItems: 'stretch',
    gap: '2px',
    minWidth: 0,
    padding: '0 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  appName: {
    alignSelf: 'center',
    paddingRight: '8px',
    marginRight: '2px',
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    fontWeight: tokens.fontWeightSemibold,
  },
  tab: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
    padding: '0 6px',
    color: tokens.colorNeutralForeground2,
  },
  // A selected tab: bold, with a brand line under it.
  tabOn: {
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
    '::after': {
      content: '""',
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: '2px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
  },
  close: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  prod: {
    padding: '0 3px',
    borderRadius: '3px',
    backgroundColor: tokens.colorPaletteRedBackground2,
    color: tokens.colorPaletteRedForeground2,
    fontSize: '8px',
    lineHeight: '11px',
    fontWeight: tokens.fontWeightSemibold,
  },
  titleEnd: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginLeft: 'auto',
    paddingLeft: '6px',
    color: tokens.colorNeutralForeground2,
  },
  icon: { width: '11px', height: '11px', flexShrink: 0 },
  smallIcon: { width: '8px', height: '8px', flexShrink: 0 },
  // Command bar: New message, then the entity's commands.
  commandBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '9px',
    minWidth: 0,
    padding: '0 6px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground2,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  split: { display: 'inline-flex', gap: '1px', flexShrink: 0 },
  primary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    height: '16px',
    padding: '0 6px',
    borderRadius: '3px 0 0 3px',
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontWeight: tokens.fontWeightSemibold,
  },
  primaryMenu: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0 3px',
    borderRadius: '0 3px 3px 0',
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
  },
  command: { display: 'inline-flex', alignItems: 'center', gap: '3px' },
  divider: { width: '1px', height: '12px', flexShrink: 0, backgroundColor: tokens.colorNeutralStroke2 },
  commandEnd: { marginLeft: 'auto' },
  body: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 31%) minmax(0, 1fr) minmax(0, 31%)',
    minHeight: 0,
    [PREVIEW_NARROW]: { gridTemplateColumns: 'minmax(0, 42%) minmax(0, 1fr)' },
  },
  // Sidebar: search, health tiles, sections of entities with their counts in columns.
  side: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    minWidth: 0,
    padding: '6px 4px 0',
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    overflow: 'hidden',
  },
  search: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    height: '17px',
    flexShrink: 0,
    margin: '0 2px',
    padding: '0 5px',
    boxSizing: 'border-box',
    borderRadius: '3px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  muted: { color: tokens.colorNeutralForeground3 },
  tiles: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', flexShrink: 0, margin: '1px 2px 2px' },
  tile: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    minWidth: 0,
    height: '28px',
    padding: '0 5px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: 'hidden',
  },
  tileTop: {
    display: 'flex',
    alignItems: 'center',
    gap: '3px',
    fontSize: '11px',
    lineHeight: '13px',
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
  tileLabel: {
    fontSize: '8px',
    lineHeight: '10px',
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  attn: { color: 'var(--pv-attn-fg)' },
  section: {
    display: 'flex',
    alignItems: 'center',
    gap: '3px',
    height: '14px',
    flexShrink: 0,
    padding: '0 3px',
    color: tokens.colorNeutralForeground3,
    fontSize: '8px',
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
  },
  sectionCount: { color: tokens.colorNeutralForeground4, fontWeight: tokens.fontWeightRegular },
  entity: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flexShrink: 0,
    minWidth: 0,
    padding: '0 4px',
    borderRadius: '3px',
  },
  entityOn: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    fontWeight: tokens.fontWeightSemibold,
    '::before': selectionPill,
  },
  entityIcon: { width: '10px', height: '10px', flexShrink: 0, color: tokens.colorNeutralForeground3 },
  entityIconOn: { color: tokens.colorCompoundBrandForeground1 },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  hit: { backgroundColor: 'var(--pv-hit)', color: 'inherit', borderRadius: '2px' },
  slots: { display: 'grid', gridTemplateColumns: '24px 16px', columnGap: '2px', flexShrink: 0 },
  slot: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '2px',
    fontSize: '9px',
    fontWeight: tokens.fontWeightRegular,
    fontVariantNumeric: 'tabular-nums',
    color: tokens.colorNeutralForeground2,
  },
  slotAttn: { color: 'var(--pv-attn-fg)', fontWeight: tokens.fontWeightSemibold },
  // The entity: its name, its tabs, its messages.
  main: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: 'hidden',
  },
  entityHead: { display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0, padding: '5px 8px 2px', minWidth: 0 },
  entityTitle: { fontSize: '12px', lineHeight: '16px', fontWeight: tokens.fontWeightSemibold },
  chip: {
    padding: '0 4px',
    borderRadius: '3px',
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: '8px',
    lineHeight: '12px',
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  tabs: {
    display: 'flex',
    alignItems: 'stretch',
    gap: '9px',
    height: '17px',
    flexShrink: 0,
    padding: '0 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground2,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  tabItem: { position: 'relative', display: 'flex', alignItems: 'center', gap: '3px' },
  count: {
    minWidth: '12px',
    padding: '0 3px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: '8px',
    lineHeight: '11px',
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'center',
  },
  countAttn: {
    border: '1px solid var(--pv-attn-border)',
    backgroundColor: 'var(--pv-attn-bg)',
    color: 'var(--pv-attn-fg)',
    lineHeight: '9px',
  },
  columns: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr) auto',
    columnGap: '6px',
    alignItems: 'center',
    height: '14px',
    flexShrink: 0,
    padding: '0 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: '8px',
    fontWeight: tokens.fontWeightSemibold,
  },
  messages: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  message: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr) auto',
    columnGap: '6px',
    alignItems: 'center',
    flexShrink: 0,
    boxSizing: 'border-box',
    padding: '0 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    whiteSpace: 'nowrap',
  },
  messageOn: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    fontWeight: tokens.fontWeightSemibold,
    '::before': selectionPill,
  },
  num: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular, fontVariantNumeric: 'tabular-nums' },
  label: { overflow: 'hidden', textOverflow: 'ellipsis' },
  time: { color: tokens.colorNeutralForeground2, fontSize: '9px' },
  listFoot: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    height: '16px',
    flexShrink: 0,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: '9px',
    whiteSpace: 'nowrap',
  },
  loadAll: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  // The message opened: its body, as JSON.
  inspector: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    minWidth: 0,
    padding: '5px 8px',
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: 'hidden',
    [PREVIEW_NARROW]: { display: 'none' },
  },
  inspTitle: {
    fontSize: '11px',
    lineHeight: '14px',
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  inspSub: {
    fontSize: '8px',
    lineHeight: '10px',
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  inspTabs: { margin: '2px -8px 0' },
  bodyMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    marginTop: '2px',
    fontSize: '8px',
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  code: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    columnGap: '6px',
    padding: '4px 6px 4px 5px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '9px',
    lineHeight: '12px',
    whiteSpace: 'pre',
    overflow: 'hidden',
  },
  gutter: { color: tokens.colorNeutralForeground4, textAlign: 'right' },
  status: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minWidth: 0,
    padding: '0 8px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: '8px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  statusItem: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  statusEnd: { marginLeft: 'auto' },
  dot: { width: '5px', height: '5px', borderRadius: '50%', flexShrink: 0, backgroundColor: tokens.colorPaletteGreenForeground1 },
});

/** A small window drawn with the theme being built, in one mode and the density chosen. */
function LookPreview({ built, mode, density }: { built: BuiltLook; mode: 'dark' | 'light'; density: LookSettings['density'] }) {
  const vars = built.vars[mode];
  const style = {
    '--pv-attn-fg': vars['--br-attn-fg'],
    '--pv-attn-bg': vars['--br-attn-bg'],
    '--pv-attn-border': vars['--br-attn-border'],
    '--pv-hit': vars['--br-hit'],
  } as CSSProperties;
  return (
    <FluentProvider
      theme={built[mode]}
      style={{ backgroundColor: 'transparent' }}
      role="img"
      aria-label={`Preview of the ${mode} mode`}
    >
      <PreviewBody
        style={style}
        rows={PREVIEW_ROWS[density]}
        json={[vars['--br-j-key'], vars['--br-j-num'], vars['--br-j-bool'], vars['--br-j-str']]}
      />
    </FluentProvider>
  );
}

const PREVIEW_ENTITIES: { name: string; pending?: number; deadLetter?: number }[] = [
  { name: 'orders', pending: 35, deadLetter: 5 },
  { name: 'orders-retry', pending: 12 },
  { name: 'order-audit', deadLetter: 2 },
];
const PREVIEW_MESSAGES = ['OrderCreated', 'OrderCreated', 'OrderCancelled', 'OrderCreated', 'OrderCreated', 'OrderCancelled', 'OrderCreated', 'OrderCreated'];
/** The first message's number, and the one opened. */
const PREVIEW_FIRST = 6;
const PREVIEW_OPEN = 7;

/** The window as it is: title bar, command bar, sidebar, messages, the message opened, status bar. */
function PreviewBody({ style, rows, json }: { style: CSSProperties; rows: { entity: number; message: number }; json: string[] }) {
  const p = usePreviewStyles();
  const [key, num, bool, str] = json;
  return (
    <div className={p.frame} style={style} aria-hidden="true">
      <div className={p.titleBar}>
        <span className={p.appName}>Ridestack</span>
        <span className={mergeClasses(p.tab, p.tabOn)}>
          dev-ns <span className={p.close}>×</span>
        </span>
        <span className={p.tab}>
          <span className={p.prod}>PROD</span> prod-ns
        </span>
        <span className={p.tab}>
          <Add16Regular className={p.icon} />
        </span>
        <span className={p.titleEnd}>
          <Settings16Regular className={p.icon} />
          <WeatherSunny16Regular className={p.icon} />
        </span>
      </div>

      <div className={p.commandBar}>
        <span className={p.split}>
          <span className={p.primary}>
            <Add16Regular className={p.icon} />
            New message
          </span>
          <span className={p.primaryMenu}>
            <ChevronDown16Regular className={p.smallIcon} />
          </span>
        </span>
        <FolderOpen16Regular className={p.icon} />
        <ArrowClockwise16Regular className={p.icon} />
        <span className={p.divider} />
        <span className={p.command}>
          <Live16Regular className={p.icon} />
          Live
        </span>
        <span className={p.command}>
          <ArrowDownload16Regular className={p.icon} />
          Load all
        </span>
        <span className={p.command}>
          <Delete16Regular className={p.icon} />
          Purge
        </span>
        <span className={mergeClasses(p.command, p.commandEnd)}>
          Namespace
          <ChevronDown16Regular className={p.smallIcon} />
        </span>
      </div>

      <div className={p.body}>
        <div className={p.side}>
          <div className={p.search}>
            <Search16Regular className={mergeClasses(p.smallIcon, p.muted)} />
            order
          </div>
          <div className={p.tiles}>
            <span className={p.tile}>
              <span className={p.tileTop}>
                <Mail16Regular className={mergeClasses(p.icon, p.muted)} />2
              </span>
              <span className={p.tileLabel}>pending</span>
            </span>
            <span className={p.tile}>
              <span className={mergeClasses(p.tileTop, p.attn)}>
                <ErrorCircle16Regular className={p.icon} />2
              </span>
              <span className={p.tileLabel}>dead-letter</span>
            </span>
          </div>
          <div className={p.section}>
            <ChevronDown16Regular className={p.smallIcon} />
            Queues <span className={p.sectionCount}>3</span>
          </div>
          {PREVIEW_ENTITIES.map((e, i) => (
            <div key={e.name} className={mergeClasses(p.entity, i === 0 && p.entityOn)} style={{ height: rows.entity }}>
              <Channel16Regular className={mergeClasses(p.entityIcon, i === 0 && p.entityIconOn)} />
              <span className={p.name}>
                <mark className={p.hit}>{e.name.slice(0, 5)}</mark>
                {e.name.slice(5)}
              </span>
              <span className={p.slots}>
                <span className={p.slot}>
                  {e.pending !== undefined && (
                    <>
                      <Mail16Regular className={mergeClasses(p.smallIcon, p.muted)} />
                      {e.pending}
                    </>
                  )}
                </span>
                <span className={mergeClasses(p.slot, p.slotAttn)}>
                  {e.deadLetter !== undefined && (
                    <>
                      <ErrorCircle16Regular className={p.smallIcon} />
                      {e.deadLetter}
                    </>
                  )}
                </span>
              </span>
            </div>
          ))}
          <div className={p.section}>
            <ChevronRight16Regular className={p.smallIcon} />
            Topics <span className={p.sectionCount}>1</span>
          </div>
        </div>

        <div className={p.main}>
          <div className={p.entityHead}>
            <span className={p.entityTitle}>orders</span>
            <span className={p.chip}>Queue</span>
          </div>
          <div className={p.tabs}>
            <span className={mergeClasses(p.tabItem, p.tabOn)}>
              Messages <span className={p.count}>35</span>
            </span>
            <span className={p.tabItem}>
              Dead-letter <span className={mergeClasses(p.count, p.countAttn)}>5</span>
            </span>
          </div>
          <div className={p.columns}>
            <span>#</span>
            <span>Label</span>
            <span>Enqueued</span>
          </div>
          <div className={p.messages}>
            {PREVIEW_MESSAGES.map((label, i) => (
              <div
                key={i}
                className={mergeClasses(p.message, PREVIEW_FIRST + i === PREVIEW_OPEN && p.messageOn)}
                style={{ height: rows.message }}
              >
                <span className={p.num}>{PREVIEW_FIRST + i}</span>
                <span className={p.label}>{label}</span>
                <span className={p.time}>09:4{i}</span>
              </div>
            ))}
          </div>
          <div className={p.listFoot}>
            Showing 35 of 35 <span className={p.loadAll}>Load all</span>
          </div>
        </div>

        <div className={p.inspector}>
          <span className={p.inspTitle}>OrderCreated</span>
          <span className={p.inspSub}>#{PREVIEW_OPEN} · Today 09:41 · 0 deliveries</span>
          <div className={mergeClasses(p.tabs, p.inspTabs)}>
            <span className={mergeClasses(p.tabItem, p.tabOn)}>Body</span>
            <span className={p.tabItem}>
              Properties <span className={p.count}>1</span>
            </span>
            <span className={p.tabItem}>System</span>
          </div>
          <div className={p.bodyMeta}>
            <span className={p.chip}>JSON</span>
            application/json
          </div>
          <div className={p.code}>
            <span className={p.gutter}>{'1\n2\n3\n4\n5'}</span>
            <span>
              {'{\n  '}
              <span style={{ color: key }}>"id"</span>: <span style={{ color: num }}>1207</span>,{'\n  '}
              <span style={{ color: key }}>"ok"</span>: <span style={{ color: bool }}>true</span>,{'\n  '}
              <span style={{ color: key }}>"city"</span>: <span style={{ color: str }}>"Lyon"</span>
              {'\n}'}
            </span>
          </div>
        </div>
      </div>

      <div className={p.status}>
        <span className={p.statusItem}>
          <span className={p.dot} />
          Connected · dev-ns
        </span>
        <span>Azure Service Bus</span>
        <span>3 queues · 1 topic</span>
        <span className={mergeClasses(p.statusItem, p.statusEnd)}>
          <TextBulletListSquare16Regular className={p.smallIcon} />
          Activity log
        </span>
      </div>
    </div>
  );
}
