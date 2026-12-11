// A new Azure Queue Storage queue: a name, checked against Azure's rules as it is typed. A
// queue has no settings to edit afterwards (capabilities.manage.edit is empty).
import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { BrokerState } from '../../hooks/useBroker';
import type { EntityEditorMode } from '../../components/entityEditorMode';
import type { QueueStorageQueueConfig } from '../../../shared/types';
import { checkQueueName, QUEUE_DEAD_LETTER_SUFFIX } from '../../../shared/queueNames';

const useStyles = makeStyles({
  surface: { maxWidth: '480px', width: '100%' },
  stack: { display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '4px' },
  note: { margin: 0, color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

interface Props {
  editor: EntityEditorMode | null;
  broker: BrokerState;
  onClose: () => void;
}

export function QueueStorageEntityEditor({ editor, broker, onClose }: Props) {
  // Mounted while open: each opening starts afresh.
  return editor && editor.mode === 'create' ? <NewQueueDialog broker={broker} onClose={onClose} /> : null;
}

function NewQueueDialog({ broker, onClose }: { broker: BrokerState; onClose: () => void }) {
  const styles = useStyles();
  const open = true;
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const problem = trimmed ? checkQueueName(trimmed) : null;
  // A name the sidebar already lists (its dead-letter queue is listed with it).
  const taken = (broker.roots.queue ?? []).some((n) => n.name === trimmed);
  // Azure Functions' failure queues are made by Functions: named like one, Ridestack files it with its queue.
  const deadLetterName = trimmed.endsWith(QUEUE_DEAD_LETTER_SUFFIX);

  const submit = async (): Promise<void> => {
    if (!trimmed || problem || taken) return;
    setSaving(true);
    setError(null);
    try {
      const config: QueueStorageQueueConfig = { broker: 'queuestorage', kind: 'queue', name: trimmed };
      await broker.saveEntity(config);
      onClose();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !saving && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>New queue</DialogTitle>
          <DialogContent className={styles.stack}>
            <Field
              label="Name"
              required
              validationState={problem || taken ? 'error' : 'none'}
              validationMessage={problem ?? (taken ? `${trimmed} already exists.` : undefined)}
              hint="3 to 63 lowercase letters, digits and hyphens."
            >
              <Input
                value={name}
                autoFocus
                spellCheck={false}
                placeholder="orders"
                disabled={saving}
                onChange={(_, d) => setName(d.value.toLowerCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
              />
            </Field>
            {deadLetterName && !problem && (
              <p className={styles.note}>
                Named like the queue Azure Functions puts a queue’s failed messages in: Ridestack shows it as that queue’s dead letters.
              </p>
            )}
            <p className={styles.note}>An empty queue. Azure Queue Storage keeps no settings with a queue: messages set their own expiry.</p>
            {error && <p className={styles.error}>{error}</p>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!trimmed || !!problem || taken || saving} icon={saving ? <Spinner size="tiny" /> : undefined} onClick={() => void submit()}>
              Create
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
