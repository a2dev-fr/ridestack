import { useEffect, useState, type ReactNode } from 'react';
import { makeStyles } from '@fluentui/react-components';
import { ErrorBoundary } from './ErrorBoundary';
import { LoadError } from './LoadError';
import { asAppError, useErrors } from '../hooks/useErrors';

const useStyles = makeStyles({
  fallback: { flex: '1 1 0', minWidth: 0, minHeight: 0, alignSelf: 'stretch' },
  hidden: { display: 'none' },
});

interface FallbackProps {
  error: Error;
  title: string;
  zone: string;
  size: 'page' | 'section';
  retry: () => void;
  hidden: boolean;
}

/** A part that failed to render: reported once, then shown with LoadError (the same error ID in both). */
function ZoneFallback({ error, title, zone, size, retry, hidden }: FallbackProps) {
  const styles = useStyles();
  const { report } = useErrors();
  // A render error is a bug, whatever its kind.
  const [appError] = useState(() => asAppError(error, 'render', 'bug'));
  useEffect(() => {
    report(appError, { source: 'app', message: `Display error: ${zone}`, surface: 'crash' });
  }, [appError, report, zone]);
  return (
    <LoadError
      size={size}
      className={hidden ? styles.hidden : styles.fallback}
      error={appError}
      title={title}
      onRetry={retry}
      retryLabel="Show again"
    />
  );
}

interface Props {
  children: ReactNode;
  /** What shows when it fails: "This message couldn’t be shown". */
  title: string;
  /** For the activity log: "the sidebar", "the message". */
  zone: string;
  size?: 'page' | 'section';
  /** A new value (another entity, another message) shows the part again. */
  resetKey?: unknown;
  /** The part isn't shown (a tab in the background): neither is what replaces it. */
  hidden?: boolean;
}

/**
 * One part of the window that fails alone: a render error inside shows
 * LoadError in its place (Show again renders it again), and the rest of the
 * window, the other tabs included, goes on working.
 */
export function ZoneBoundary({ children, title, zone, size = 'page', resetKey, hidden = false }: Props) {
  return (
    <ErrorBoundary
      resetKey={resetKey}
      fallback={(error, retry) => <ZoneFallback error={error} title={title} zone={zone} size={size} retry={retry} hidden={hidden} />}
    >
      {children}
    </ErrorBoundary>
  );
}
