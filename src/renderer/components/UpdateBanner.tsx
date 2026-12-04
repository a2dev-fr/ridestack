import {
  Button,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Dismiss16Regular, StoreMicrosoft16Regular } from '@fluentui/react-icons';
import type { UpdateStatus } from '../../shared/types';
import { daysLeftText, reasonPhrase, ruleDate } from '../updateText';

const useStyles = makeStyles({
  // Full width under the title bar: only the bottom edge keeps its border.
  bar: {
    flexShrink: 0,
    borderTopWidth: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    paddingLeft: '16px',
  },
  error: { marginRight: tokens.spacingHorizontalS, color: tokens.colorPaletteRedForeground1 },
});

interface Props {
  /** `soon` or `required`. */
  status: UpdateStatus;
  onOpenStore: () => void;
  /** Only before the date: hides it until Ridestack starts again (the title bar keeps a pill). */
  onHide?: () => void;
  /** Opening the Store failed. */
  error?: string | null;
}

/**
 * A required update, under the title bar of every tab. Before the date it is
 * orange and can be hidden; after it, red and there to stay, while the open
 * connections go on: the blocking screen only comes once none is left.
 */
export function UpdateBanner({ status, onOpenStore, onHide, error }: Props) {
  const styles = useStyles();
  const soon = status.state === 'soon';
  const from = status.from ?? Date.now();
  return (
    <MessageBar
      intent={soon ? 'warning' : 'error'}
      shape="square"
      politeness={soon ? 'polite' : 'assertive'}
      className={styles.bar}
    >
      <MessageBarBody>
        {soon ? (
          <>
            <MessageBarTitle>Update required by {ruleDate(from)}</MessageBarTitle> ({daysLeftText(from)}). Ridestack{' '}
            {status.version} {reasonPhrase(status.reason, status.minimum)}.
          </>
        ) : (
          <>
            <MessageBarTitle>This version is no longer supported since {ruleDate(from)}.</MessageBarTitle>{' '}
            Finish what you’re doing: once no connection is open, Ridestack asks for the update.
          </>
        )}
      </MessageBarBody>
      <MessageBarActions
        containerAction={
          onHide && (
            <Button
              appearance="transparent"
              aria-label="Hide until Ridestack starts again"
              title="Hide until Ridestack starts again"
              icon={<Dismiss16Regular />}
              onClick={onHide}
            />
          )
        }
      >
        {error && <span className={styles.error}>{error}</span>}
        {status.install === 'store' && (
          <Button size="small" appearance="primary" icon={<StoreMicrosoft16Regular />} onClick={onOpenStore}>
            Update in Microsoft Store
          </Button>
        )}
      </MessageBarActions>
    </MessageBar>
  );
}
