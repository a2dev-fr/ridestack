import { useEffect, useState } from 'react';
import { Button, Link, Switch, makeStyles, tokens } from '@fluentui/react-components';
import {
  ArrowDownload20Regular,
  ArrowReset20Regular,
  ArrowUpload20Regular,
  Bug20Regular,
  Checkmark16Regular,
  DataUsage20Regular,
  Dismiss16Regular,
  History20Regular,
  LockClosed20Regular,
  PersonKey20Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import type { AppSettings } from '../../hooks/useSettings';
import { clearAllPreferences, createSettingsBackup, restoreSettingsBackup } from '../../hooks/useSettings';
import { useSaveFile } from '../../hooks/useSaveFile';
import { useErrors } from '../../hooks/useErrors';
import { SettingCard, useSettingsStyles } from './parts';
import { electronAPI } from '../../electronApi';
import { FEATURE_ENTRA } from '../../../shared/features';

const useStyles = makeStyles({
  list: { margin: '4px 0 0', paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '4px' },
  item: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase200 },
  yes: { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 },
  no: { color: tokens.colorPaletteRedForeground1, flexShrink: 0 },
  lists: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' },
  listTitle: { margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold },
  status: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200 },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  warn: { color: tokens.colorPaletteMarigoldForeground1 },
  done: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  policy: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

const onOff = (on: boolean) => (on ? 'On' : 'Off');

/** Settings › Privacy: usage and error statistics, and how connection strings are kept. */
export function PrivacySection({
  settings,
  onSave,
}: {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
}) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { report } = useErrors();
  const [encrypted, setEncrypted] = useState<boolean | null>(null);
  useEffect(() => {
    void electronAPI.isConnectionStorageEncrypted().then(setEncrypted, () => setEncrypted(null));
  }, []);
  // Until the statistics question is answered both are off; a switch set here answers it.
  const usageOn = settings.statisticsAsked && settings.usageStatistics;
  const errorsOn = settings.statisticsAsked && settings.errorStatistics;
  const [cleared, setCleared] = useState(false);
  const clearLibrary = async (): Promise<void> => {
    try {
      await electronAPI.clearComposerLibrary();
      setCleared(true);
    } catch (e) {
      report(e, { source: 'app', message: 'Could not clear the sent messages and templates', toast: { title: 'Couldn’t clear the sent messages and templates' } });
    }
  };
  const openPolicy = (): void => {
    electronAPI.openWebsite('/legal/privacy').catch((e: unknown) => {
      report(e, { source: 'app', message: 'Could not open the privacy policy', toast: { title: 'Couldn’t open the privacy policy' } });
    });
  };

  return (
    <div className={s.stack}>
      <SettingCard
        icon={<DataUsage20Regular />}
        title="Usage statistics"
        description="Counters that help decide what to improve, sent to Aptabase in the EU only if you agree. No cookies, no persistent identifier."
        control={
          <Switch
            checked={usageOn}
            label={onOff(usageOn)}
            labelPosition="before"
            onChange={(_, d) =>
              onSave({ ...settings, statisticsAsked: true, usageStatistics: d.checked, errorStatistics: errorsOn })
            }
          />
        }
      >
        <div className={styles.lists}>
          <div>
            <p className={styles.listTitle}>Sent</p>
            <ul className={styles.list}>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                Which features are used, such as “purge” or “live”, and the kind of broker
              </li>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                App version and build (Store or installer), Windows version, language and Chromium version
              </li>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                A random session number, kept in memory only
              </li>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                Your IP address, which Aptabase uses to count daily users and never stores
              </li>
            </ul>
          </div>
          <div>
            <p className={styles.listTitle}>Never sent</p>
            <ul className={styles.list}>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Namespace, broker, queue, topic, exchange or message names
              </li>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Message content
              </li>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Your name, this computer’s name or a device identifier
              </li>
            </ul>
          </div>
        </div>
      </SettingCard>
      <SettingCard
        icon={<Bug20Regular />}
        title="Error statistics"
        description="Counts the errors Ridestack shows, so the frequent ones get fixed first. Sent to Aptabase only if you agree, on its own switch."
        control={
          <Switch
            checked={errorsOn}
            label={onOff(errorsOn)}
            labelPosition="before"
            onChange={(_, d) =>
              onSave({ ...settings, statisticsAsked: true, usageStatistics: usageOn, errorStatistics: d.checked })
            }
          />
        }
      >
        <div className={styles.lists}>
          <div>
            <p className={styles.listTitle}>Sent</p>
            <ul className={styles.list}>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                The kind of error and the operation, such as “access refused” while reading messages
              </li>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                A signature, and for a bug where it happened in Ridestack’s code
              </li>
              <li className={styles.item}>
                <Checkmark16Regular className={styles.yes} />
                App version and build, Windows version, language, Chromium version and the session number
              </li>
            </ul>
          </div>
          <div>
            <p className={styles.listTitle}>Never sent</p>
            <ul className={styles.list}>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Error texts and reports: a report leaves only when you send it
              </li>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Namespace, host, queue, topic, exchange or key names
              </li>
              <li className={styles.item}>
                <Dismiss16Regular className={styles.no} />
                Message content
              </li>
            </ul>
          </div>
        </div>
      </SettingCard>
      <SettingCard
        icon={encrypted === false ? <Warning20Regular /> : <LockClosed20Regular />}
        title="Connection strings"
        description={
          encrypted === false
            ? 'This system offers no secure storage: saved connection strings are kept unencrypted.'
            : 'Encrypted with your Windows account. Only you, on this computer, can read them. They never leave the app.'
        }
        control={
          encrypted === null ? undefined : (
            <span className={`${styles.status} ${encrypted ? styles.ok : styles.warn}`}>
              {encrypted ? <LockClosed20Regular /> : <Warning20Regular />}
              {encrypted ? 'Encrypted' : 'Not encrypted'}
            </span>
          )
        }
      />
      {FEATURE_ENTRA && (
        <SettingCard
          icon={<PersonKey20Regular />}
          title="Microsoft Entra ID sign-ins"
          description="You sign in on Microsoft’s page, in your browser: your password never reaches Ridestack. Ridestack then reads Service Bus and Azure Resource Manager as you. It keeps each account’s sign-in encrypted like connection strings, on this computer only; Settings › Azure accounts or Your Azure can remove them."
        />
      )}
      <SettingCard
        icon={<History20Regular />}
        title="Sent messages and templates"
        description="New message keeps the last ten messages sent from each connection, and the templates you save, on this computer only, encrypted like connection strings. Clearing them doesn’t touch any broker."
        control={
          <Button disabled={cleared} onClick={() => void clearLibrary()}>
            {cleared ? 'Cleared' : 'Clear'}
          </Button>
        }
      />
      <p className={styles.policy}>
        Aptabase keeps statistics for up to 5 years.{' '}
        <Link as="button" inline onClick={openPolicy}>
          Privacy policy
        </Link>
      </p>
    </div>
  );
}

/** Settings › Backup & reset: export, import, reset every preference. */
export function BackupSection({ operationRunning }: { operationRunning?: boolean }) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const saveFile = useSaveFile();
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askReset, setAskReset] = useState(false);
  const reloadNote = operationRunning
    ? 'Not while a purge or bulk action runs: the window reloads, which would stop it.'
    : undefined;

  const exportSettings = async (): Promise<void> => {
    setError(null);
    setSaved(null);
    const json = JSON.stringify(createSettingsBackup(), null, 2);
    const date = new Date().toISOString().slice(0, 10);
    const name = `ridestack-settings-${date}.json`;
    const result = await saveFile(name, json, 'the settings');
    if (result.error) setError(result.error);
    else if (result.saved) setSaved(name);
  };

  const importSettings = async (): Promise<void> => {
    setError(null);
    try {
      const result = await electronAPI.showOpenDialog();
      if (result.canceled || !result.content) return;
      restoreSettingsBackup(result.content);
      // Layout sizes are read when views mount: reload to apply everything.
      window.location.reload();
    } catch (e) {
      setError((e as Error).message ?? String(e));
    }
  };

  return (
    <div className={s.stack}>
      <SettingCard
        icon={<ArrowDownload20Regular />}
        title="Export settings"
        description="Save every preference to a file: theme and colors, interface, timings, panel sizes and column widths. Saved connections are not included."
        control={<Button onClick={() => void exportSettings()}>Export…</Button>}
      >
        {saved && <span className={styles.done}>Saved as {saved}</span>}
      </SettingCard>
      <SettingCard
        icon={<ArrowUpload20Regular />}
        title="Import settings"
        description={reloadNote ?? 'Replace your preferences with a saved file. The window reloads, so you reconnect after.'}
        control={
          <Button disabled={operationRunning} onClick={() => void importSettings()}>
            Import…
          </Button>
        }
      />
      <SettingCard
        icon={<ArrowReset20Regular />}
        title="Reset all preferences"
        description={reloadNote ?? 'Back to the defaults, theme included. Saved connections are kept. The window reloads.'}
        control={
          askReset ? (
            <>
              <span className={styles.done}>Reset everything?</span>
              <Button appearance="subtle" onClick={() => setAskReset(false)}>
                Cancel
              </Button>
              <Button
                appearance="primary"
                disabled={operationRunning}
                onClick={() => {
                  clearAllPreferences();
                  window.location.reload();
                }}
              >
                Reset
              </Button>
            </>
          ) : (
            <Button disabled={operationRunning} onClick={() => setAskReset(true)}>
              Reset…
            </Button>
          )
        }
      />
      {error && <p className={s.error}>{error}</p>}
    </div>
  );
}
