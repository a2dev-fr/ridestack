import { useId, useState } from 'react';
import { Field, Input, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ShieldFilled } from '@fluentui/react-icons';
import { PROD_ENVIRONMENT_ID, type ConnectionEnvironment } from '../../shared/types';
import { useTabEnvironment } from '../hooks/useTabEnvironment';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from './EnvironmentBadge';

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    marginBottom: '12px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    border: '1px solid transparent',
  },
  shield: { fontSize: '20px', flexShrink: 0 },
  barText: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  barTitle: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  barSub: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
  },
  // A connection's name stays on one line; a sentence wraps.
  oneLine: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  field: { marginTop: '16px' },
  mono: { fontFamily: 'Consolas, "Cascadia Code", "Courier New", monospace' },
});

/**
 * Type-the-name confirmation of a destructive action, asked when the tab's
 * environment (or "No environment") has its switch on (Settings ›
 * Environments; on for PROD).
 * `name` is what to type; the dialog keeps its button off until `satisfied`.
 */
export function useNameConfirmation(name: string | undefined, open: boolean) {
  const { environment, connectionLabel, rules } = useTabEnvironment();
  const required = !!name && rules.confirm;
  const [typed, setTyped] = useState('');
  // Each opening starts empty.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTyped('');
  }
  return {
    required,
    satisfied: !required || typed.trim() === name,
    /** The environment bar, at the top of the dialog content. */
    bar:
      required && environment ? (
        <EnvironmentBar environment={environment} connectionLabel={connectionLabel} />
      ) : null,
    /** The field to type the name, at the bottom of the dialog content. */
    field: required ? <TypeNameField name={name} value={typed} onChange={setTyped} /> : null,
  };
}

/** The environment a dialog acts on, in its colour; production with a shield. */
export function EnvironmentBar({
  environment,
  connectionLabel,
  title,
  className,
}: {
  environment: ConnectionEnvironment;
  /** The line under the title. */
  connectionLabel?: string;
  /** In place of "You are on production". */
  title?: string;
  className?: string;
}) {
  const styles = useStyles();
  const prod = environment.id === PROD_ENVIRONMENT_ID;
  const look = ENVIRONMENT_COLOR_LOOK[environment.color] ?? ENVIRONMENT_COLOR_LOOK.platinum;
  return (
    <div
      className={mergeClasses(styles.bar, className)}
      style={{
        borderColor: look.border,
        backgroundColor: `color-mix(in srgb, ${look.border} 14%, transparent)`,
      }}
    >
      {prod ? (
        <ShieldFilled className={styles.shield} style={{ color: look.border }} />
      ) : (
        <EnvironmentBadge environment={environment} />
      )}
      <div className={styles.barText}>
        <span className={styles.barTitle}>
          {title ?? (prod ? 'You are on production' : `This connection is tagged ${environment.name}`)}
        </span>
        {connectionLabel && <span className={mergeClasses(styles.barSub, !title && styles.oneLine)}>{connectionLabel}</span>}
      </div>
    </div>
  );
}

export function TypeNameField({
  name,
  value,
  onChange,
}: {
  name: string | undefined;
  value: string;
  onChange: (v: string) => void;
}) {
  const styles = useStyles();
  const id = useId();
  return (
    <Field
      className={styles.field}
      label={{
        htmlFor: id,
        children: (
          <>
            Type <strong className={styles.mono}>{name}</strong> to confirm
          </>
        ),
      }}
    >
      <Input
        id={id}
        className={styles.mono}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(_, d) => onChange(d.value)}
      />
    </Field>
  );
}
