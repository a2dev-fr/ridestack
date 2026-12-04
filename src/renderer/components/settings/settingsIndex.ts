// What Settings' "Find a setting" knows, and the command bar's search box too (4A, lot 4):
// each setting, where it opens (its section, a part of the window, a theme tab) and its words.
import { ZONES, type ZoneId } from './LayoutSection';
import type { ThemeTab } from './ThemeSection';
import { FEATURE_ACCOUNTS, FEATURE_AI, FEATURE_ENTRA, FEATURE_LOCAL_BROKERS, FEATURE_OTHER_BROKERS, FEATURE_QUEUE_STORAGE, FEATURE_STANDBY } from '../../../shared/features';

export type SettingsSectionId =
  | 'account'
  | 'theme'
  | 'layout'
  | 'messages'
  | 'environments'
  | 'azure'
  | 'ai'
  | 'privacy'
  | 'backup'
  | 'about';

/** Sections of features this build doesn't have yet: marked Soon, hidden with upcoming features off. */
export const SOON: ReadonlySet<SettingsSectionId> = new Set<SettingsSectionId>(FEATURE_AI ? [] : ['ai']);

/** A search result: where it opens (section, part of the window, theme tab) and its words. */
export interface IndexEntry {
  section: SettingsSectionId;
  zone?: ZoneId;
  themeTab?: ThemeTab;
  title: string;
  desc: string;
  words: string;
}

const entry = (
  section: SettingsSectionId,
  zone: ZoneId | '',
  themeTab: ThemeTab | '',
  title: string,
  desc: string,
  words: string,
): IndexEntry => ({ section, zone: zone || undefined, themeTab: themeTab || undefined, title, desc, words });

/** Every setting "Find a setting" knows, as on the design; the parts of the window follow. */
export const SETTINGS_INDEX: IndexEntry[] = [
  entry('theme', '', 'themes', 'Mode', 'Dark, light or the same as Windows', 'dark light windows system mode'),
  entry('theme', '', 'themes', 'Ready-made themes', 'Ridestack, Azure, Forest, Grape, Ember, Graphite', 'preset theme palette ready made'),
  entry('theme', '', 'accent', 'Accent color', 'Buttons, selection, tabs, links', 'accent color colour brand custom hex windows'),
  entry('theme', '', 'accent', 'Keep text readable', 'Contrast of white text on the accent', 'contrast readable accessibility wcag'),
  entry('environments', '', '', 'Environment colours', 'PROD and the environments you created', 'prod production environment colour color tag rec local'),
  entry('environments', '', '', 'What Ridestack may change', 'Read only, Messages, or Messages and entities, per environment', 'safety read only lock locked protect production prod send purge change level allow write'),
  entry('environments', '', '', 'No environment', 'Rules of connections without an environment', 'untagged none no environment pasted once rules'),
  entry('environments', '', '', 'New environment', 'REC, QA, Staging…', 'new environment tag create'),
  entry('environments', '', '', 'Theme of an environment', 'Its tabs dark, light or with their own accent: PROD in red', 'theme dark light mode accent colour color prod production environment tab look'),
  ...(FEATURE_ENTRA
    ? [
        entry('azure', '', '', 'Azure accounts', 'Microsoft Entra ID accounts, sign in and remove', 'entra azure ad active directory microsoft account sign in sign out remove delete forget tenant directory rbac role'),
      ]
    : []),
  entry('theme', '', 'signals', 'Dead-letter color', 'Color of counts that need a look', 'dead-letter attention warning orange'),
  entry('theme', '', 'signals', 'Search highlight', 'Color of matches in names', 'search highlight match yellow'),
  entry('theme', '', 'body', 'Message body colors', 'JSON keys, text, numbers', 'json syntax code body highlight colors'),
  entry('theme', '', 'surfaces', 'Background tint', 'A touch of the accent in the backgrounds', 'background tint mica'),
  entry('theme', '', 'surfaces', 'Contrast', 'Stronger borders and text', 'contrast high borders accessibility'),
  entry('theme', '', 'surfaces', 'Density', 'Comfortable or compact rows', 'density compact rows spacing'),
  entry('theme', '', '', 'Export or import a theme', 'Share it with the team', 'export import theme file share'),
  entry('layout', '', '', 'Message details', 'On the right or at the bottom', 'panel dock right bottom properties body'),
  entry('layout', '', '', 'Upcoming features', 'Buttons marked Soon', 'soon beta preview'),
  entry('layout', '', '', 'Show keyboard shortcuts on buttons', 'A command’s keys next to its name: F5 on Run, Ctrl S on Save', 'keyboard shortcuts keys hotkeys hints buttons f5 ctrl'),
  entry('layout', '', '', 'Copy as… in the right-click menu', 'Copy a value in UPPERCASE, lowercase, camelCase, as a SQL literal', 'copy as uppercase lowercase case camelcase snake kebab title right-click context menu clipboard'),
  entry('layout', '', '', 'Show where I am in the tab’s bar', 'The tab’s bar starts with its environment, connection and entity', 'breadcrumb crumbs location environment connection entity namespace menu tab bar'),
  entry('layout', '', '', 'Tabs: horizontal or vertical', 'A row under the command bar, or a rail on the left', 'vertical horizontal tabs rail row left side orientation line stops window tab actions'),
  entry('layout', '', '', 'Fold the rail on narrow windows', 'Under 1,100 px, the rail keeps its stops', 'fold rail narrow small window vertical tabs collapse mini icons'),
  entry('layout', '', '', 'Stack tabs by environment', 'PROD, RECETTE, DEV… each in its colour, folded', 'stack stacks tabs environment group fold collapse prod dev recette row tab actions'),
  entry('layout', '', '', 'Confirm finished actions', 'A card when a purge or a bulk action ends', 'receipt confirm confirmation done toast card purge delete resubmit move count'),
  entry('layout', '', '', 'Feedback & roadmap', 'On the start page', 'feedback roadmap vote idea bug rate rating stars'),
  entry('layout', '', '', 'Ask me to rate new versions', 'Once per version, on the start page', 'rate rating stars review ask version'),
  ...(FEATURE_ENTRA
    ? [
        entry('layout', '', '', 'Your Azure on the start page', 'What your Azure account sees, not saved yet', 'azure entra microsoft account namespaces storage start page hide strip'),
        entry('layout', '', '', 'Suggest signing in with Entra ID', 'When connections hold an Azure key', 'entra microsoft azure account sign in key invitation not now'),
      ]
    : []),
  ...(FEATURE_LOCAL_BROKERS
    ? [
        entry('layout', '', '', 'Local brokers', 'Service Bus emulators run by Ridestack', 'local emulator localhost broker namespace offline'),
        entry('layout', '', '', 'Icon in the notification area', 'Ridestack by the clock (Windows)', 'tray notification area system clock taskbar icon menu'),
      ]
    : []),
  entry('layout', '', '', 'Starting point', 'Complete or Classic', 'preset classic complete default layout'),
  entry('messages', '', '', 'Messages per page', 'Read when you open an entity', 'page batch size scroll lazy load'),
  entry('messages', '', '', 'Message time zone', 'UTC or local time for messages and date filters', 'timezone enqueued purge'),
  entry('messages', '', '', 'Live refresh', 'How often Live checks', 'live tail interval poll ms milliseconds refresh'),
  entry('messages', '', '', 'Load all, per request', 'How many messages per request', 'bulk batch size request speed'),
  ...(FEATURE_OTHER_BROKERS
    ? [
        entry('messages', '', '', 'Messages per snapshot read', 'RabbitMQ: how many a read takes and hands back', 'rabbitmq snapshot read size take hand back'),
        entry('messages', '', '', 'Ask before a snapshot read', 'RabbitMQ: per environment, always on PROD', 'rabbitmq snapshot ask confirm warning prod environment'),
      ]
    : FEATURE_QUEUE_STORAGE
      ? [entry('messages', '', '', 'Ask before reading the rest', 'Azure Queue Storage: per environment, always on PROD', 'queue storage read the rest ask confirm remember prod environment')]
      : []),
  entry('environments', '', '', 'Ask to type the entity name', 'On for PROD, per environment', 'prod production confirm confirmation type name purge delete switch safety'),
  entry('environments', '', '', 'Message actions', 'Send, resubmit, delete, purge: per environment', 'delete move resubmit select bulk send resend purge safety message actions'),
  entry('environments', '', '', 'Entity management', 'Create, edit, delete entities: per environment', 'create edit delete queue topic subscription rule import safety entity management'),
  ...(FEATURE_ACCOUNTS
    ? [
        entry('account', '', '', 'Account', 'Sign in for Ridestack Pro', 'account sign in login sign out profile email github microsoft'),
        entry('account', '', '', 'Ridestack Pro', 'Plan, free months, subscription', 'pro plan subscription trial free months price pay billing licence license'),
        entry('account', '', '', 'This computer', 'Up to 3 computers per account', 'computer device offline licence license'),
      ]
    : []),
  entry('ai', '', '', 'AI assistants (MCP)', 'Let Claude, Codex or Antigravity read your queues and messages, and ask for changes you approve', 'ai assistant mcp claude codex antigravity gemini agent llm server pause stop'),
  ...(FEATURE_AI
    ? [
        entry('ai', '', '', 'Connect an assistant', 'Claude Desktop, Claude Code, Codex, Cursor, OpenCode, Antigravity, Antigravity CLI', 'mcp config configuration claude desktop code codex cursor opencode antigravity agy cli command relay add to claude desktop mcp.json'),
        ...(FEATURE_STANDBY
          ? [entry('ai', '', '', 'Assistant on standby', 'One command: Claude Code, Codex, Cursor CLI, OpenCode or Antigravity CLI waits for Ridestack’s requests', 'standby wait agent claude code codex cursor opencode antigravity agy channel terminal windows terminal request queue permission send to claude code')]
          : []),
        entry('ai', '', '', 'AI access by environment', 'PROD locked, read, read & change or not shared, per environment', 'ai mcp environment policy prod dev access share lock change'),
        entry('ai', '', '', 'AI and production', 'Unlock duration, lock again when Windows locks, access requests', 'ai mcp production prod unlock duration lock windows request listen key'),
        entry('ai', '', '', 'Test the AI connection', 'Start the relay as an assistant would', 'ai mcp test connection relay check'),
        entry('ai', '', '', 'Stop all AI access', 'Turn the server off and lock everything', 'ai mcp stop emergency off kill'),
        entry('ai', '', '', 'AI activity', 'Every request of an assistant, with what it asked: filter, export', 'ai activity log history requests mcp export client'),
        entry('ai', '', '', 'AI access per connection', 'Read, read & change, not shared, PROD locked or unlocked for a while', 'ai mcp access connection share lock unlock prod production not shared write change approve'),
      ]
    : []),
  entry('privacy', '', '', 'Usage statistics', 'What is sent and what is not, only if you agree', 'statistics telemetry aptabase analytics anonymous consent privacy policy'),
  entry('privacy', '', '', 'Error statistics', 'Which errors happen, never their text, only if you agree', 'errors statistics telemetry aptabase crash report bug anonymous consent'),
  entry('privacy', '', '', 'Connection strings', 'Encrypted with your Windows account', 'connection string encryption dpapi secret key'),
  entry('privacy', '', '', 'Sent messages and templates', 'The last messages sent and the templates of New message', 'recent sent messages templates composer history clear forget'),
  entry('backup', '', '', 'Export settings', 'Save every preference to a file', 'export backup save file'),
  entry('backup', '', '', 'Import settings', 'Restore preferences from a file', 'import restore load file'),
  entry('backup', '', '', 'Reset all preferences', 'Back to the defaults', 'reset default clear'),
  entry('about', '', '', 'Version', 'This version of Ridestack', 'about version build store installer'),
  entry('about', '', '', 'License', 'GNU GPL version 3 or later, and where the source code is', 'license licence gpl gnu free software source code copyright warranty legal about'),
  entry('about', '', '', 'Open-source licenses', 'The software Ridestack is built with', 'open source licenses licences third party notices copyright legal about'),
  ...ZONES.flatMap((z) =>
    z.flags.map((f) =>
      entry(
        'layout',
        z.id,
        '',
        f.label === '#' ? 'Sequence number column' : f.label,
        `${z.columns ? 'Column' : z.label} · ${f.desc ?? 'Show or hide it'}`,
        `${z.label.toLowerCase()} ${f.key.toLowerCase()}${f.words ? ` ${f.words}` : ''}`,
      ),
    ),
  ),
];

/** The sections' names, as Settings' list and the box's lines say them. */
export const SETTINGS_SECTION_LABELS: Record<SettingsSectionId, string> = {
  account: 'Account',
  theme: 'Theme & colors',
  layout: 'What’s shown',
  messages: 'Loading messages',
  environments: 'Environments',
  azure: 'Azure accounts',
  ai: 'AI assistants',
  privacy: 'Privacy',
  backup: 'Backup & reset',
  about: 'About',
};

/** Whether this build has the section (src/shared/features.ts). */
export function sectionInBuild(id: SettingsSectionId): boolean {
  return (id !== 'account' || FEATURE_ACCOUNTS) && (id !== 'azure' || FEATURE_ENTRA);
}

/** Where a setting found in the box opens: its section, and the part of the page it is in. */
export interface SettingsPlace {
  section: SettingsSectionId;
  zone?: ZoneId;
  themeTab?: ThemeTab;
  /** The setting's title: its card is brought into view. */
  title?: string;
}
