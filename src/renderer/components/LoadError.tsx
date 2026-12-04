// A read that failed, shown the same way everywhere (design canvas « Ridestack —
// gestion des erreurs »): the title says what failed (from the operation), the
// cause why (a lead from the error's code, then the broker's own words), and the
// actions what to do (from the code). Four sizes: a whole zone (page), a tab or a
// card (section), one line of a list (inline), and a banner when only part of
// what was asked could be read (LoadErrorBanner).
import { createContext, useContext, useEffect, useRef, useState, type ReactElement } from 'react';
import { Button, Link, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  Bug20Regular,
  Bug24Regular,
  CloudOff20Regular,
  CloudOff24Regular,
  DocumentSearch20Regular,
  DocumentSearch24Regular,
  ErrorCircle16Regular,
  Info16Regular,
  Gauge20Regular,
  Gauge24Regular,
  Key20Regular,
  Key24Regular,
  Timer20Regular,
  Timer24Regular,
  Warning16Regular,
  Warning20Regular,
  Warning24Regular,
} from '@fluentui/react-icons';
import type { AppError, ErrorCode } from '../../shared/errors';
import { needsSignIn } from '../../shared/entra';
import { ERROR_LEADS, causeLine, causeText } from '../errorText';
import { useErrorDetails, type ErrorDetailsInfo } from '../hooks/useErrorDetails';

/** What a connection tab offers for the codes that call for it (ConnectionWorkspace provides it). */
export interface LoadErrorActions {
  /** auth: opens the tab's saved connection in the editor. */
  editConnection?: () => void;
  /**
   * auth, from an Entra ID connection whose account has to sign in again: opens Microsoft's
   * sign-in in the browser; true once signed in (the part then reads again).
   */
  signIn?: () => Promise<boolean>;
  /** notFound: lists the entities again. */
  refreshList?: () => void;
  /** Where the errors of this part happen (the tab's connection), for the Error details dialog. */
  scope?: ErrorDetailsInfo;
}

export const LoadErrorActionsContext = createContext<LoadErrorActions>({});

/** The icon of each code, in the error colour (LoadError, the Error details dialog). */
export const ERROR_ICONS_20: Record<ErrorCode, ReactElement> = {
  auth: <Key20Regular />,
  network: <CloudOff20Regular />,
  notFound: <DocumentSearch20Regular />,
  busy: <Gauge20Regular />,
  timeout: <Timer20Regular />,
  refused: <Warning20Regular />,
  bug: <Bug20Regular />,
};

export const ERROR_ICONS_24: Record<ErrorCode, ReactElement> = {
  auth: <Key24Regular />,
  network: <CloudOff24Regular />,
  notFound: <DocumentSearch24Regular />,
  busy: <Gauge24Regular />,
  timeout: <Timer24Regular />,
  refused: <Warning24Regular />,
  bug: <Bug24Regular />,
};

/** Automatic retries in a row, for codes that pass by themselves (network, busy). */
const AUTO_RETRIES = 2;

function autoRetryDelay(error: AppError): number | null {
  if (error.code === 'network') return 10_000;
  if (error.code === 'busy') return Math.min(Math.max(error.retryAfterMs ?? 8_000, 1_000), 60_000);
  return null;
}

/**
 * Seconds left before an automatic retry, or null when none is due: network and
 * busy errors try again by themselves, twice; after that, only the user does.
 * Only where the caller counts the failures: without a count it could go on forever.
 */
function useAutoRetry(error: AppError, failures: number | undefined, onRetry: (() => void) | undefined, retrying: boolean): number | null {
  const delay = onRetry && failures !== undefined && failures <= AUTO_RETRIES ? autoRetryDelay(error) : null;
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (delay === null || retrying) {
      setLeft(null);
      return;
    }
    const due = Date.now() + delay;
    setLeft(Math.ceil(delay / 1000));
    const timer = window.setInterval(() => {
      const ms = due - Date.now();
      if (ms > 0) {
        setLeft(Math.ceil(ms / 1000));
        return;
      }
      window.clearInterval(timer);
      setLeft(null);
      retryRef.current?.();
    }, 250);
    return () => window.clearInterval(timer);
    // Starts again for each new error (its id), not for each render.
  }, [error.id, delay, retrying]);
  return left;
}

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    // In a zone lower than the error, it scrolls from its top: Details and the ID stay in reach.
    justifyContent: 'safe center',
    overflowY: 'auto',
    minHeight: 0,
    maxHeight: '100%',
    gap: '10px',
    padding: '32px 24px',
    textAlign: 'center',
    boxSizing: 'border-box',
  },
  badge: {
    width: '48px',
    height: '48px',
    flexShrink: 0,
    display: 'grid',
    placeItems: 'center',
    borderRadius: '50%',
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    backgroundColor: tokens.colorPaletteRedBackground1,
    color: tokens.colorPaletteRedForeground1,
  },
  pageTitle: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  pageCause: {
    margin: 0,
    maxWidth: '480px',
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    color: tokens.colorNeutralForeground2,
    overflowWrap: 'anywhere',
  },
  lead: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  pageActions: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px', marginTop: '6px' },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 12px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  pageMeta: { justifyContent: 'center' },
  detailsLink: { fontSize: tokens.fontSizeBase200 },
  id: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', color: tokens.colorNeutralForeground4, userSelect: 'text' },
  section: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '12px',
    padding: '12px 12px 12px 14px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  sectionIcon: { flexShrink: 0, marginTop: '1px', color: tokens.colorPaletteRedForeground1, display: 'flex' },
  sectionBody: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
  sectionTitle: {
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  sectionCause: {
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
    overflowWrap: 'anywhere',
  },
  sectionActions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '8px' },
  inline: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    minHeight: '24px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  inlineIcon: { flexShrink: 0, display: 'flex', color: tokens.colorPaletteRedForeground1 },
  inlineText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  banner: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 8px 6px 12px',
    border: `1px solid ${tokens.colorPaletteDarkOrangeBorder1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground1,
  },
  bannerIcon: { flexShrink: 0, display: 'flex', color: tokens.colorPaletteDarkOrangeForeground1 },
  bannerText: { flex: '1 1 200px', minWidth: 0 },
});

export interface LoadErrorProps {
  error: AppError;
  /** What failed, from the operation: "Couldn’t read the messages". */
  title: string;
  size?: 'page' | 'section' | 'inline';
  /** Reads again; without it there is no Retry (and no automatic retry). */
  onRetry?: () => void;
  /** A retry is running: only its button changes. */
  retrying?: boolean;
  /**
   * Failures in a row, this one included. Given, network and busy errors try again
   * by themselves (twice), and from two it says so; not given, only the user retries.
   */
  failures?: number;
  /** Off for a read that runs again by itself anyway (a poll). */
  autoRetry?: boolean;
  /** "Show again" for a part that failed to render. */
  retryLabel?: string;
  className?: string;
}

interface Action {
  label: string;
  onClick: () => void;
  primary: boolean;
  retry?: boolean;
}

export function LoadError({
  error,
  title,
  size = 'section',
  onRetry,
  retrying = false,
  failures,
  autoRetry = true,
  retryLabel = 'Retry',
  className,
}: LoadErrorProps) {
  const styles = useStyles();
  const offered = useContext(LoadErrorActionsContext);
  const details = useErrorDetails();
  const left = useAutoRetry(error, failures, autoRetry ? onRetry : undefined, retrying);
  const openDetails = details ? (): void => details.show(error, { ...offered.scope, title }) : undefined;
  // A bug's report is what we need; after three failures, anything's is worth sending.
  const report = !!openDetails && (error.code === 'bug' || (failures ?? 0) >= 3);
  const lead = ERROR_LEADS[error.code];
  const cause = causeText(error);

  const actions: Action[] = [];
  const signIn = offered.signIn;
  if (error.code === 'auth' && signIn && needsSignIn(error)) {
    actions.push({
      label: 'Sign in again',
      onClick: () => void signIn().then((ok) => ok && onRetry?.()),
      primary: true,
    });
  } else if (error.code === 'auth' && offered.editConnection) {
    actions.push({ label: 'Edit connection', onClick: offered.editConnection, primary: true });
  }
  if (error.code === 'notFound' && offered.refreshList) {
    actions.push({ label: 'Refresh the list', onClick: offered.refreshList, primary: true });
  }
  if (onRetry) {
    // Retry leads only where trying again is what helps (a bug's report leads instead).
    const leads = actions.length === 0 && (error.code === 'timeout' || error.code === 'refused' || (error.code === 'bug' && !report));
    actions.push({ label: left !== null ? 'Retry now' : retryLabel, onClick: onRetry, primary: leads, retry: true });
  }
  if (report && openDetails) {
    actions.push({ label: 'Report…', onClick: openDetails, primary: error.code === 'bug' });
  }

  const meta = (
    <>
      {left !== null ? (
        <span>Trying again in {left} s</span>
      ) : failures !== undefined && failures > 1 ? (
        <span>Failed {failures} times</span>
      ) : null}
      {openDetails && (
        <Link as="button" className={styles.detailsLink} onClick={openDetails}>
          Details
        </Link>
      )}
      <span className={styles.id} title="Error ID: what support asks for">
        {error.id}
      </span>
    </>
  );

  if (size === 'inline') {
    return (
      <div className={mergeClasses(styles.inline, className)} role="alert" title={`${title}. ${causeLine(error)} (${error.id})`}>
        <span className={styles.inlineIcon}>
          <ErrorCircle16Regular />
        </span>
        <span className={styles.inlineText}>{title}</span>
        {onRetry && (
          <Button
            size="small"
            appearance="subtle"
            icon={retrying ? <Spinner size="extra-tiny" /> : <ArrowClockwise16Regular />}
            disabled={retrying}
            onClick={onRetry}
          >
            {retrying ? 'Retrying…' : left !== null ? `Retry (${left} s)` : retryLabel}
          </Button>
        )}
        {openDetails && (
          <Button size="small" appearance="subtle" icon={<Info16Regular />} aria-label="Details" title="Details" onClick={openDetails} />
        )}
      </div>
    );
  }

  const buttons = actions.map((a) => (
    <Button
      key={a.label}
      size={size === 'section' ? 'small' : 'medium'}
      appearance={a.primary ? 'primary' : 'secondary'}
      icon={a.retry && retrying ? <Spinner size="extra-tiny" /> : undefined}
      disabled={a.retry && retrying}
      onClick={a.onClick}
    >
      {a.retry && retrying ? 'Retrying…' : a.label}
    </Button>
  ));

  if (size === 'page') {
    return (
      <div className={mergeClasses(styles.page, className)} role="alert">
        <div className={styles.badge}>{ERROR_ICONS_24[error.code]}</div>
        <h2 className={styles.pageTitle}>{title}</h2>
        <p className={styles.pageCause}>
          {lead && <span className={styles.lead}>{lead} </span>}
          {cause}
        </p>
        {buttons.length > 0 && <div className={styles.pageActions}>{buttons}</div>}
        <div className={mergeClasses(styles.meta, styles.pageMeta)}>{meta}</div>
      </div>
    );
  }

  return (
    <div className={mergeClasses(styles.section, className)} role="alert">
      <span className={styles.sectionIcon}>{ERROR_ICONS_20[error.code]}</span>
      <div className={styles.sectionBody}>
        <span className={styles.sectionTitle}>{title}</span>
        <p className={styles.sectionCause}>
          {lead && <span className={styles.lead}>{lead} </span>}
          {cause}
        </p>
        <div className={styles.sectionActions}>
          {buttons}
          <div className={styles.meta}>{meta}</div>
        </div>
      </div>
    </div>
  );
}

export interface LoadErrorBannerProps {
  /** What couldn’t be read, and what that changes: "3 topics couldn’t list their subscriptions." */
  text: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

/** Part of what was asked couldn’t be read: what is shown is incomplete, and says so. */
export function LoadErrorBanner({ text, detail, onRetry, retrying = false, className }: LoadErrorBannerProps) {
  const styles = useStyles();
  return (
    <div className={mergeClasses(styles.banner, className)} role="status">
      <span className={styles.bannerIcon}>
        <Warning16Regular />
      </span>
      <span className={styles.bannerText}>
        <b>{text}</b>
        {detail && ` ${detail}`}
      </span>
      {onRetry && (
        <Button
          size="small"
          appearance="subtle"
          icon={retrying ? <Spinner size="extra-tiny" /> : <ArrowClockwise16Regular />}
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? 'Retrying…' : 'Retry'}
        </Button>
      )}
    </div>
  );
}
