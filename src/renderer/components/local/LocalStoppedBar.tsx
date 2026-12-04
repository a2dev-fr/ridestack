import { Button, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, makeStyles } from '@fluentui/react-components';
import type { SavedConnection } from '../../../shared/types';
import { useLocalBrokers } from '../../hooks/useLocalBrokers';

const useStyles = makeStyles({
  bar: { margin: '8px 12px 0', flexShrink: 0 },
  text: { wordBreak: 'break-word' },
});

/**
 * Over the tab of a local broker whose emulator doesn't run (stopped from its card,
 * crashed, its port taken): what happened, and Start. Once it runs, the tab connects
 * again by itself (App, through onStarted).
 */
export function LocalStoppedBar({ connection: c }: { connection: SavedConnection }) {
  const styles = useStyles();
  const local = useLocalBrokers();
  const status = local.status(c.id);
  if (status.state === 'running') return null;
  const problem = status.state === 'failed' ? status.problem : undefined;
  const changing = status.state === 'starting' || status.state === 'stopping';

  const title =
    status.state === 'starting'
      ? `Starting ${c.label}…`
      : status.state === 'stopping'
        ? `Stopping ${c.label}…`
        : problem?.kind === 'crashed'
          ? `The emulator of ${c.label} stopped at ${new Date(problem.at).toLocaleTimeString()}.`
          : `${c.label} is stopped.`;
  const text =
    problem?.kind === 'portInUse'
      ? `Port ${problem.port} is used by another program.`
      : problem?.kind === 'missing'
        ? 'This build of Ridestack has no emulator for this system.'
        : problem?.kind === 'other'
          ? problem.message
          : changing
            ? null
            : problem?.kind === 'crashed'
              ? 'Its queues, topics and messages are kept, but for what its last second took in: this tab reads them again once it runs.'
              : 'Its queues, topics and messages are kept: this tab reads them again once it runs.';
  const suggestion = problem?.kind === 'portInUse' ? problem.suggestion : undefined;

  return (
    <MessageBar className={styles.bar} intent={problem ? 'warning' : 'info'} layout="multiline">
      <MessageBarBody className={styles.text}>
        <MessageBarTitle>{title}</MessageBarTitle>
        {text}
      </MessageBarBody>
      {!changing && problem?.kind !== 'missing' && (
        <MessageBarActions>
          {suggestion !== undefined && (
            <Button size="small" appearance="primary" onClick={() => void local.movePort(c.id, c.label, suggestion)}>
              Use port {suggestion}
            </Button>
          )}
          <Button
            size="small"
            appearance={suggestion === undefined ? 'primary' : 'secondary'}
            onClick={() => void local.act(c.id, c.label, 'start')}
          >
            {problem?.kind === 'crashed' ? 'Restart' : problem ? 'Try again' : 'Start'}
          </Button>
          {problem?.kind === 'crashed' && (
            <Button size="small" onClick={() => local.openLog(c.id)}>
              Show the log
            </Button>
          )}
        </MessageBarActions>
      )}
    </MessageBar>
  );
}
