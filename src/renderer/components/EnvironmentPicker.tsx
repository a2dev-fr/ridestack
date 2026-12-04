import { useState } from 'react';
import {
  Button,
  ColorSwatch,
  Dropdown,
  Field,
  Input,
  Option,
  OptionGroup,
  SwatchPicker,
  makeStyles,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { AddRegular } from '@fluentui/react-icons';
import {
  ENVIRONMENT_COLORS,
  type ConnectionEnvironment,
  type ConnectionEnvironmentInput,
  type EnvironmentColor,
} from '../../shared/types';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from './EnvironmentBadge';

const useStyles = makeStyles({
  field: { display: 'flex', flexDirection: 'column', gap: '8px' },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  dropdown: { minWidth: '200px' },
  option: { display: 'flex', alignItems: 'center', gap: '8px' },
  create: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

// Colours offered first for a new environment: the ones that don't read as
// "danger" come before red and orange.
const NEW_COLOR_ORDER: EnvironmentColor[] = [
  'blue',
  'green',
  'teal',
  'purple',
  'marigold',
  'pink',
  'brown',
  'platinum',
  'darkOrange',
  'red',
];

/** First colour no environment uses yet (blue when all are taken). */
export function freeColor(environments: readonly ConnectionEnvironment[]): EnvironmentColor {
  return NEW_COLOR_ORDER.find((c) => !environments.some((e) => e.color === c)) ?? 'blue';
}

/** Round swatches of the environment palette. */
export function EnvironmentColorPicker({
  value,
  onChange,
  label = 'Colour',
}: {
  value: EnvironmentColor;
  onChange: (color: EnvironmentColor) => void;
  label?: string;
}) {
  return (
    <SwatchPicker
      aria-label={label}
      size="small"
      shape="circular"
      selectedValue={value}
      onSelectionChange={(_, d) => onChange(d.selectedValue as EnvironmentColor)}
    >
      {ENVIRONMENT_COLORS.map((c) => (
        <ColorSwatch
          key={c}
          value={c}
          color={ENVIRONMENT_COLOR_LOOK[c].border}
          aria-label={ENVIRONMENT_COLOR_LOOK[c].label}
          title={ENVIRONMENT_COLOR_LOOK[c].label}
        />
      ))}
    </SwatchPicker>
  );
}

const NONE = 'none';
const NEW = '__new';

interface Props {
  environments: ConnectionEnvironment[];
  /** Environment id, or "none". */
  value: string;
  onChange: (id: string) => void;
  onCreate: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  hint?: string;
}

/** Environment of a connection: PROD, one created before, or a new one (name and colour). */
export function EnvironmentPicker({ environments, value, onChange, onCreate, hint }: Props) {
  const styles = useStyles();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<EnvironmentColor>('blue');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = environments.find((e) => e.id === value);

  const startCreating = (): void => {
    setCreating(true);
    setName('');
    setColor(freeColor(environments));
    setError(null);
  };

  const create = async (): Promise<void> => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const env = await onCreate({ name: name.trim(), color });
      onChange(env.id);
      setCreating(false);
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Field label="Environment" hint={hint}>
      <div className={styles.field}>
        <div className={styles.row}>
          <Dropdown
            className={styles.dropdown}
            aria-label="Environment"
            value={selected?.name ?? 'None'}
            selectedOptions={[selected ? selected.id : NONE]}
            onOptionSelect={(_, d) => {
              if (d.optionValue === NEW) startCreating();
              else if (d.optionValue) {
                setCreating(false);
                onChange(d.optionValue);
              }
            }}
          >
            <Option value={NONE} text="None">
              None
            </Option>
            <OptionGroup>
              {environments.map((e) => (
                <Option key={e.id} value={e.id} text={e.name}>
                  <EnvironmentBadge environment={e} />
                </Option>
              ))}
            </OptionGroup>
            <Option value={NEW} text="New environment…">
              <span className={styles.option}>
                <AddRegular />
                New environment…
              </span>
            </Option>
          </Dropdown>
          {selected && <EnvironmentBadge environment={selected} />}
        </div>
        {creating && (
          <div className={styles.create}>
            <Field label="Name" size="small">
              <Input
                size="small"
                value={name}
                maxLength={24}
                placeholder="e.g. REC, QA, Staging"
                autoFocus
                onChange={(_, d) => setName(d.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void create();
                  }
                }}
              />
            </Field>
            <EnvironmentColorPicker value={color} onChange={setColor} />
            <div className={styles.row}>
              {name.trim() && <EnvironmentBadge environment={{ id: NEW, name: name.trim(), color }} />}
              <Button size="small" appearance="primary" disabled={busy || !name.trim()} onClick={() => void create()}>
                Create
              </Button>
              <Button size="small" appearance="subtle" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
            {error && <span className={styles.error}>{error}</span>}
          </div>
        )}
      </div>
    </Field>
  );
}
