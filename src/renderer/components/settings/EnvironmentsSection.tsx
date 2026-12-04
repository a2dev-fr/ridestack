import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import {
  Button,
  ColorSwatch,
  Input,
  Radio,
  RadioGroup,
  SwatchPicker,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Add20Regular,
  Checkmark16Regular,
  ChevronDown20Regular,
  DarkTheme20Regular,
  Delete20Regular,
  Eye16Regular,
  LockClosed12Regular,
  LockClosed16Regular,
  Mail16Regular,
  TableSettings16Regular,
  Tag16Regular,
  TextT16Regular,
} from '@fluentui/react-icons';
import { FEATURE_LOCAL_BROKERS, FEATURE_SQL, FEATURE_GRAPHQL } from '../../../shared/features';
import { SqlRulesEditor } from './SqlRulesEditor';
import { GqlRulesEditor } from './GqlRulesEditor';
import {
  DEV_ENVIRONMENT_ID,
  PROD_ENVIRONMENT_ID,
  type AllowLevel,
  type ConnectionEnvironment,
  type ConnectionEnvironmentInput,
  type EnvironmentColor,
  type EnvironmentRules,
  type EnvironmentTheme,
  type EnvironmentThemeMode,
  type SavedConnection,
} from '../../../shared/types';
import { APP_THEME, ENVIRONMENT_ACCENTS, checkEnvironmentTheme, environmentThemeSummary } from '../../../shared/environmentTheme';
import { ACCENTS } from '../../theme/look';
import { ALLOW_LEVELS, DEFAULT_RULES, NO_ENVIRONMENT_NAME } from '../../../shared/environmentRules';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { EnvironmentColorPicker, freeColor } from '../EnvironmentPicker';
import { useSettingsStyles } from './parts';

// Settings › Environments (design canvas « Ridestack — sécurité par environnement », option A):
// one card per environment, and one for the connections without one. Closed,
// a card sums up its rules; open, it sets its name, colour, level and name
// confirmation, and lists line by line what the level allows.

/** The id of the "No environment" card (it is not an environment: no tag, no colour). */
export const NO_ENVIRONMENT_CARD = 'none';

const useStyles = makeStyles({
  card: {
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  cardOpen: { border: `1px solid ${tokens.colorNeutralStroke1}` },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    width: '100%',
    minHeight: '60px',
    boxSizing: 'border-box',
    padding: '10px 16px',
    border: 'none',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase300,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  id: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 },
  text: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  title: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  noTag: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '20px',
    padding: '0 6px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    color: tokens.colorNeutralForeground3,
    flexShrink: 0,
  },
  grow: { flex: 1 },
  sums: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '6px' },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '22px',
    padding: '0 8px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  chipRead: { border: `1px solid ${tokens.colorNeutralStroke1}`, color: tokens.colorNeutralForeground1 },
  chipAsk: {
    border: `1px solid ${tokens.colorPaletteMarigoldBorder2}`,
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
    color: tokens.colorPaletteMarigoldForeground2,
  },
  usage: { flexShrink: 0, minWidth: '128px', textAlign: 'right', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  chevron: { flexShrink: 0, color: tokens.colorNeutralForeground2, transitionProperty: 'transform', transitionDuration: '150ms' },
  chevronOpen: { transform: 'rotate(180deg)' },
  body: { display: 'flex', flexDirection: 'column', padding: '0 16px 8px' },
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  rowTop: { alignItems: 'flex-start' },
  label: { flex: '0 0 140px', display: 'flex', flexDirection: 'column', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  labelMain: { fontSize: tokens.fontSizeBase300, color: tokens.colorNeutralForeground1 },
  name: { width: '200px' },
  fill: { flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' },
  levels: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' },
  level: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '10px 12px 12px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover, border: `1px solid ${tokens.colorNeutralStroke1Hover}` },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  levelOn: {
    padding: '9px 11px 11px',
    border: `2px solid ${tokens.colorCompoundBrandStroke}`,
    backgroundColor: tokens.colorBrandBackground2,
    ':hover': { border: `2px solid ${tokens.colorCompoundBrandStroke}`, backgroundColor: tokens.colorBrandBackground2Hover },
  },
  levelTop: { display: 'flex', alignItems: 'center', gap: '8px' },
  dot: {
    width: '16px',
    height: '16px',
    flexShrink: 0,
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStrokeAccessible}`,
    display: 'grid',
    placeItems: 'center',
  },
  dotOn: {
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    '::before': {
      content: '""',
      width: '10px',
      height: '10px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandForeground1,
    },
  },
  levelName: { fontWeight: tokens.fontWeightSemibold },
  levelIcon: { marginLeft: 'auto', color: tokens.colorNeutralForeground3 },
  levelIconOn: { color: tokens.colorCompoundBrandForeground1 },
  levelDesc: { paddingLeft: '24px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  checks: { margin: 0, padding: '4px 0 0', listStyle: 'none', display: 'flex', flexDirection: 'column' },
  check: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minHeight: '30px',
    padding: '4px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
    ':first-child': { borderTop: 'none' },
  },
  checkWhat: { flex: 1, minWidth: 0 },
  checkWhatLocked: { color: tokens.colorNeutralForeground3 },
  state: { flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold },
  stateOk: { color: tokens.colorPaletteGreenForeground1 },
  stateAsk: { color: tokens.colorPaletteMarigoldForeground2 },
  stateLock: { color: tokens.colorNeutralForeground2 },
  switchText: { flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column' },
  switchDesc: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  note: { flex: 1, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  confirmRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  themeFill: { flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '6px' },
  themeLine: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 12px' },
  themeWhat: { flex: '0 0 64px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  themeDot: {
    display: 'inline-block',
    width: '12px',
    height: '12px',
    marginRight: '6px',
    verticalAlign: '-1px',
    borderRadius: tokens.borderRadiusCircular,
  },
  newHead: { display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', flexWrap: 'wrap' },
});

const LEVELS: Record<AllowLevel, { name: string; desc: string; icon: ReactElement }> = {
  read: { name: 'Read only', desc: 'Browse, search and export. Nothing changes on the broker.', icon: <Eye16Regular /> },
  messages: { name: 'Messages', desc: 'Also send, resend, resubmit, delete and purge messages.', icon: <Mail16Regular /> },
  all: {
    name: 'Messages and entities',
    desc: 'Also create, edit and delete queues, topics, subscriptions and rules.',
    icon: <TableSettings16Regular />,
  },
};

const RANK: Record<AllowLevel, number> = { read: 0, messages: 1, all: 2 };

/** What each level allows, line by line; `need` is the lowest level that allows it (-1: always). */
const CHANGES: { what: string; need: number; asks?: string }[] = [
  { what: 'Browse, peek, search and export messages', need: -1 },
  { what: 'Send and resend messages', need: 1 },
  { what: 'Resubmit, move to dead-letter and delete messages', need: 1, asks: 'Allowed · asks for the name' },
  { what: 'Purge messages and dead-letters', need: 1, asks: 'Allowed · asks for the name' },
  {
    what: 'Create, edit and delete queues, topics, subscriptions and rules; import a configuration',
    need: 2,
    asks: 'Allowed · a delete asks for the name',
  },
];

function usageText(count: number): string {
  return count === 0 ? 'Not used yet' : count === 1 ? 'Used by 1 connection' : `Used by ${count} connections`;
}

interface Props {
  environments: ConnectionEnvironment[];
  connections: SavedConnection[];
  /** The rules of connections without an environment. */
  untagged: EnvironmentRules;
  onSave: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onDelete: (id: string) => Promise<void>;
  onSaveUntagged: (rules: EnvironmentRules) => Promise<void>;
  /** The card open at first (from a locked command's link): an environment id, or NO_ENVIRONMENT_CARD. */
  initialOpen?: string;
}

/** Settings › Environments: one card per environment, PROD and DEV first, then "No environment". */
export function EnvironmentsSection({ environments, connections, untagged, onSave, onDelete, onSaveUntagged, initialOpen }: Props) {
  const s = useSettingsStyles();
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  const [adding, setAdding] = useState(false);
  const known = new Set(environments.map((e) => e.id));
  const usage = (id: string): number => connections.filter((c) => c.environment === id).length;
  const untaggedCount = connections.filter((c) => !c.environment || !known.has(c.environment)).length;
  const toggle = (id: string): void => setOpen((current) => (current === id ? null : id));

  return (
    <>
      <div className={s.stack}>
        {environments.map((env) => (
          <EnvironmentCard
            key={env.id}
            environment={env}
            usage={usage(env.id)}
            open={open === env.id}
            onToggle={() => toggle(env.id)}
            onSave={onSave}
            onDelete={onDelete}
          />
        ))}
        <NoEnvironmentCard
          rules={untagged}
          usage={untaggedCount}
          open={open === NO_ENVIRONMENT_CARD}
          onToggle={() => toggle(NO_ENVIRONMENT_CARD)}
          onSave={onSaveUntagged}
        />
        {adding && (
          <NewEnvironmentCard
            initialColor={freeColor(environments)}
            onSave={async (input) => {
              const created = await onSave(input);
              setAdding(false);
              setOpen(created.id);
            }}
            onCancel={() => setAdding(false)}
          />
        )}
      </div>
      {!adding && (
        <div style={{ marginTop: 12 }}>
          <Button icon={<Add20Regular />} onClick={() => setAdding(true)}>
            New environment
          </Button>
        </div>
      )}
    </>
  );
}

/** The rules a closed card shows: its level, and the name confirmation when it applies. */
function RulesSummary({ rules }: { rules: EnvironmentRules }) {
  const styles = useStyles();
  const read = rules.allow === 'read';
  return (
    <span className={styles.sums}>
      <span className={mergeClasses(styles.chip, read && styles.chipRead)}>
        {read && <LockClosed12Regular />}
        {LEVELS[rules.allow].name}
      </span>
      {rules.confirm && !read && (
        <span className={mergeClasses(styles.chip, styles.chipAsk)}>
          <TextT16Regular fontSize={12} />
          Asks for the name
        </span>
      )}
    </span>
  );
}

/** The head of a card: who it is, its rules in short, how many connections use it. */
function CardHead({
  identity,
  title,
  sub,
  rules,
  usage,
  open,
  onToggle,
  controls,
  theme,
}: {
  identity: ReactElement;
  title: string;
  sub: string;
  rules: EnvironmentRules;
  usage: string;
  open: boolean;
  onToggle: () => void;
  controls: string;
  /** Its own theme in short ("Dark · its colour"); left out when it follows the app. */
  theme?: string | null;
}) {
  const styles = useStyles();
  return (
    <button type="button" className={styles.head} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <span className={styles.id}>
        {identity}
        <span className={styles.text}>
          <span className={styles.title}>{title}</span>
          <span className={styles.sub}>{sub}</span>
        </span>
      </span>
      <span className={styles.grow} />
      {theme && (
        <span className={styles.chip}>
          <DarkTheme20Regular fontSize={12} />
          {theme}
        </span>
      )}
      <RulesSummary rules={rules} />
      <span className={styles.usage}>{usage}</span>
      <ChevronDown20Regular className={mergeClasses(styles.chevron, open && styles.chevronOpen)} />
    </button>
  );
}

/** Three tiles, one per level: a radio group (arrow keys move the choice). */
function LevelPicker({ value, onChange, label }: { value: AllowLevel; onChange: (level: AllowLevel) => void; label: string }) {
  const styles = useStyles();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (index + step + ALLOW_LEVELS.length) % ALLOW_LEVELS.length;
    onChange(ALLOW_LEVELS[next]);
    refs.current[next]?.focus();
  };
  return (
    <div className={styles.levels} role="radiogroup" aria-label={label}>
      {ALLOW_LEVELS.map((level, i) => {
        const on = level === value;
        const def = LEVELS[level];
        return (
          <button
            key={level}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className={mergeClasses(styles.level, on && styles.levelOn)}
            onClick={() => onChange(level)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span className={styles.levelTop}>
              <span className={mergeClasses(styles.dot, on && styles.dotOn)} aria-hidden="true" />
              <span className={styles.levelName}>{def.name}</span>
              <span className={mergeClasses(styles.levelIcon, on && styles.levelIconOn)} aria-hidden="true">
                {def.icon}
              </span>
            </span>
            <span className={styles.levelDesc}>{def.desc}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Line by line, what the rules allow: always, allowed, allowed asking for the name, or locked. */
function ChangesList({ rules }: { rules: EnvironmentRules }) {
  const styles = useStyles();
  const rank = RANK[rules.allow];
  return (
    <ul className={styles.checks} aria-label="What this allows">
      {CHANGES.map((c) => {
        const allowed = rank >= c.need;
        const asks = allowed && !!c.asks && rules.confirm;
        return (
          <li key={c.what} className={styles.check}>
            <span className={mergeClasses(styles.checkWhat, !allowed && styles.checkWhatLocked)}>{c.what}</span>
            {!allowed ? (
              <span className={mergeClasses(styles.state, styles.stateLock)}>
                <LockClosed16Regular />
                Locked
              </span>
            ) : asks ? (
              <span className={mergeClasses(styles.state, styles.stateAsk)}>
                <TextT16Regular />
                {c.asks}
              </span>
            ) : (
              <span className={mergeClasses(styles.state, styles.stateOk)}>
                <Checkmark16Regular />
                {c.need < 0 ? 'Always' : 'Allowed'}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The rows every card shares: the level with its list, and the name confirmation. */
function RulesRows({
  rules,
  who,
  whoShort,
  onChange,
}: {
  rules: EnvironmentRules;
  /** "a connection tagged PROD" */
  who: string;
  /** "PROD connections" */
  whoShort: string;
  onChange: (patch: Partial<EnvironmentRules>) => void;
}) {
  const styles = useStyles();
  const read = rules.allow === 'read';
  // Read only: nothing to confirm, the switch keeps its value for another level.
  const asks = rules.confirm && !read;
  return (
    <>
      <div className={mergeClasses(styles.row, styles.rowTop)}>
        <span className={styles.label}>
          <span className={styles.labelMain}>What Ridestack may change</span>
          on {whoShort}
        </span>
        <div className={styles.fill}>
          <LevelPicker value={rules.allow} onChange={(allow) => onChange({ allow })} label={`What Ridestack may change on ${whoShort}`} />
          <ChangesList rules={rules} />
        </div>
      </div>
      <div className={styles.row}>
        <span className={styles.switchText}>
          <span>Ask to type the entity name</span>
          <span className={styles.switchDesc}>
            {read
              ? `Nothing to confirm: Ridestack changes nothing on ${whoShort}.`
              : `Before a purge, a delete, a move to dead-letter or a resubmit on ${who}.`}
          </span>
        </span>
        <Switch
          checked={asks}
          disabled={read}
          aria-label={`Ask to type the entity name on ${whoShort}`}
          label={asks ? 'On' : 'Off'}
          labelPosition="before"
          onChange={(_, d) => onChange({ confirm: d.checked })}
        />
      </div>
    </>
  );
}

interface CardProps {
  environment: ConnectionEnvironment;
  usage: number;
  open: boolean;
  onToggle: () => void;
  onSave: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onDelete: (id: string) => Promise<void>;
}

function EnvironmentCard({ environment: env, usage, open, onToggle, onSave, onDelete }: CardProps) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const prod = env.id === PROD_ENVIRONMENT_ID;
  // PROD and DEV are built in: their names stay, they can't be deleted.
  const dev = env.id === DEV_ENVIRONMENT_ID;
  const builtIn = prod || dev;
  const [name, setName] = useState(env.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyId = `environment-${env.id}`;

  const save = async (
    patch: { name?: string; color?: EnvironmentColor; theme?: EnvironmentTheme | null } & Partial<EnvironmentRules>,
  ): Promise<void> => {
    setError(null);
    try {
      await onSave({
        id: env.id,
        name: patch.name ?? env.name,
        color: patch.color ?? env.color,
        allow: patch.allow ?? env.allow,
        confirm: patch.confirm ?? env.confirm,
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
      });
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
      setName(env.name);
    }
  };

  const commitName = (): void => {
    const next = name.trim();
    if (!next) {
      setName(env.name);
      return;
    }
    if (next !== env.name) void save({ name: next });
  };

  const shownName = builtIn ? env.name : name.trim() || env.name;
  return (
    <section className={mergeClasses(styles.card, open && styles.cardOpen)} aria-label={env.name}>
      <CardHead
        identity={<EnvironmentBadge environment={{ ...env, name: shownName }} />}
        title={prod ? 'Production' : dev ? 'Development' : shownName}
        sub={dev && FEATURE_LOCAL_BROKERS ? 'Built in, on every local broker' : builtIn ? 'Built in' : 'Created by you'}
        rules={env}
        usage={usageText(usage)}
        open={open}
        onToggle={onToggle}
        controls={bodyId}
        theme={environmentThemeSummary(env.theme)}
      />
      {open && (
        <div className={styles.body} id={bodyId}>
          {!builtIn && (
            <div className={styles.row}>
              <span className={styles.label}>
                <span className={styles.labelMain}>Name</span>
              </span>
              <Input
                className={styles.name}
                aria-label={`Name of ${env.name}`}
                value={name}
                maxLength={24}
                onChange={(_, d) => setName(d.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitName();
                  if (e.key === 'Escape') setName(env.name);
                }}
              />
            </div>
          )}
          <div className={styles.row}>
            <span className={styles.label}>
              <span className={styles.labelMain}>Colour</span>
            </span>
            <EnvironmentColorPicker label={`Colour of ${env.name}`} value={env.color} onChange={(color) => void save({ color })} />
          </div>
          <ThemeRow
            name={env.name}
            color={env.color}
            value={env.theme}
            onChange={(theme) => void save({ theme: checkEnvironmentTheme(theme) ?? null })}
          />
          <RulesRows
            rules={env}
            who={`a connection tagged ${env.name}`}
            whoShort={`${env.name} connections`}
            onChange={(patch) => void save(patch)}
          />
          {FEATURE_SQL && <SqlRulesEditor environmentId={env.id} name={env.name} />}
          {FEATURE_GRAPHQL && <GqlRulesEditor environmentId={env.id} name={env.name} />}
          <div className={styles.row}>
            {builtIn ? (
              <span className={styles.note}>Built in: its name stays and it can’t be deleted. Its colour and its rules change.</span>
            ) : confirmingDelete ? (
              <span className={styles.confirmRow}>
                <span className={styles.note}>
                  {usage === 0
                    ? `Delete ${env.name}?`
                    : usage === 1
                      ? `Delete ${env.name}? 1 connection loses the tag and follows No environment.`
                      : `Delete ${env.name}? ${usage} connections lose the tag and follow No environment.`}
                </span>
                <Button
                  size="small"
                  appearance="primary"
                  onClick={() => {
                    setConfirmingDelete(false);
                    onDelete(env.id).catch((e: unknown) => setError((e as Error)?.message ?? String(e)));
                  }}
                >
                  Delete
                </Button>
                <Button size="small" appearance="subtle" onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </Button>
              </span>
            ) : (
              <>
                <span className={styles.note}>
                  {usage > 0
                    ? `${usageText(usage)}. Deleting ${env.name} untags ${usage === 1 ? 'it: it follows' : 'them: they follow'} No environment.`
                    : `Deleting ${env.name} changes no connection.`}
                </span>
                <Button appearance="subtle" icon={<Delete20Regular />} onClick={() => setConfirmingDelete(true)}>
                  Delete {env.name}
                </Button>
              </>
            )}
          </div>
          {error && (
            <div className={styles.row}>
              <p className={s.error}>{error}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function NoEnvironmentCard({
  rules,
  usage,
  open,
  onToggle,
  onSave,
}: {
  rules: EnvironmentRules;
  usage: number;
  open: boolean;
  onToggle: () => void;
  onSave: (rules: EnvironmentRules) => Promise<void>;
}) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const [error, setError] = useState<string | null>(null);
  const bodyId = 'environment-none';
  const save = (patch: Partial<EnvironmentRules>): void => {
    setError(null);
    onSave({ ...rules, ...patch }).catch((e: unknown) => setError((e as Error)?.message ?? String(e)));
  };
  return (
    <section className={mergeClasses(styles.card, open && styles.cardOpen)} aria-label={NO_ENVIRONMENT_NAME}>
      <CardHead
        identity={
          <span className={styles.noTag} aria-hidden="true">
            <Tag16Regular fontSize={12} />
          </span>
        }
        title={NO_ENVIRONMENT_NAME}
        sub="Saved connections without a tag, and connections used once"
        rules={rules}
        usage={usageText(usage)}
        open={open}
        onToggle={onToggle}
        controls={bodyId}
      />
      {open && (
        <div className={styles.body} id={bodyId}>
          <RulesRows
            rules={rules}
            who="a connection without environment"
            whoShort="connections without one"
            onChange={save}
          />
          {FEATURE_SQL && <SqlRulesEditor environmentId="untagged" name={NO_ENVIRONMENT_NAME} />}
          {FEATURE_GRAPHQL && <GqlRulesEditor environmentId="untagged" name={NO_ENVIRONMENT_NAME} />}
          <div className={styles.row}>
            <span className={styles.note}>
              Tag a connection from its menu on the start page to give it an environment’s rules.
            </span>
          </div>
          {error && (
            <div className={styles.row}>
              <p className={s.error}>{error}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function NewEnvironmentCard({
  initialColor,
  onSave,
  onCancel,
}: {
  initialColor: EnvironmentColor;
  onSave: (input: ConnectionEnvironmentInput) => Promise<void>;
  onCancel: () => void;
}) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const [name, setName] = useState('');
  const [color, setColor] = useState<EnvironmentColor>(initialColor);
  const [rules, setRules] = useState<EnvironmentRules>(DEFAULT_RULES);
  const [theme, setTheme] = useState<EnvironmentTheme | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = name.trim() || 'New';

  const create = async (): Promise<void> => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), color, allow: rules.allow, confirm: rules.confirm, theme: checkEnvironmentTheme(theme) ?? null });
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={mergeClasses(styles.card, styles.cardOpen)} aria-label="New environment">
      <div className={styles.newHead}>
        <EnvironmentBadge environment={{ id: 'new', name: shown, color }} />
        <Input
          className={styles.name}
          aria-label="Name of the new environment"
          placeholder="e.g. REC, QA, Staging"
          value={name}
          maxLength={24}
          autoFocus
          onChange={(_, d) => setName(d.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void create();
            if (e.key === 'Escape') onCancel();
          }}
        />
        <span className={styles.grow} />
        <Button appearance="primary" disabled={busy || !name.trim()} onClick={() => void create()}>
          Create
        </Button>
        <Button appearance="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div className={styles.body}>
        <div className={styles.row}>
          <span className={styles.label}>
            <span className={styles.labelMain}>Colour</span>
          </span>
          <EnvironmentColorPicker value={color} onChange={setColor} />
        </div>
        <ThemeRow name={shown} color={color} value={theme} onChange={setTheme} />
        <RulesRows
          rules={rules}
          who={`a connection tagged ${shown}`}
          whoShort={`${shown} connections`}
          onChange={(patch) => setRules((r) => ({ ...r, ...patch }))}
        />
        {error && (
          <div className={styles.row}>
            <p className={s.error}>{error}</p>
          </div>
        )}
      </div>
    </section>
  );
}

const MODES: { value: EnvironmentThemeMode; label: string }[] = [
  { value: 'app', label: 'The app’s' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as Windows' },
];

/**
 * An environment's own theme: its tabs once connected, their dialogs and toasts, and the status
 * bar while one is shown (shared/environmentTheme.ts, theme/EnvironmentThemeScope.tsx). The title
 * bar and the start page keep the app's.
 */
function ThemeRow({
  name,
  color,
  value,
  onChange,
}: {
  name: string;
  color: EnvironmentColor;
  value: EnvironmentTheme | undefined;
  onChange: (theme: EnvironmentTheme) => void;
}) {
  const styles = useStyles();
  const theme = value ?? APP_THEME;
  const accentKind = theme.accent === 'app' || theme.accent === 'environment' ? theme.accent : 'other';
  return (
    <div className={mergeClasses(styles.row, styles.rowTop)}>
      <span className={styles.label}>
        <span className={styles.labelMain}>Theme</span>
        of its tabs once connected
      </span>
      <div className={styles.themeFill}>
        <div className={styles.themeLine}>
          <span className={styles.themeWhat}>Mode</span>
          <RadioGroup
            layout="horizontal"
            aria-label={`Mode of ${name} tabs`}
            value={theme.mode}
            onChange={(_, d) => onChange({ ...theme, mode: d.value as EnvironmentThemeMode })}
          >
            {MODES.map((m) => (
              <Radio key={m.value} value={m.value} label={m.label} />
            ))}
          </RadioGroup>
        </div>
        <div className={styles.themeLine}>
          <span className={styles.themeWhat}>Accent</span>
          <RadioGroup
            layout="horizontal"
            aria-label={`Accent of ${name} tabs`}
            value={accentKind}
            onChange={(_, d) => {
              if (d.value === 'other') onChange({ ...theme, accent: ACCENTS[0][0] });
              else onChange({ ...theme, accent: d.value });
            }}
          >
            <Radio value="app" label="The app’s" />
            <Radio
              value="environment"
              label={
                <>
                  <span className={styles.themeDot} style={{ backgroundColor: ENVIRONMENT_ACCENTS[color] }} aria-hidden="true" />
                  Its colour
                </>
              }
            />
            <Radio value="other" label="Another" />
          </RadioGroup>
        </div>
        {accentKind === 'other' && (
          <div className={styles.themeLine}>
            <span className={styles.themeWhat} />
            <SwatchPicker
              aria-label={`Accent colour of ${name} tabs`}
              size="small"
              shape="circular"
              selectedValue={theme.accent}
              onSelectionChange={(_, d) => onChange({ ...theme, accent: d.selectedValue })}
            >
              {ACCENTS.map(([hex, label]) => (
                <ColorSwatch key={hex} color={hex} value={hex} aria-label={label} title={label} />
              ))}
            </SwatchPicker>
          </div>
        )}
        <span className={styles.switchDesc}>
          Its dialogs and toasts too, and the status bar while one of its tabs is shown. The title bar and the start page keep the
          app’s theme.
        </span>
      </div>
    </div>
  );
}
