import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Option,
  OptionGroup,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { sendableGroups, type BrokerState } from '../hooks/useBroker';
import type {
  ConfigExport,
  ImportReport,
  MessageFile,
  SendMessageRequest,
} from '../../shared/types';
import { fromFileBody } from '../../shared/messageBody';
import { NamespaceNote } from './NamespaceNote';

const useStyles = makeStyles({
  body: { display: 'flex', flexDirection: 'column', gap: '12px' },
  hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  list: {
    maxHeight: '220px',
    overflow: 'auto',
    margin: 0,
    paddingLeft: '18px',
    fontSize: tokens.fontSizeBase200,
  },
  stats: { display: 'flex', gap: '16px', fontSize: tokens.fontSizeBase300 },
});

/** Accepts what Ridestack exports: either one MessageFile or an array of them. */
export function parseMessageFiles(content: string): MessageFile[] | MessageFile {
  const parsed = JSON.parse(content) as unknown;
  if (Array.isArray(parsed)) {
    if (!parsed.every((m) => m && typeof m === 'object' && 'body' in (m as object))) {
      throw new Error('Every entry must be a message with a "body".');
    }
    return parsed as MessageFile[];
  }
  return parsed as MessageFile;
}

function toRequest(m: MessageFile, index: number): Omit<SendMessageRequest, 'destination'> {
  let body: string | Uint8Array;
  try {
    body = fromFileBody(m);
  } catch (e) {
    throw new Error(`Message ${index + 1}: ${(e as Error)?.message ?? String(e)}`);
  }
  return {
    body,
    applicationProperties: m.applicationProperties,
    applicationPropertyTypes: m.applicationPropertyTypes,
    messageId: m.messageId,
    sessionId: m.sessionId,
    subject: m.subject,
    contentType: m.contentType,
    correlationId: m.correlationId,
    timeToLive: m.timeToLive,
    replyTo: m.replyTo,
    to: m.to,
    partitionKey: m.partitionKey,
  };
}

interface BulkSendProps {
  messages: MessageFile[] | null;
  fileName?: string;
  broker: BrokerState;
  onClose: () => void;
}

/** Sends every message of an exported file to a queue or topic. */
export function BulkSendDialog({ messages, fileName, broker, onClose }: BulkSendProps) {
  const styles = useStyles();
  // The destination's id, and its name as shown.
  const [destination, setDestination] = useState('');
  const [destinationName, setDestinationName] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Messages 1..sentCount already went to `destination`: Send resumes after them.
  const [sentCount, setSentCount] = useState(0);
  const total = messages?.length ?? 0;

  useEffect(() => {
    if (!messages) return;
    setDestination('');
    setDestinationName('');
    setError(null);
    setSentCount(0);
  }, [messages]);

  const send = async (): Promise<void> => {
    if (!messages || !destination) return;
    setSending(true);
    setError(null);
    try {
      const rest = messages.slice(sentCount).map((m, i) => toRequest(m, sentCount + i));
      const result = await broker.sendMessages(destination, rest);
      const done = sentCount + result.sent;
      if (!result.error) {
        onClose();
        return;
      }
      setSentCount(done);
      setError(
        `${done} of ${total} message(s) were sent, then: ${result.error}` +
          (done > 0 ? ` Sending again resumes with message ${done + 1}.` : ''),
      );
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={messages !== null} onOpenChange={(_, d) => !d.open && !sending && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Send {messages?.length ?? 0} messages</DialogTitle>
          <DialogContent className={styles.body}>
            <span className={styles.hint}>
              {fileName ? `From ${fileName}. ` : ''}Messages keep their body, properties, ids and
              labels; system fields such as the sequence number are assigned again.
            </span>
            <Field label="Destination" required>
              <Dropdown
                placeholder="Choose a queue or topic"
                value={destinationName}
                selectedOptions={destination ? [destination] : []}
                // Already-sent messages went to the previous destination.
                disabled={sending || sentCount > 0}
                onOptionSelect={(_, d) => {
                  setDestination(d.optionValue ?? '');
                  setDestinationName(d.optionText ?? '');
                }}
              >
                {sendableGroups(broker).map((g) => (
                  <OptionGroup key={g.kind} label={g.label}>
                    {g.entities.map((n) => (
                      <Option key={n.id} value={n.id} text={n.name}>
                        {n.name}
                      </Option>
                    ))}
                  </OptionGroup>
                ))}
              </Dropdown>
            </Field>
            <NamespaceNote />
            {error && <span className={styles.error}>{error}</span>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={sending} onClick={onClose}>
              {sentCount > 0 ? 'Close' : 'Cancel'}
            </Button>
            <Button
              appearance="primary"
              disabled={sending || !destination}
              icon={sending ? <Spinner size="tiny" /> : undefined}
              onClick={() => void send()}
            >
              {sentCount > 0 ? `Send the remaining ${total - sentCount}` : 'Send'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

interface ImportProps {
  data: ConfigExport | null;
  broker: BrokerState;
  onClose: () => void;
}

/** Confirms a namespace import, runs it, then shows what was created. */
export function ImportNamespaceDialog({ data, broker, onClose }: ImportProps) {
  const styles = useStyles();
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReport(null);
    setError(null);
  }, [data]);

  // A Service Bus export, or RabbitMQ definitions (any list may be missing from a hand-made file).
  const serviceBus = !!data && 'topics' in data ? data : null;
  const rabbit = !!data && !('topics' in data) ? data : null;
  const subscriptions =
    serviceBus?.topics.reduce((n, t) => n + (Array.isArray(t?.subscriptions) ? t.subscriptions.length : 0), 0) ?? 0;

  const run = async (): Promise<void> => {
    if (!data) return;
    setRunning(true);
    setError(null);
    try {
      setReport(await broker.importNamespace(data));
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog open={data !== null} onOpenChange={(_, d) => !d.open && !running && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{report ? 'Import finished' : rabbit ? 'Import RabbitMQ definitions?' : 'Import namespace configuration?'}</DialogTitle>
          <DialogContent className={styles.body}>
            {!report && rabbit ? (
              <>
                <span>
                  {rabbit.vhost ? (
                    <>
                      From virtual host <strong>{rabbit.vhost}</strong>
                    </>
                  ) : (
                    'From a RabbitMQ broker'
                  )}
                  {typeof rabbit.rabbitmq_version === 'string' ? ` (RabbitMQ ${rabbit.rabbitmq_version})` : ''}
                  {typeof rabbit.exported_at === 'string' ? `, exported ${rabbit.exported_at.slice(0, 10)}` : ''}:
                </span>
                <div className={styles.stats}>
                  <span>{rabbit.queues?.length ?? 0} queue(s)</span>
                  <span>{rabbit.exchanges?.length ?? 0} exchange(s)</span>
                  <span>{rabbit.bindings?.length ?? 0} binding(s)</span>
                  <span>{rabbit.policies?.length ?? 0} policy(ies)</span>
                </div>
                <span className={styles.hint}>
                  Missing exchanges, queues, bindings and policies are created as the file
                  describes them; a new binding or policy can apply to queues that already exist.
                  What already exists is left untouched. No messages are imported.
                </span>
                <NamespaceNote label="Into" />
              </>
            ) : !report ? (
              <>
                <span>
                  From <strong>{serviceBus?.namespace ?? 'an unknown namespace'}</strong>, exported{' '}
                  {typeof serviceBus?.exportedAt === 'string' ? serviceBus.exportedAt.slice(0, 10) : 'on an unknown date'}:
                </span>
                <div className={styles.stats}>
                  <span>{serviceBus?.queues.length ?? 0} queue(s)</span>
                  <span>{serviceBus?.topics.length ?? 0} topic(s)</span>
                  <span>{subscriptions} subscription(s)</span>
                </div>
                <span className={styles.hint}>
                  Missing entities are created with their settings and rules, including
                  subscriptions on topics that already exist (they start receiving that
                  topic&rsquo;s messages). Entities that already exist are left untouched. No
                  messages are imported.
                </span>
                <NamespaceNote label="Into namespace" />
              </>
            ) : (
              <>
                <div className={styles.stats}>
                  <span>{report.created.length} created</span>
                  <span>{report.skipped.length} already present</span>
                  <span>{report.failed.length} failed</span>
                </div>
                {report.failed.length > 0 && (
                  <ul className={styles.list}>
                    {report.failed.map((f) => (
                      <li key={f.name} className={styles.error}>
                        {f.name}: {f.error}
                      </li>
                    ))}
                  </ul>
                )}
                {report.created.length > 0 && (
                  <ul className={styles.list}>
                    {report.created.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {error && <span className={styles.error}>{error}</span>}
          </DialogContent>
          <DialogActions>
            {report ? (
              <Button appearance="primary" onClick={onClose}>
                Close
              </Button>
            ) : (
              <>
                <Button appearance="secondary" disabled={running} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  appearance="primary"
                  disabled={running}
                  icon={running ? <Spinner size="tiny" /> : undefined}
                  onClick={() => void run()}
                >
                  Import
                </Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
