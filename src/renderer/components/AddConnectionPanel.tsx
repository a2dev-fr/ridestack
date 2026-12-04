import { useState } from 'react';
import {
  Button,
  Checkbox,
  Divider,
  Field,
  Input,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  makeStyles,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { LockClosed16Regular, PlugConnected20Regular } from '@fluentui/react-icons';
import type { ConnectionState } from '../hooks/useConnection';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import { suggestEnvironment } from '../../shared/connectionString';
import { summarizeSecret } from '../../shared/connections';
import type { ConnectionSecret } from '../../shared/types';
import { brokerUi } from '../brokers';
import { connectionForms } from '../brokers/forms';
import { EnvironmentPicker } from './EnvironmentPicker';

const useStyles = makeStyles({
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    padding: '20px 24px 24px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  heading: { display: 'flex', flexDirection: 'column', gap: '2px' },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
  },
  subtle: { margin: 0, color: tokens.colorNeutralForeground3 },
  form: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))',
    gap: '16px 24px',
    alignItems: 'start',
  },
  footer: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  grow: { flexGrow: 1 },
  lock: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  errorText: { wordBreak: 'break-word' },
});

interface Props {
  /** The pasted connection; it holds the key, so nothing here shows it. */
  secret: ConnectionSecret;
  /** Optional second interpretation (e.g. a storage string works for Queue Storage or Storage Explorer). */
  connection: ConnectionState;
  saved: SavedConnectionsState;
  /** Whether saved connection strings are encrypted with the OS keystore. */
  encrypted: boolean | null;
  /** Saved, or given up: the page forgets the pasted string. */
  onClose: () => void;
}

/** What a pasted connection says, and how to save or use it. */
export function AddConnectionPanel({ secret, connection, saved, encrypted, onClose }: Props) {
  const styles = useStyles();
  const activeSecret = secret;
  const forms = connectionForms(activeSecret.broker);
  const container = brokerUi(activeSecret.broker).container.toLowerCase();
  const summary = summarizeSecret(activeSecret);
  const suggestion = summary ? suggestEnvironment(summary.name, saved.environments) : null;

  const [label, setLabel] = useState<string | null>(null);
  /** Environment id or "none"; null: the suggestion. */
  const [environment, setEnvironment] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [triedOnce, setTriedOnce] = useState(false);

  const formLabel = label ?? summary?.name ?? '';
  const formEnvironment = environment ?? suggestion?.environment.id ?? 'none';
  const existing = summary
    ? saved.connections.find(
        (c) =>
          c.broker === activeSecret.broker &&
          c.endpoint?.toLowerCase() === summary.endpoint.toLowerCase() &&
          ((activeSecret.broker !== 'sqlserver' && activeSecret.broker !== 'postgres') ||
            (c.database ?? '').toLowerCase() === (activeSecret.database ?? '').toLowerCase()),
      )
    : undefined;
  const usable = forms.usable(activeSecret);
  const busy = saving || connection.connecting;
  const onceBusy = connection.connecting && connection.attemptId === null;
  const onceError =
    triedOnce && !connection.connecting && connection.attemptId === null ? connection.error : null;

  const saveAndConnect = async (): Promise<void> => {
    if (!usable || !formLabel.trim() || busy) return;
    setSaving(true);
    setSaveError(null);
    try {
      const created = await saved.save({
        label: formLabel.trim(),
        secret: activeSecret,
        environment: formEnvironment === 'none' ? null : formEnvironment,
        pinned,
      });
      onClose();
      await connection.connect(created);
    } catch (e) {
      setSaveError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  const connectOnce = (): void => {
    if (!usable || busy) return;
    setTriedOnce(true);
    void connection.connectOnce(activeSecret);
  };

  let environmentHint = 'Its colour marks the connection on the start page and the top bar once connected.';
  if (environment === null && suggestion) {
    environmentHint = `Suggested from “${suggestion.word}” in the name. ${environmentHint}`;
  }

  return (
    <section aria-labelledby="add-connection-title" className={styles.panel}>
      <div className={styles.heading}>
        <h2 id="add-connection-title" className={styles.title}>
          Add this {container}
        </h2>
        <p className={styles.subtle}>Ridestack read the connection details. Check them, then connect.</p>
      </div>

      {existing && (
        <MessageBar intent="info">
          <MessageBarBody>
            This {container} is already saved as <strong>{existing.label}</strong>.
          </MessageBarBody>
          <MessageBarActions>
            <Button
              disabled={busy || existing.unreadable}
              onClick={() => {
                onClose();
                void connection.connect(existing);
              }}
            >
              Connect to it
            </Button>
          </MessageBarActions>
        </MessageBar>
      )}
      <forms.Details secret={activeSecret} />

      <Divider />

      <div className={styles.form}>
        <Field label="Label" hint="Shown on the start page and in the top-bar menu.">
          <Input value={formLabel} autoComplete="off" onChange={(_, d) => setLabel(d.value)} />
        </Field>
        <EnvironmentPicker
          environments={saved.environments}
          value={formEnvironment}
          onChange={setEnvironment}
          onCreate={saved.saveEnvironment}
          hint={environmentHint}
        />
      </div>
      <Checkbox
        label="Pin to the start page"
        checked={pinned}
        onChange={(_, d) => setPinned(d.checked === true)}
      />

      {(saveError || onceError) && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody className={styles.errorText}>
            <MessageBarTitle>{saveError ? 'Couldn’t save.' : 'Couldn’t connect.'}</MessageBarTitle>
            {saveError ?? onceError}
          </MessageBarBody>
        </MessageBar>
      )}

      <div className={styles.footer}>
        <Button
          appearance="primary"
          icon={saving ? <Spinner size="extra-tiny" /> : <PlugConnected20Regular />}
          disabled={!usable || !formLabel.trim() || busy}
          onClick={() => void saveAndConnect()}
        >
          Save and connect
        </Button>
        <Button
          icon={onceBusy ? <Spinner size="extra-tiny" /> : undefined}
          disabled={!usable || busy}
          onClick={connectOnce}
        >
          {onceBusy ? 'Connecting…' : 'Connect without saving'}
        </Button>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <span className={styles.grow} />
        {encrypted !== null && (
          <span className={styles.lock}>
            <LockClosed16Regular />
            {encrypted ? 'Saved encrypted with your Windows account' : 'Saved unencrypted: no secure storage here'}
          </span>
        )}
      </div>
    </section>
  );
}
