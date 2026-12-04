import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Link,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { DocumentText20Regular, Info20Regular, Scales20Regular } from '@fluentui/react-icons';
import type { AppFlavor } from '../../../shared/types';
import { useAppInfo } from '../../hooks/useAppInfo';
import { useLoad } from '../../hooks/useLoad';
import { LoadError } from '../LoadError';
import { SettingCard, useSettingsStyles } from './parts';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  surface: { width: 'min(880px, calc(100vw - 48px))', maxWidth: 'none' },
  intro: { margin: '0 0 12px', fontSize: tokens.fontSizeBase300, color: tokens.colorNeutralForeground2 },
  text: {
    margin: 0,
    height: 'min(60vh, 560px)',
    overflow: 'auto',
    padding: '12px 14px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  error: { margin: '8px 0 0', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

const FLAVORS: Record<AppFlavor, string> = {
  store: 'Installed from the Microsoft Store.',
  installer: 'Installed with the Ridestack installer.',
  dev: 'Development build.',
};

/** Where Ridestack's source code is published: GPL-3.0 §6 offers it with each copy. */
const SOURCE_URL = 'https://github.com/a2dev-fr/ridestack';

/**
 * Settings › About: this version, Ridestack's own licence (the notices GPL-3.0 §5(d) asks an
 * interactive program to show), and the licences of the open-source software it is built with.
 */
export function AboutSection() {
  const s = useSettingsStyles();
  const info = useAppInfo();
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [licenseOpen, setLicenseOpen] = useState(false);
  return (
    <div className={s.stack}>
      <SettingCard
        icon={<Info20Regular />}
        title={info ? `Ridestack ${info.version}` : 'Ridestack'}
        description={info ? FLAVORS[info.flavor] : undefined}
      />
      <SettingCard
        icon={<Scales20Regular />}
        title="License"
        description={
          <>
            Copyright © 2026 A2DEV. Ridestack is free software: you can redistribute it and change it under the GNU
            General Public License, version 3 or later. It comes with no warranty. Source code:{' '}
            <span data-copy-value={SOURCE_URL} data-copy-what="Source code address">
              {SOURCE_URL}
            </span>
          </>
        }
        control={<Button onClick={() => setLicenseOpen(true)}>Show</Button>}
      />
      <LicenseDialog open={licenseOpen} onClose={() => setLicenseOpen(false)} />
      <SettingCard
        icon={<DocumentText20Regular />}
        title="Open-source licenses"
        description="Ridestack is built with open-source software: each part's license and copyright notice."
        control={<Button onClick={() => setNoticesOpen(true)}>Show</Button>}
      />
      <NoticesDialog open={noticesOpen} onClose={() => setNoticesOpen(false)} />
    </div>
  );
}

/** The GPL's full text, read from the repository's LICENSE: its own chunk, loaded when shown. */
const readLicense = (): Promise<string> => import('../../../../LICENSE?raw').then((m) => m.default);

function LicenseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const styles = useStyles();
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>GNU General Public License, version 3</DialogTitle>
          <DialogContent>{open && <LicenseText />}</DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function LicenseText() {
  const styles = useStyles();
  const { data, error, loading, retrying, failures, reload } = useLoad(readLicense, {
    message: 'Couldn’t read the license',
  });
  if (error) {
    return <LoadError error={error} title="Couldn’t read the license" onRetry={reload} retrying={retrying} failures={failures} />;
  }
  if (loading || data == null) return <Spinner size="tiny" label="Reading the license…" labelPosition="after" />;
  return (
    <pre className={styles.text} tabIndex={0} aria-label="License text">
      {data}
    </pre>
  );
}

function NoticesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const styles = useStyles();
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Open-source licenses</DialogTitle>
          <DialogContent>{open && <Notices />}</DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Stable, so useLoad reads once per opening. */
const readNotices = (): Promise<string | null> => electronAPI.getNotices();

function Notices() {
  const styles = useStyles();
  const { data, error, loading, retrying, failures, reload } = useLoad(readNotices, {
    message: 'Couldn’t read the open-source licenses',
  });
  const [chromiumError, setChromiumError] = useState<string | null>(null);

  const openChromium = (): void => {
    setChromiumError(null);
    electronAPI.openChromiumNotices().catch((e: unknown) => {
      setChromiumError(`Couldn’t open Chromium’s notices: ${(e as Error)?.message ?? String(e)}`);
    });
  };

  if (error) {
    return (
      <LoadError error={error} title="Couldn’t read the open-source licenses" onRetry={reload} retrying={retrying} failures={failures} />
    );
  }
  if (loading) return <Spinner size="tiny" label="Reading the licenses…" labelPosition="after" />;
  if (data === null) {
    return (
      <p className={styles.intro}>
        This development build has no notices yet: they are written when Ridestack is packaged (npm run notices writes
        those of the last package).
      </p>
    );
  }
  const packages = (data.match(/^={20,}$/gm) ?? []).length;
  return (
    <>
      <p className={styles.intro}>
        {packages} packages, Electron first. Chromium, which Electron is built on, lists its own in{' '}
        <Link as="button" inline onClick={openChromium}>
          Chromium’s notices
        </Link>
        .
      </p>
      <pre className={styles.text} tabIndex={0} aria-label="License texts">
        {data}
      </pre>
      {chromiumError && <p className={styles.error}>{chromiumError}</p>}
    </>
  );
}
