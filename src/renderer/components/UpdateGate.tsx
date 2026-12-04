import { useState } from 'react';
import {
  Button,
  MessageBar,
  MessageBarBody,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Checkmark16Regular, ShieldError24Regular, StoreMicrosoft20Regular } from '@fluentui/react-icons';
import type { AppFlavor, UpdateStatus } from '../../shared/types';
import { reasonPhrase, ruleDate } from '../updateText';

const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '48px 16px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  card: {
    width: 'min(600px, 100%)',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    padding: '32px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  head: { display: 'flex', alignItems: 'center', gap: '16px' },
  icon: {
    display: 'grid',
    placeItems: 'center',
    width: '48px',
    height: '48px',
    flexShrink: 0,
    borderRadius: '12px',
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    color: tokens.colorPaletteDarkOrangeForeground1,
  },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase600,
    lineHeight: tokens.lineHeightBase600,
    fontWeight: tokens.fontWeightSemibold,
  },
  why: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    color: tokens.colorNeutralForeground2,
  },
  facts: {
    display: 'grid',
    gridTemplateColumns: 'minmax(110px, 140px) minmax(0, 1fr)',
    gap: '6px 16px',
    margin: 0,
    padding: '12px 16px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    '& dt': { color: tokens.colorNeutralForeground3 },
    '& dd': { margin: 0, minWidth: 0, overflowWrap: 'anywhere' },
  },
  actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  hint: {
    margin: 0,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    color: tokens.colorNeutralForeground2,
  },
  kept: {
    margin: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    color: tokens.colorNeutralForeground2,
  },
  keptIcon: { flexShrink: 0, color: tokens.colorPaletteGreenForeground1 },
  foot: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 12px',
    paddingTop: '16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  footText: { flex: '1 1 280px' },
});

const INSTALLED_FROM: Record<AppFlavor, string> = {
  store: 'Microsoft Store',
  installer: 'Installer',
  dev: 'Development build',
};

interface Props {
  /** `required`. */
  status: UpdateStatus;
  flavor?: AppFlavor;
  checking: boolean;
  /** Opening the Store failed. */
  error: string | null;
  onOpenStore: () => void;
  onCheck: () => void;
}

/**
 * Shown in place of the tabs once this version is refused and no connection
 * is open. Nothing is lost: connections and settings stay as they are.
 */
export function UpdateGate({ status, flavor, checking, error, onOpenStore, onCheck }: Props) {
  const styles = useStyles();
  const [storeOpened, setStoreOpened] = useState(false);
  const from = status.from ?? Date.now();

  return (
    <main className={styles.root} aria-labelledby="update-gate-title">
      <div className={styles.card}>
        <div className={styles.head}>
          <span className={styles.icon} aria-hidden="true">
            <ShieldError24Regular />
          </span>
          <h1 id="update-gate-title" className={styles.title}>
            Update Ridestack to continue
          </h1>
        </div>

        <p className={styles.why}>
          Ridestack {status.version} can’t be used since {ruleDate(from, true)}: it{' '}
          {reasonPhrase(status.reason, status.minimum)}.
        </p>

        <dl className={styles.facts}>
          <dt>This version</dt>
          <dd>{status.version}</dd>
          <dt>Required</dt>
          <dd>{status.minimum} or later</dd>
          {flavor && (
            <>
              <dt>Installed from</dt>
              <dd>{INSTALLED_FROM[flavor]}</dd>
            </>
          )}
        </dl>

        {status.offline && status.receivedAt !== null && (
          <MessageBar intent="warning">
            <MessageBarBody>
              Can’t reach ridestack.dev right now. This rule was received on {ruleDate(status.receivedAt, true)}.
            </MessageBarBody>
          </MessageBar>
        )}
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}
        {storeOpened && (
          <p className={styles.hint}>
            Choose Update in the Store. Windows closes Ridestack to install it: start Ridestack again afterwards.
          </p>
        )}

        <div className={styles.actions}>
          {status.install === 'store' && (
            <Button
              appearance="primary"
              size="large"
              icon={<StoreMicrosoft20Regular />}
              onClick={() => {
                setStoreOpened(true);
                onOpenStore();
              }}
            >
              Open Microsoft Store
            </Button>
          )}
          <Button
            size="large"
            appearance={status.install === 'store' ? 'secondary' : 'primary'}
            disabled={checking}
            icon={checking ? <Spinner size="tiny" /> : undefined}
            onClick={onCheck}
          >
            Check again
          </Button>
        </div>

        <p className={styles.kept}>
          <Checkmark16Regular className={styles.keptIcon} />
          Your saved connections, environments and settings are kept.
        </p>

        <div className={styles.foot}>
          <span className={styles.footText}>
            Can’t install updates on this computer? Ask your administrator to update Ridestack.
          </span>
          <Button appearance="subtle" size="small" onClick={() => window.close()}>
            Close Ridestack
          </Button>
        </div>
      </div>
    </main>
  );
}
