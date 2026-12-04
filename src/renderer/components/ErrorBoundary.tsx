import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Text, Title3, makeStyles, tokens } from '@fluentui/react-components';
import { ArrowClockwise16Regular, ArrowCounterclockwise16Regular } from '@fluentui/react-icons';

const useStyles = makeStyles({
  root: {
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '12px',
    padding: '32px',
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
  },
  detail: {
    maxWidth: '640px',
    maxHeight: '160px',
    overflow: 'auto',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  hint: { color: tokens.colorNeutralForeground3, maxWidth: '640px', textAlign: 'center' },
  actions: { display: 'flex', gap: '8px' },
});

function ErrorFallback({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const styles = useStyles();
  return (
    <div className={styles.root} role="alert">
      <Title3>Something went wrong</Title3>
      <div className={styles.detail}>{error.message || String(error)}</div>
      <Text className={styles.hint}>
        Try again to go back to where you were. Reloading starts over from the start page and
        stops anything still running (purge, live tail).
      </Text>
      <div className={styles.actions}>
        <Button appearance="primary" icon={<ArrowCounterclockwise16Regular />} onClick={onRetry}>
          Try again
        </Button>
        <Button icon={<ArrowClockwise16Regular />} onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** Called once per caught error, e.g. to log it. */
  onError?: (error: Error) => void;
  /** What shows instead (the whole window's page by default); `retry` renders the children again. */
  fallback?: (error: Error, retry: () => void) => ReactNode;
  /** A new value (another entity, another message) renders the children again. */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

/**
 * Catches render errors anywhere below it and shows them, instead of React
 * unmounting the whole tree and leaving a blank window. The window has one, as
 * a last resort; each part of it has its own (ZoneBoundary), so a part that
 * fails leaves the others working.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
    this.props.onError?.(error);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.error && !Object.is(prev.resetKey, this.props.resetKey)) this.setState({ error: null });
  }

  private readonly retry = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (error) {
      return this.props.fallback ? this.props.fallback(error, this.retry) : <ErrorFallback error={error} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}
