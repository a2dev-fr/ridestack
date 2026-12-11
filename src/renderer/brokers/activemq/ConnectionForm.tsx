import { useEffect, useState } from 'react';
import { Field, Input, Textarea, makeStyles, tokens } from '@fluentui/react-components';
import type { ActiveMqSecret, ConnectionSecret } from '../../../shared/types';
import { keepsSavedConsolePassword, keepsSavedPassword, parseAmqpUri, summarizeSecret } from '../../../shared/connections';
import type { ConnectionFieldsProps } from '../forms';

const useStyles = makeStyles({
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
    gap: '12px 16px',
  },
  full: { gridColumn: '1 / -1' },
  hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

type Kind = ActiveMqSecret['broker'];

interface Values {
  amqpUrl: string;
  username: string;
  password: string;
  jolokiaUrl: string;
  jolokiaUsername: string;
  jolokiaPassword: string;
  queues: string;
}

const JOLOKIA_PATH: Record<Kind, string> = { activemq: '/api/jolokia', artemis: '/console/jolokia' };

function defaults(kind: Kind): Values {
  return {
    amqpUrl: 'amqp://localhost:5672',
    username: '',
    password: '',
    jolokiaUrl: `http://localhost:8161${JOLOKIA_PATH[kind]}`,
    jolokiaUsername: '',
    jolokiaPassword: '',
    queues: '',
  };
}

/**
 * AMQP URL and credentials, and the web console's Jolokia URL (optional:
 * without it, the queues to show are named here). Pasting a whole AMQP URI
 * (amqp://user:pass@host:5672) into the AMQP field fills the credentials.
 */
function ActiveMqFields({ kind, editing, initial, disabled, patch, onChange }: ConnectionFieldsProps & { kind: Kind }) {
  const styles = useStyles();
  const [v, setV] = useState<Values>(() => ({
    ...defaults(kind),
    ...(initial && initial.broker === kind
      ? {
          amqpUrl: initial.amqpUrl,
          username: initial.username,
          jolokiaUrl: initial.jolokiaUrl,
          jolokiaUsername: initial.jolokiaUsername ?? '',
          queues: initial.queues ?? '',
        }
      : {}),
  }));

  const emit = (next: Values): void => {
    setV(next);
    const jolokiaUrl = next.jolokiaUrl.trim();
    const complete = !!next.amqpUrl.trim() && (!!jolokiaUrl || !!next.queues.trim());
    const secret: ConnectionSecret | null = complete
      ? {
          broker: kind,
          amqpUrl: next.amqpUrl.trim(),
          username: next.username.trim(),
          // Empty while editing: main keeps the saved password.
          password: next.password,
          jolokiaUrl,
          jolokiaUsername: jolokiaUrl ? next.jolokiaUsername.trim() || undefined : undefined,
          jolokiaPassword: jolokiaUrl && next.jolokiaUsername.trim() ? next.jolokiaPassword : undefined,
          queues: next.queues.trim() || undefined,
        }
      : null;
    const summary = secret ? summarizeSecret(secret) : null;
    onChange(secret, summary?.name ?? null);
  };

  // A fix from the connection checks ("Try amqps://…"): applied once per fix.
  useEffect(() => {
    if (patch && patch.field in v) emit({ ...v, [patch.field]: patch.value });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per fix (patch.seq); the values are read as they are then
  }, [patch?.seq]);

  const set = (key: keyof Values) => (_: unknown, d: { value: string }) => {
    if (key === 'amqpUrl' && /@/.test(d.value)) {
      // A whole AMQP URI: its credentials go to their fields.
      const parsed = parseAmqpUri(d.value);
      if (parsed) {
        emit({ ...v, amqpUrl: parsed.amqpUrl, username: parsed.username || v.username, password: parsed.password || v.password });
        return;
      }
    }
    emit({ ...v, [key]: d.value });
  };

  const jolokia = v.jolokiaUrl.trim() !== '';
  const product = kind === 'activemq' ? 'ActiveMQ' : 'Artemis';
  // Main keeps a saved password only for the same user at the same addresses.
  const saved = editing && initial?.broker === kind ? initial : undefined;
  const scope = {
    broker: kind,
    username: v.username.trim(),
    amqpUrl: v.amqpUrl,
    jolokiaUrl: v.jolokiaUrl.trim(),
    jolokiaUsername: jolokia ? v.jolokiaUsername.trim() || undefined : undefined,
  };
  const keepHint = (kept: boolean): string | undefined =>
    !editing ? undefined : kept ? 'Leave empty to keep the saved one.' : 'The address or user changed: enter the password again.';
  const passwordHint = keepHint(!!saved && keepsSavedPassword(scope, saved));
  const consolePasswordHint = v.jolokiaUsername.trim() ? keepHint(!!saved && keepsSavedConsolePassword(scope, saved)) : undefined;
  return (
    <div className={styles.grid}>
      <Field label="AMQP URL" hint="amqp://host:5672, or amqps:// for TLS. AMQP 1.0 must be enabled on the broker." className={styles.full}>
        <Input value={v.amqpUrl} disabled={disabled} autoComplete="off" onChange={set('amqpUrl')} />
      </Field>
      <Field label="User name" hint="Empty: anonymous, when the broker allows it.">
        <Input value={v.username} disabled={disabled} autoComplete="off" onChange={set('username')} />
      </Field>
      <Field label="Password" hint={passwordHint}>
        <Input type="password" value={v.password} disabled={disabled} autoComplete="off" onChange={set('password')} />
      </Field>
      <Field
        label="Jolokia URL"
        hint={`The web console's Jolokia, usually http://host:8161${JOLOKIA_PATH[kind]}. It lists the ${kind === 'activemq' ? 'queues and topics' : 'queues and addresses'} with their counts. Empty: AMQP only.`}
        className={styles.full}
      >
        <Input value={v.jolokiaUrl} disabled={disabled} autoComplete="off" onChange={set('jolokiaUrl')} />
      </Field>
      {jolokia ? (
        <>
          <Field label="Console user" hint="When it isn't the AMQP user.">
            <Input
              value={v.jolokiaUsername}
              placeholder="Same as above"
              disabled={disabled}
              autoComplete="off"
              onChange={set('jolokiaUsername')}
            />
          </Field>
          <Field label="Console password" hint={consolePasswordHint}>
            <Input
              type="password"
              value={v.jolokiaPassword}
              disabled={disabled || !v.jolokiaUsername.trim()}
              autoComplete="off"
              onChange={set('jolokiaPassword')}
            />
          </Field>
        </>
      ) : (
        <Field
          label="Queues"
          required
          hint={`Without Jolokia, ${product} can't list its queues: one name per line${kind === 'artemis' ? ' (address::queue for a queue of another address)' : ''}.`}
          className={styles.full}
        >
          <Textarea value={v.queues} rows={3} disabled={disabled} resize="vertical" onChange={set('queues')} />
        </Field>
      )}
    </div>
  );
}

export function ActiveMqClassicFields(props: ConnectionFieldsProps) {
  return <ActiveMqFields kind="activemq" {...props} />;
}

export function ArtemisFields(props: ConnectionFieldsProps) {
  return <ActiveMqFields kind="artemis" {...props} />;
}

export function activeMqUsable(secret: ConnectionSecret): boolean {
  return (secret.broker === 'activemq' || secret.broker === 'artemis') && !!secret.amqpUrl && (!!secret.jolokiaUrl || !!secret.queues);
}

/** Where a connection goes (never shown for now: ActiveMQ is added from the dialog). */
export function ActiveMqDetails({ secret }: { secret: ConnectionSecret }) {
  const styles = useStyles();
  if (secret.broker !== 'activemq' && secret.broker !== 'artemis') return null;
  return (
    <span className={styles.hint}>
      {secret.username ? `${secret.username}@` : ''}
      {summarizeSecret(secret)?.endpoint}
    </span>
  );
}
