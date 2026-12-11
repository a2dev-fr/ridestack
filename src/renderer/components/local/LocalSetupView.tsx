import { Button, MessageBar, MessageBarBody, ProgressBar, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Circle16Regular, CheckmarkCircle16Filled, Lightbulb16Regular } from '@fluentui/react-icons';
import type { LocalSetupProgress, LocalSetupStep, SavedConnection } from '../../../shared/types';
import { BrokerLogo } from '../../brokers/BrokerIdentity';

const useStyles = makeStyles({
  root: { flexGrow: 1, overflow: 'auto', backgroundColor: tokens.colorNeutralBackground2 },
  page: { display: 'flex', justifyContent: 'center', padding: '72px 16px 40px' },
  card: {
    width: 'min(600px, 100%)',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    padding: '24px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  head: { display: 'flex', alignItems: 'flex-start', gap: '12px' },
  logo: {
    flexShrink: 0,
    display: 'grid',
    placeItems: 'center',
    width: '40px',
    height: '40px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  h1: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  sub: { margin: 0, color: tokens.colorNeutralForeground3 },
  steps: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '4px' },
  step: { display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '8px 0' },
  icon: { flexShrink: 0, marginTop: '2px' },
  done: { color: tokens.colorPaletteGreenForeground1 },
  todo: { color: tokens.colorNeutralForeground3 },
  text: { flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' },
  current: { fontWeight: tokens.fontWeightSemibold },
  small: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  time: { flexShrink: 0, whiteSpace: 'nowrap', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  footText: { flexGrow: 1, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

interface Props {
  connection: SavedConnection;
  progress: LocalSetupProgress;
  /** Stops the setup and deletes the broker. */
  onCancel: () => void;
}

/** The tab of a local broker being set up: start, read, create, copy, connect. */
export function LocalSetupView({ connection: c, progress, onCancel }: Props) {
  const styles = useStyles();
  const source = c.local?.source;
  const read = progress.read;
  const steps: { id: LocalSetupStep; title: string; detail?: string }[] = [
    { id: 'start', title: 'Start the emulator', detail: `localhost:${c.local?.port} · ${c.local?.dataDir ?? ''}` },
  ];
  if (source?.kind === 'copy') {
    steps.push({
      id: 'read',
      title: `Read the configuration of ${source.label}`,
      detail: read ? `${read.queues} queues · ${read.topics} topics · ${read.subscriptions} subscriptions · ${read.rules} rules` : undefined,
    });
  }
  if (source?.kind !== 'empty') steps.push({ id: 'create', title: 'Create queues, topics and rules' });
  if (progress.finished.messages !== undefined || progress.step === 'messages') {
    steps.push({ id: 'messages', title: 'Copy queue messages' });
  }
  steps.push({ id: 'connect', title: 'Connect' });

  const order = steps.map((s) => s.id);
  const currentIndex = order.indexOf(progress.step);

  return (
    <div className={styles.root}>
      <div className={styles.page}>
        <div className={styles.card}>
          <div className={styles.head}>
            <span className={styles.logo}>
              <BrokerLogo broker="servicebus" size={24} />
            </span>
            <div>
              <h1 className={styles.h1}>Setting up {c.label}</h1>
              <p className={styles.sub}>
                An Azure Service Bus namespace on this computer
                {source?.kind === 'copy' ? `, with the structure of ${source.label}` : source?.kind === 'file' ? `, from ${source.fileName}` : ''}.
                Other tabs keep working meanwhile.
              </p>
            </div>
          </div>

          <ol className={styles.steps}>
            {steps.map((s, i) => {
              const took = progress.finished[s.id];
              const finished = took !== undefined && (i < currentIndex || (s.id === 'connect' && took !== undefined));
              const current = !finished && s.id === progress.step && !progress.error;
              return (
                <li key={s.id} className={styles.step}>
                  {finished ? (
                    <CheckmarkCircle16Filled className={mergeClasses(styles.icon, styles.done)} />
                  ) : current ? (
                    <Spinner size="extra-tiny" className={styles.icon} />
                  ) : (
                    <Circle16Regular className={mergeClasses(styles.icon, styles.todo)} />
                  )}
                  <div className={styles.text}>
                    <span className={current ? styles.current : undefined}>{s.title}</span>
                    {current && progress.total !== undefined && progress.total > 0 && (
                      <>
                        <ProgressBar value={(progress.done ?? 0) / progress.total} thickness="medium" />
                        <span className={styles.small}>
                          {progress.done ?? 0} of {progress.total}
                          {progress.detail ? ` · ${progress.detail}` : ''}
                        </span>
                      </>
                    )}
                    {s.detail && (finished || current) && <span className={styles.small}>{s.detail}</span>}
                  </div>
                  {finished && <span className={styles.time}>{(took / 1000).toFixed(1)} s</span>}
                </li>
              );
            })}
          </ol>

          {source?.kind !== 'empty' && !progress.error && (
            <MessageBar layout="multiline" icon={<Lightbulb16Regular />}>
              <MessageBarBody>
                Forwarding to an entity that isn’t created yet is set at the end, so the order of the copy doesn’t matter.
              </MessageBarBody>
            </MessageBar>
          )}
          {progress.error && (
            <MessageBar intent="error" layout="multiline">
              <MessageBarBody>{progress.error}</MessageBarBody>
            </MessageBar>
          )}

          <div className={styles.foot}>
            <span className={styles.footText}>Cancelling removes {c.label} and its data folder.</span>
            <Button onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
