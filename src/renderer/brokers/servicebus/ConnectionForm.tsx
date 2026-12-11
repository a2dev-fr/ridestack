import { useState } from 'react';
import {
  Button,
  Dropdown,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Option,
  Radio,
  RadioGroup,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { LockClosed16Regular, PersonKey16Regular } from '@fluentui/react-icons';
import type { ConnectionSecret, ServiceBusEntraSecret } from '../../../shared/types';
import { parseConnectionString } from '../../../shared/connectionString';
import { cleanTenant, parseNamespaceAddress } from '../../../shared/entra';
import { FEATURE_ENTRA } from '../../../shared/features';
import { useEntra } from '../../hooks/useEntra';
import type { ConnectionFieldsProps } from '../forms';

const useStyles = makeStyles({
  // Columns as wide as their values, so a namespace name stays on one line.
  details: {
    margin: 0,
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px 40px',
  },
  detail: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  dt: {
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  dd: { margin: 0, overflowWrap: 'anywhere' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  hidden: { display: 'flex', alignItems: 'center', gap: '6px' },
  stack: { display: 'flex', flexDirection: 'column', gap: '12px' },
  signIn: { alignSelf: 'flex-start' },
});

type Mode = 'key' | 'entra';

/** The connection string field, or (feature `entra`) the namespace, account and directory. */
export function ServiceBusFields(props: ConnectionFieldsProps) {
  const styles = useStyles();
  const initial = props.initial;
  const initialEntra = initial && initial.broker === 'servicebus' && initial.auth === 'entra' ? initial : undefined;
  const [mode, setMode] = useState<Mode>(initialEntra ? 'entra' : 'key');
  if (!FEATURE_ENTRA) return <ConnectionStringField {...props} />;
  return (
    <div className={styles.stack}>
      <Field label="Sign in with">
        <RadioGroup
          layout="horizontal"
          value={mode}
          disabled={props.disabled}
          onChange={(_, d) => {
            setMode(d.value as Mode);
            props.onChange(null, null);
          }}
        >
          <Radio value="key" label="A connection string" />
          <Radio value="entra" label="Microsoft Entra ID" />
        </RadioGroup>
      </Field>
      {mode === 'key' ? <ConnectionStringField {...props} editing={props.editing && !initialEntra} /> : <EntraFields {...props} initialEntra={initialEntra} />}
    </div>
  );
}

/** The connection string field; the key stays hidden as it is typed. */
function ConnectionStringField({ editing, disabled, onChange }: ConnectionFieldsProps) {
  const [cs, setCs] = useState('');
  return (
    <Field
      label={editing ? 'New connection string' : 'Connection string'}
      hint={editing ? 'Leave empty to keep the saved one.' : undefined}
    >
      <Input
        type="password"
        autoComplete="off"
        placeholder="Endpoint=sb://...;SharedAccessKeyName=...;SharedAccessKey=..."
        value={cs}
        disabled={disabled}
        onChange={(_, d) => {
          setCs(d.value);
          const parsed = parseConnectionString(d.value);
          onChange(
            d.value.trim() ? { broker: 'servicebus', connectionString: d.value.trim() } : null,
            parsed?.namespace ?? null,
          );
        }}
      />
    </Field>
  );
}

/** A namespace opened with a Microsoft Entra ID account: nothing secret, all of it shown again to edit. */
function EntraFields({
  disabled,
  onChange,
  initialEntra,
}: ConnectionFieldsProps & { initialEntra?: ServiceBusEntraSecret }) {
  const styles = useStyles();
  const entra = useEntra();
  const accounts = entra.state?.accounts ?? [];
  const [namespace, setNamespace] = useState(initialEntra?.namespace ?? '');
  const [directory, setDirectory] = useState(initialEntra?.tenantId ?? '');
  const [accountId, setAccountId] = useState<string | null>(initialEntra?.accountId ?? null);

  const emit = (next: { namespace?: string; directory?: string; accountId?: string | null }): void => {
    const ns = next.namespace ?? namespace;
    const dir = next.directory ?? directory;
    const id = next.accountId === undefined ? accountId : next.accountId;
    const account = accounts.find((a) => a.id === id) ?? (id === initialEntra?.accountId ? undefined : accounts[0]);
    const username = account?.username ?? (id === initialEntra?.accountId ? initialEntra?.username : undefined);
    const address = parseNamespaceAddress(ns, { bareName: true });
    const tenant = dir.trim() ? cleanTenant(dir) : (account?.homeTenantId ?? null);
    const usedId = account?.id ?? (username ? id : null);
    // Its resource ID: from a pasted portal page, or kept while the namespace stays the saved one.
    const resourceId = address?.resourceId ?? (address?.fqdn === initialEntra?.namespace ? initialEntra?.resourceId : undefined);
    onChange(
      address && tenant && usedId && username
        ? {
            broker: 'servicebus',
            auth: 'entra',
            namespace: address.fqdn,
            tenantId: tenant,
            accountId: usedId,
            username,
            ...(resourceId ? { resourceId } : {}),
          }
        : null,
      address?.name ?? null,
    );
  };

  const shownId = accountId ?? accounts[0]?.id ?? null;
  const shown = accounts.find((a) => a.id === shownId);
  const label = shown?.username ?? (shownId === initialEntra?.accountId ? initialEntra?.username : '') ?? '';

  return (
    <>
      <Field label="Namespace" required hint="Its name, its address (contoso.servicebus.windows.net) or its page in the Azure portal.">
        <Input
          value={namespace}
          autoComplete="off"
          spellCheck={false}
          placeholder="contoso"
          disabled={disabled}
          onChange={(_, d) => {
            setNamespace(d.value);
            const tenant = parseNamespaceAddress(d.value)?.tenant;
            if (tenant && !directory.trim()) setDirectory(tenant);
            emit({ namespace: d.value, directory: tenant && !directory.trim() ? tenant : undefined });
          }}
        />
      </Field>
      <Field label="Account" hint="Signed in through your browser; Ridestack never sees your password.">
        {accounts.length === 0 && !initialEntra ? (
          <Button
            className={styles.signIn}
            icon={<PersonKey16Regular />}
            disabled={disabled || entra.state?.signingIn || entra.state?.configured === false}
            onClick={() =>
              void entra.signIn().then((a) => {
                if (a) {
                  setAccountId(a.id);
                  emit({ accountId: a.id });
                }
              })
            }
          >
            {entra.state?.signingIn ? 'Continue in your browser…' : 'Sign in with Microsoft Entra ID'}
          </Button>
        ) : (
          <Dropdown
            value={label}
            selectedOptions={shownId ? [shownId] : []}
            disabled={disabled}
            onOptionSelect={(_, d) => {
              if (d.optionValue === '__another__') {
                void entra.signIn().then((a) => {
                  if (a) {
                    setAccountId(a.id);
                    emit({ accountId: a.id });
                  }
                });
              } else if (d.optionValue) {
                setAccountId(d.optionValue);
                emit({ accountId: d.optionValue });
              }
            }}
          >
            {initialEntra && !accounts.some((a) => a.id === initialEntra.accountId) && (
              <Option value={initialEntra.accountId} text={initialEntra.username}>
                {`${initialEntra.username} (signed out)`}
              </Option>
            )}
            {accounts.map((a) => (
              <Option key={a.id} value={a.id} text={a.username}>
                {a.username}
              </Option>
            ))}
            <Option value="__another__" text="Use another account…">
              Use another account…
            </Option>
          </Dropdown>
        )}
      </Field>
      <Field
        label="Directory"
        validationState={directory.trim() && !cleanTenant(directory) ? 'error' : 'none'}
        validationMessage={directory.trim() && !cleanTenant(directory) ? 'A directory’s ID, or one of its domains.' : undefined}
        hint="Leave empty for your account’s own. A namespace of an organization where you are a guest: its domain or ID."
      >
        <Input
          value={directory}
          autoComplete="off"
          spellCheck={false}
          placeholder="Your account’s own"
          disabled={disabled}
          onChange={(_, d) => {
            setDirectory(d.value);
            emit({ directory: d.value });
          }}
        />
      </Field>
      {entra.error && (
        <MessageBar intent="error">
          <MessageBarBody>{entra.error.message}</MessageBarBody>
        </MessageBar>
      )}
    </>
  );
}

export function serviceBusUsable(secret: ConnectionSecret): boolean {
  if (secret.broker !== 'servicebus') return false;
  if (secret.auth === 'entra') return true;
  return !!parseConnectionString(secret.connectionString)?.hasSecret;
}

/** What a pasted connection string says, without its key; or which account opens the namespace. */
export function ServiceBusDetails({ secret }: { secret: ConnectionSecret }) {
  const styles = useStyles();
  if (secret.broker === 'servicebus' && secret.auth === 'entra') {
    return (
      <dl className={styles.details}>
        <div className={styles.detail}>
          <dt className={styles.dt}>Namespace</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{secret.namespace}</dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Signed in as</dt>
          <dd className={styles.dd}>{secret.username}</dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Directory</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{secret.tenantId}</dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Key</dt>
          <dd className={`${styles.dd} ${styles.hidden}`}>
            <PersonKey16Regular />
            None: Microsoft Entra ID
          </dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>In Azure</dt>
          <dd className={styles.dd}>{secret.resourceId ? 'Found: Ridestack can read your roles there' : 'Not given: listing takes Data Owner'}</dd>
        </div>
      </dl>
    );
  }
  const parsed = secret.broker === 'servicebus' ? parseConnectionString(secret.connectionString) : null;
  if (!parsed) {
    return (
      <MessageBar intent="warning">
        <MessageBarBody>
          No namespace in this connection string. It starts with
          Endpoint=sb://&lt;namespace&gt;.servicebus.windows.net/.
        </MessageBarBody>
      </MessageBar>
    );
  }
  return (
    <div className={styles.stack}>
      {!parsed.hasSecret && (
        <MessageBar intent="warning">
          <MessageBarBody>
            No SharedAccessKey or SharedAccessSignature yet: paste the whole connection string.
          </MessageBarBody>
        </MessageBar>
      )}
      <dl className={styles.details}>
        <div className={styles.detail}>
          <dt className={styles.dt}>Namespace</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{parsed.endpoint}</dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Shared access policy</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{parsed.policy ?? '—'}</dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Scope</dt>
          <dd className={styles.dd}>
            {parsed.entityPath ? (
              <>
                Only <span className={styles.mono}>{parsed.entityPath}</span>
              </>
            ) : (
              'Whole namespace'
            )}
          </dd>
        </div>
        <div className={styles.detail}>
          <dt className={styles.dt}>Key</dt>
          <dd className={`${styles.dd} ${styles.hidden}`}>
            <LockClosed16Regular />
            Hidden
          </dd>
        </div>
      </dl>
    </div>
  );
}
