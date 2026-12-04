import { useEffect, useState } from 'react';
import { Field, Input, makeStyles, tokens } from '@fluentui/react-components';
import type { ConnectionSecret } from '../../../shared/types';
import { keepsSavedPassword, parseAmqpUri, summarizeSecret } from '../../../shared/connections';
import type { ConnectionFieldsProps } from '../forms';

const useStyles = makeStyles({
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
    gap: '12px 16px',
  },
  hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

interface Values {
  amqpUrl: string;
  managementUrl: string;
  vhost: string;
  username: string;
  password: string;
}

const DEFAULTS: Values = {
  amqpUrl: 'amqp://localhost:5672',
  managementUrl: 'http://localhost:15672',
  vhost: '/',
  username: '',
  password: '',
};

/**
 * AMQP and management URLs, virtual host and credentials. Pasting a whole
 * AMQP URI (amqp://user:pass@host/vhost) into the AMQP field fills the others.
 */
export function RabbitMqFields({ editing, initial, disabled, patch, onChange }: ConnectionFieldsProps) {
  const styles = useStyles();
  const [v, setV] = useState<Values>(() => ({
    ...DEFAULTS,
    ...(initial?.broker === 'rabbitmq'
      ? {
          amqpUrl: initial.amqpUrl,
          managementUrl: initial.managementUrl,
          vhost: initial.vhost,
          username: initial.username,
        }
      : {}),
  }));

  // Main keeps the saved password only for the same user at the same addresses.
  const keepsPassword = (next: Values): boolean =>
    editing &&
    initial?.broker === 'rabbitmq' &&
    keepsSavedPassword(
      { broker: 'rabbitmq', username: next.username.trim(), managementUrl: next.managementUrl, amqpUrl: next.amqpUrl },
      initial,
    );

  const emit = (next: Values): void => {
    setV(next);
    const complete =
      !!next.amqpUrl.trim() &&
      !!next.managementUrl.trim() &&
      !!next.username.trim() &&
      (keepsPassword(next) || next.password !== '');
    const secret: ConnectionSecret | null = complete
      ? {
          broker: 'rabbitmq',
          amqpUrl: next.amqpUrl.trim(),
          managementUrl: next.managementUrl.trim(),
          vhost: next.vhost.trim() || '/',
          username: next.username.trim(),
          // Empty while editing: main keeps the saved password.
          password: next.password,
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
      // A whole AMQP URI: spread it over the fields.
      const parsed = parseAmqpUri(d.value);
      if (parsed) {
        emit({ ...v, ...parsed, password: parsed.password || v.password });
        return;
      }
    }
    emit({ ...v, [key]: d.value });
  };

  return (
    <div className={styles.grid}>
      <Field label="AMQP URL" hint="amqp://host:5672, or amqps:// for TLS. A whole URI with user and password is split up.">
        <Input value={v.amqpUrl} disabled={disabled} autoComplete="off" onChange={set('amqpUrl')} />
      </Field>
      <Field label="Management URL" hint="The management plugin's HTTP API, usually port 15672 (15671 with TLS).">
        <Input value={v.managementUrl} disabled={disabled} autoComplete="off" onChange={set('managementUrl')} />
      </Field>
      <Field label="Virtual host">
        <Input value={v.vhost} disabled={disabled} autoComplete="off" onChange={set('vhost')} />
      </Field>
      <Field label="User name">
        <Input value={v.username} disabled={disabled} autoComplete="off" onChange={set('username')} />
      </Field>
      <Field
        label="Password"
        hint={
          !editing
            ? undefined
            : keepsPassword(v)
              ? 'Leave empty to keep the saved one.'
              : 'The address or user changed: enter the password again.'
        }
      >
        <Input type="password" value={v.password} disabled={disabled} autoComplete="off" onChange={set('password')} />
      </Field>
    </div>
  );
}

export function rabbitMqUsable(secret: ConnectionSecret): boolean {
  return secret.broker === 'rabbitmq' && !!secret.username && !!secret.amqpUrl && !!secret.managementUrl;
}

/** What a pasted AMQP URI says (never shown for now: RabbitMQ is added from the dialog). */
export function RabbitMqDetails({ secret }: { secret: ConnectionSecret }) {
  const styles = useStyles();
  if (secret.broker !== 'rabbitmq') return null;
  return (
    <span className={styles.hint}>
      {secret.username}@{summarizeSecret(secret)?.endpoint}
    </span>
  );
}
