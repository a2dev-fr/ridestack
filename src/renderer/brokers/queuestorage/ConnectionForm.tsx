// Azure Queue Storage connections: a storage account's connection string or a SAS URL of its
// queues (UseDevelopmentStorage=true for Azurite), or (feature `entra`) the account opened with
// a Microsoft Entra ID account and its Storage Queue Data roles.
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
import type { ConnectionSecret, QueueStorageEntraSecret } from '../../../shared/types';
import { cleanTenant } from '../../../shared/entra';
import { FEATURE_ENTRA } from '../../../shared/features';
import { parseStorageConnection, sasRights } from '../../../shared/queueStorageConnection';
import { useEntra } from '../../hooks/useEntra';
import type { ConnectionFieldsProps } from '../forms';

/** "until 2026-12-01", or "expired on 2026-11-11" once the SAS's end is past. */
function validity(expiresOn: string): string {
  return `${Date.parse(expiresOn) < Date.now() ? 'expired on' : 'until'} ${expiresOn.slice(0, 10)}`;
}

const useStyles = makeStyles({
  details: { margin: 0, display: 'flex', flexWrap: 'wrap', gap: '12px 40px' },
  detail: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  dt: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  dd: { margin: 0, overflowWrap: 'anywhere' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  hidden: { display: 'flex', alignItems: 'center', gap: '6px' },
  stack: { display: 'flex', flexDirection: 'column', gap: '12px' },
  signIn: { alignSelf: 'flex-start' },
});

type Mode = 'key' | 'entra';

export function QueueStorageFields(props: ConnectionFieldsProps) {
  const styles = useStyles();
  const initial = props.initial;
  const initialEntra = initial && initial.broker === 'queuestorage' && initial.auth === 'entra' ? initial : undefined;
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
          <Radio value="key" label="A connection string or a SAS" />
          <Radio value="entra" label="Microsoft Entra ID" />
        </RadioGroup>
      </Field>
      {mode === 'key' ? (
        <ConnectionStringField {...props} editing={props.editing && !initialEntra} />
      ) : (
        <EntraFields {...props} initialEntra={initialEntra} />
      )}
    </div>
  );
}

/** The connection string (or SAS URL) field; the key stays hidden as it is typed. */
function ConnectionStringField({ editing, disabled, onChange }: ConnectionFieldsProps) {
  const [cs, setCs] = useState('');
  return (
    <Field
      label={editing ? 'New connection string or SAS URL' : 'Connection string or SAS URL'}
      hint={
        editing
          ? 'Leave empty to keep the saved one.'
          : 'From the storage account’s Access keys, or a SAS of its queues. Azurite: UseDevelopmentStorage=true.'
      }
    >
      <Input
        type="password"
        autoComplete="off"
        placeholder="DefaultEndpointsProtocol=https;AccountName=...;AccountKey=..."
        value={cs}
        disabled={disabled}
        onChange={(_, d) => {
          setCs(d.value);
          const parsed = parseStorageConnection(d.value);
          onChange(d.value.trim() ? { broker: 'queuestorage', connectionString: d.value.trim() } : null, parsed?.accountName ?? null);
        }}
      />
    </Field>
  );
}

/** A storage account opened with a Microsoft Entra ID account: nothing secret, all of it shown again to edit. */
function EntraFields({ disabled, onChange, initialEntra }: ConnectionFieldsProps & { initialEntra?: QueueStorageEntraSecret }) {
  const styles = useStyles();
  const entra = useEntra();
  const accounts = entra.state?.accounts ?? [];
  const [address, setAddress] = useState(initialEntra?.queueEndpoint ?? '');
  const [directory, setDirectory] = useState(initialEntra?.tenantId ?? '');
  const [accountId, setAccountId] = useState<string | null>(initialEntra?.accountId ?? null);

  const emit = (next: { address?: string; directory?: string; accountId?: string | null }): void => {
    const typed = next.address ?? address;
    const dir = next.directory ?? directory;
    const id = next.accountId === undefined ? accountId : next.accountId;
    const account = accounts.find((a) => a.id === id) ?? (id === initialEntra?.accountId ? undefined : accounts[0]);
    const username = account?.username ?? (id === initialEntra?.accountId ? initialEntra?.username : undefined);
    // A bare name is the account's address in the public cloud.
    const raw = /^[a-z0-9]{3,24}$/i.test(typed.trim()) ? `${typed.trim().toLowerCase()}.queue.core.windows.net` : typed;
    const parsed = parseStorageConnection(raw);
    const where = parsed && parsed.kind === 'host' && parsed.queueEndpoint.startsWith('https://') ? parsed : null;
    const tenant = dir.trim() ? cleanTenant(dir) : (account?.homeTenantId ?? null);
    const usedId = account?.id ?? (username ? id : null);
    const resourceId = where && where.queueEndpoint === initialEntra?.queueEndpoint ? initialEntra?.resourceId : undefined;
    onChange(
      where && tenant && usedId && username
        ? {
            broker: 'queuestorage',
            auth: 'entra',
            account: where.accountName,
            queueEndpoint: where.queueEndpoint,
            tenantId: tenant,
            accountId: usedId,
            username,
            ...(resourceId ? { resourceId } : {}),
          }
        : null,
      where?.accountName ?? null,
    );
  };

  const shownId = accountId ?? accounts[0]?.id ?? null;
  const shown = accounts.find((a) => a.id === shownId);
  const label = shown?.username ?? (shownId === initialEntra?.accountId ? initialEntra?.username : '') ?? '';

  return (
    <>
      <Field label="Storage account" required hint="Its name, or the address of its queues (contosofn.queue.core.windows.net).">
        <Input
          value={address}
          autoComplete="off"
          spellCheck={false}
          placeholder="contosofn"
          disabled={disabled}
          onChange={(_, d) => {
            setAddress(d.value);
            emit({ address: d.value });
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
        hint="Leave empty for your account’s own. An account of an organization where you are a guest: its domain or ID."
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

export function queueStorageUsable(secret: ConnectionSecret): boolean {
  if (secret.broker !== 'queuestorage') return false;
  if (secret.auth === 'entra') return true;
  const parsed = parseStorageConnection(secret.connectionString);
  return parsed?.kind === 'connectionString' || parsed?.kind === 'sasUrl';
}

/** What a SAS allows, in words: "read, add, process". */
function rightsText(permissions: string): string {
  const r = sasRights(permissions);
  const words = [r.read && 'read', r.add && 'add', r.process && 'process', r.update && 'update', r.delete && 'delete', r.list && 'list', r.create && 'create', r.write && 'write'].filter(Boolean);
  return words.length > 0 ? words.join(', ') : 'none';
}

/** What a pasted connection string or SAS says, without its key; or which account opens it. */
export function QueueStorageDetails({ secret }: { secret: ConnectionSecret }) {
  const styles = useStyles();
  if (secret.broker !== 'queuestorage') return null;
  if (secret.auth === 'entra') {
    return (
      <dl className={styles.details}>
        <div className={styles.detail}>
          <dt className={styles.dt}>Storage account</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{secret.account}</dd>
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
      </dl>
    );
  }
  const parsed = parseStorageConnection(secret.connectionString);
  if (!parsed || parsed.kind === 'host' || parsed.kind === 'noQueue') {
    return (
      <MessageBar intent="warning">
        <MessageBarBody>
          {parsed?.kind === 'noQueue'
            ? 'This connection string has no queue endpoint: the account may hold blobs only.'
            : parsed?.kind === 'host'
              ? 'No key here: paste the account’s connection string (Access keys), or a SAS URL of its queues.'
              : 'Not a storage account’s connection string, nor a SAS URL of its queues.'}
        </MessageBarBody>
      </MessageBar>
    );
  }
  const sas = parsed.kind === 'sasUrl' ? parsed : null;
  return (
    <dl className={styles.details}>
      <div className={styles.detail}>
        <dt className={styles.dt}>Storage account</dt>
        <dd className={`${styles.dd} ${styles.mono}`}>{parsed.accountName}</dd>
      </div>
      <div className={styles.detail}>
        <dt className={styles.dt}>Queues at</dt>
        <dd className={`${styles.dd} ${styles.mono}`}>{parsed.queueEndpoint}</dd>
      </div>
      {sas?.queueName && (
        <div className={styles.detail}>
          <dt className={styles.dt}>Only</dt>
          <dd className={`${styles.dd} ${styles.mono}`}>{sas.queueName}</dd>
        </div>
      )}
      <div className={styles.detail}>
        <dt className={styles.dt}>{sas || parsed.auth === 'sas' ? 'SAS' : 'Key'}</dt>
        <dd className={`${styles.dd} ${styles.hidden}`}>
          <LockClosed16Regular />
          {sas
            ? `Hidden · ${rightsText(sas.permissions)}${sas.expiresOn ? ` · ${validity(sas.expiresOn)}` : ''}`
            : parsed.kind === 'connectionString' && parsed.emulator && parsed.auth !== 'sas'
              ? 'Azurite’s, on this computer'
              : 'Hidden'}
        </dd>
      </div>
    </dl>
  );
}
