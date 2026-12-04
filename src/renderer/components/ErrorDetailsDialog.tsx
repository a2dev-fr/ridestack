// The Error details dialog (design canvas « Ridestack — gestion des erreurs »): what
// happened and what to do, for everyone; the technical details, folded for an
// expected error; the report, masked by default, to copy, save or email to support.
// Opened from LoadError (Details, Report…), the activity log, and a failed part.
import { useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  MessageBar,
  MessageBarBody,
  Switch,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDownload20Regular,
  Checkmark16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Copy16Regular,
  Copy20Regular,
  Dismiss20Regular,
  Info16Regular,
  Mail20Regular,
} from '@fluentui/react-icons';
import { SUPPORT_EMAIL, type AppError } from '../../shared/errors';
import { MASKED_TOKEN } from '../../shared/redact';
import type { AppInfo } from '../../shared/types';
import { ERROR_ADVICE, ERROR_LEADS, causeText } from '../errorText';
import { buildReport } from '../errorReport';
import { knownNames } from '../knownNames';
import { electronAPI } from '../electronApi';
import { trackErrorReported } from '../telemetry';
import { useLogger } from '../hooks/useLogger';
import { useSaveFile } from '../hooks/useSaveFile';
import type { ErrorDetailsInfo } from '../hooks/useErrorDetails';
import { ERROR_ICONS_20 } from './LoadError';

const useStyles = makeStyles({
  surface: { width: '680px', maxWidth: 'calc(100vw - 48px)' },
  titleRow: { display: 'flex', alignItems: 'flex-start', gap: '12px' },
  titleIcon: {
    flexShrink: 0,
    width: '32px',
    height: '32px',
    marginTop: '2px',
    display: 'grid',
    placeItems: 'center',
    borderRadius: '50%',
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    backgroundColor: tokens.colorPaletteRedBackground1,
    color: tokens.colorPaletteRedForeground1,
  },
  titleText: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' },
  sub: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 8px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightRegular,
    color: tokens.colorNeutralForeground3,
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    height: '22px',
    paddingLeft: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorNeutralForeground1,
  },
  content: { display: 'flex', flexDirection: 'column', gap: '16px' },
  h: { margin: '0 0 4px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  p: { margin: 0, overflowWrap: 'anywhere' },
  lead: { fontWeight: tokens.fontWeightSemibold },
  advice: { margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' },
  tech: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, overflow: 'hidden' },
  techHead: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    minHeight: '36px',
    paddingRight: '4px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  techHeadOpen: { borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  spacer: { flex: 1 },
  pre: {
    margin: 0,
    height: '200px',
    overflow: 'auto',
    padding: '8px 12px',
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11px',
    lineHeight: '17px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    color: tokens.colorNeutralForeground1,
  },
  token: {
    padding: '0 2px',
    borderRadius: '3px',
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
  privacy: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '8px 12px 8px 4px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  small: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  privacyText: { display: 'flex', flexDirection: 'column', gap: '2px', paddingTop: '6px' },
  stat: { display: 'flex', alignItems: 'flex-start', gap: '6px' },
  code: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', color: tokens.colorNeutralForeground2 },
  done: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteGreenForeground1 },
});

type TechTab = 'error' | 'stack' | 'context' | 'activity';

const TOKEN = new RegExp(`(${MASKED_TOKEN.source})`, 'g');

/** A report section, its masked names and removed secrets picked out. */
function Highlighted({ text, className }: { text: string; className: string }) {
  const parts = text.split(TOKEN);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className={className}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

const time = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export interface ErrorDetailsDialogProps {
  error: AppError | null;
  info?: ErrorDetailsInfo;
  app: AppInfo | null;
  /** The error statistics are on: the dialog says what they counted. */
  statistics: boolean;
  onClose: () => void;
}

export function ErrorDetailsDialog({ error, info, app, statistics, onClose }: ErrorDetailsDialogProps) {
  return (
    <Dialog open={!!error} onOpenChange={(_, d) => !d.open && onClose()}>
      {error ? <Details key={error.id} error={error} info={info} app={app} statistics={statistics} onClose={onClose} /> : <></>}
    </Dialog>
  );
}

type Done = 'idCopied' | 'copied' | 'copyFailed' | 'saved' | 'mailed' | 'mailedNoCopy' | 'mailFailed';

function Details({ error, info, app, statistics, onClose }: Omit<ErrorDetailsDialogProps, 'error'> & { error: AppError }) {
  const styles = useStyles();
  const saveFile = useSaveFile();
  const { entries } = useLogger();
  // What the window knew when the dialog opened: the report doesn't move while it is read.
  const [log] = useState(entries);
  const [names] = useState(knownNames);
  const [masked, setMasked] = useState(true);
  const [techOpen, setTechOpen] = useState(error.code === 'bug');
  const [tab, setTab] = useState<TechTab>('error');
  const [done, setDone] = useState<Done | null>(null);

  const title = info?.title ?? 'Something went wrong';
  const report = useMemo(
    () => buildReport(error, { title, app, connection: info?.connection, environment: info?.environment, log, names }, masked),
    [error, title, app, info?.connection, info?.environment, log, names, masked],
  );

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await electronAPI.copyText(text);
      return true;
    } catch {
      return false;
    }
  };
  const copyReport = async (): Promise<void> => {
    if (await copyText(report.text)) {
      setDone('copied');
      trackErrorReported('copy', error, report.fingerprint);
    } else {
      setDone('copyFailed');
    }
  };
  const save = async (): Promise<void> => {
    const result = await saveFile(`ridestack-error-${error.id}.txt`, report.text, 'the error report');
    if (result.saved) {
      setDone('saved');
      trackErrorReported('save', error, report.fingerprint);
    }
  };
  const email = async (): Promise<void> => {
    // The report goes by the clipboard: mailto carries no attachment and long links get cut.
    const copied = await copyText(report.text);
    try {
      await electronAPI.emailSupport(report.subject, report.body);
      setDone(copied ? 'mailed' : 'mailedNoCopy');
      trackErrorReported('email', error, report.fingerprint);
    } catch {
      setDone('mailFailed');
    }
  };

  const lead = ERROR_LEADS[error.code];
  const isBug = error.code === 'bug';
  const emailButton = (
    <Button appearance={isBug ? 'primary' : 'secondary'} icon={<Mail20Regular />} onClick={() => void email()}>
      Email support
    </Button>
  );
  const closeButton = (
    <Button appearance={isBug ? 'secondary' : 'primary'} onClick={onClose}>
      Close
    </Button>
  );

  return (
    <DialogSurface className={styles.surface}>
      <DialogBody>
        <DialogTitle
          action={
            <DialogTrigger action="close">
              <Button appearance="subtle" aria-label="Close" icon={<Dismiss20Regular />} />
            </DialogTrigger>
          }
        >
          <div className={styles.titleRow}>
            <span className={styles.titleIcon}>{ERROR_ICONS_20[error.code]}</span>
            <div className={styles.titleText}>
              <span>{title}</span>
              <span className={styles.sub}>
                <span>{[info?.connection, info?.environment, time(error.at)].filter(Boolean).join(' · ')}</span>
                <span className={styles.chip}>
                  {error.id}
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={done === 'idCopied' ? <Checkmark16Regular /> : <Copy16Regular />}
                    aria-label="Copy the error ID"
                    title="Copy the error ID"
                    onClick={() => void copyText(error.id).then((ok) => ok && setDone('idCopied'))}
                  />
                </span>
              </span>
            </div>
          </div>
        </DialogTitle>
        <DialogContent className={styles.content}>
          <section>
            <h3 className={styles.h}>What happened</h3>
            <p className={styles.p}>
              {lead && <span className={styles.lead}>{lead} </span>}
              {causeText(error)}
            </p>
          </section>
          <section>
            <h3 className={styles.h}>What you can do</h3>
            <ul className={styles.advice}>
              {ERROR_ADVICE[error.code].map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>

          <div className={styles.tech}>
            <div className={mergeClasses(styles.techHead, techOpen && styles.techHeadOpen)}>
              <Button
                appearance="subtle"
                size="small"
                icon={techOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                aria-expanded={techOpen}
                onClick={() => setTechOpen((o) => !o)}
              >
                Technical details
              </Button>
              <span className={styles.spacer} />
              {techOpen && (
                <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as TechTab)} aria-label="Technical details">
                  <Tab value="error">Error</Tab>
                  <Tab value="stack">Stack</Tab>
                  <Tab value="context">Context</Tab>
                  <Tab value="activity">Activity</Tab>
                </TabList>
              )}
            </div>
            {techOpen && (
              <pre className={styles.pre} tabIndex={0} aria-label={`Technical details: ${tab}`}>
                <Highlighted text={report.sections[tab]} className={styles.token} />
              </pre>
            )}
          </div>

          <div className={styles.privacy}>
            <Switch checked={masked} onChange={(_, d) => setMasked(d.checked)} aria-labelledby="error-mask-label" />
            <div className={styles.privacyText}>
              <span id="error-mask-label">Hide names and addresses</span>
              <span className={styles.small}>
                {masked
                  ? 'Namespaces, entities, hosts, users and key names show as <queue-1>, <host-1>… here and in the report. Keys, passwords and tokens are always removed.'
                  : 'The details and the report show the real names. Keys, passwords and tokens are still removed.'}
              </span>
            </div>
          </div>

          {statistics && (
            <div className={mergeClasses(styles.stat, styles.small)}>
              <Info16Regular />
              <span>
                Counted in the error statistics as{' '}
                <code className={styles.code}>
                  {error.code} · {error.op} · {report.fingerprint}
                </code>
                , without any text. Nothing else leaves your computer unless you send it.
              </span>
            </div>
          )}

          {done === 'mailed' || done === 'mailedNoCopy' ? (
            <MessageBar intent="success">
              <MessageBarBody>
                Ridestack asked your email app for a message to {SUPPORT_EMAIL}.{' '}
                {done === 'mailed'
                  ? 'The report is on the clipboard: paste it into the email (Ctrl+V). Nothing opened? Save the report and attach it to an email.'
                  : 'The report couldn’t be copied: save it, and attach the file to the email.'}
              </MessageBarBody>
            </MessageBar>
          ) : done === 'mailFailed' ? (
            <MessageBar intent="warning">
              <MessageBarBody>
                No email app answered. Save the report and attach it to an email to {SUPPORT_EMAIL}.
              </MessageBarBody>
            </MessageBar>
          ) : done === 'copyFailed' ? (
            <MessageBar intent="warning">
              <MessageBarBody>The report couldn’t be copied. Save it instead.</MessageBarBody>
            </MessageBar>
          ) : null}
        </DialogContent>
        <DialogActions position="start">
          <Button appearance="subtle" icon={<Copy20Regular />} onClick={() => void copyReport()}>
            Copy report
          </Button>
          <Button appearance="subtle" icon={<ArrowDownload20Regular />} onClick={() => void save()}>
            Save…
          </Button>
          {(done === 'copied' || done === 'saved') && (
            <span className={mergeClasses(styles.small, styles.done)} role="status">
              <Checkmark16Regular />
              {done === 'copied' ? 'Report copied' : 'Report saved'}
            </span>
          )}
        </DialogActions>
        <DialogActions>
          {isBug ? (
            <>
              {closeButton}
              {emailButton}
            </>
          ) : (
            <>
              {emailButton}
              {closeButton}
            </>
          )}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  );
}
