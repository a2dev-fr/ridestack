import { useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  Option,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { BrokerState } from '../../hooks/useBroker';
import type { EntityEditorMode } from '../../components/entityEditorMode';
import type {
  ActiveMqDestinationConfig,
  ArtemisAddressConfig,
  ArtemisQueueConfig,
  ArtemisRoutingType,
  EntityConfig,
} from '../../../shared/types';
import { NamespaceNote } from '../../components/NamespaceNote';

const useStyles = makeStyles({
  surface: { maxWidth: '560px', width: '100%' },
  form: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    columnGap: '16px',
    rowGap: '12px',
    paddingTop: '4px',
  },
  full: { gridColumn: '1 / -1' },
  checks: { gridColumn: '1 / -1', display: 'flex', gap: '16px', flexWrap: 'wrap' },
  error: { gridColumn: '1 / -1', color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  note: { gridColumn: '1 / -1', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

const ROUTING: { value: ArtemisRoutingType; label: string; hint: string }[] = [
  { value: 'anycast', label: 'Anycast', hint: 'Point to point: each message goes to one queue of the address.' },
  { value: 'multicast', label: 'Multicast', hint: 'Publish-subscribe: every queue of the address gets a copy.' },
];

interface Props {
  flavor: 'activemq' | 'artemis';
  editor: EntityEditorMode | null;
  broker: BrokerState;
  onClose: () => void;
}

/** Text as an optional whole number from -1: undefined when empty, NaN when not one. */
function optionalInt(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isInteger(n) && n >= -1 ? n : Number.NaN;
}

/**
 * Creates an ActiveMQ Classic queue or topic (a name is all they have), or
 * an Artemis queue or address, also from an existing one (Duplicate…).
 * Artemis also changes what it can on one that exists (Edit…): a queue's
 * filter and most consumers, an address's routing types.
 */
export function ActiveMqEntityEditor({ flavor, editor, broker, onClose }: Props) {
  const styles = useStyles();
  const kind = editor?.mode === 'create' ? editor.kind : editor?.mode === 'edit' ? editor.ref.kind : undefined;
  const editing = editor?.mode === 'edit' ? editor.ref : undefined;
  // Duplicate…: a new one with the settings of this one.
  const from = editor?.mode === 'create' ? editor.from : undefined;
  const [loading, setLoading] = useState(false);
  // "New queue…" on an Artemis address: the queue goes on that address.
  const onAddress = editor?.mode === 'create' && editor.parent?.kind === 'address' ? editor.parent : undefined;
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [routingType, setRoutingType] = useState<ArtemisRoutingType>('anycast');
  const [routingTypes, setRoutingTypes] = useState<ArtemisRoutingType[]>(['multicast']);
  const [durable, setDurable] = useState(true);
  const [filter, setFilter] = useState('');
  const [maxConsumers, setMaxConsumers] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each opening starts from scratch.
  const [openedFor, setOpenedFor] = useState<EntityEditorMode | null>(null);
  if (editor !== openedFor) {
    setOpenedFor(editor);
    setName('');
    setAddress(onAddress?.name ?? '');
    setRoutingType(onAddress ? 'multicast' : 'anycast');
    setRoutingTypes(['multicast']);
    setDurable(true);
    setFilter('');
    setMaxConsumers('');
    setError(null);
    setLoading(!!(editor?.mode === 'edit' || (editor?.mode === 'create' && editor.from)));
  }

  // Edit… and Duplicate… start from the entity's settings, read once per opening.
  const source = editing ?? from;
  useEffect(() => {
    if (!source) return;
    let current = true;
    broker.getEntityConfig(source.id).then(
      (c) => {
        if (!current) return;
        setName(editing ? c.name : `${c.name}-copy`);
        if ('broker' in c && c.broker === 'artemis') {
          if (c.kind === 'queue') {
            setAddress(c.address);
            setRoutingType(c.routingType);
            setDurable(c.durable);
            setFilter(c.filter ?? '');
            setMaxConsumers(c.maxConsumers === undefined || c.maxConsumers === -1 ? '' : String(c.maxConsumers));
          } else if (c.kind === 'address') {
            setRoutingTypes(c.routingTypes);
          }
        }
        setLoading(false);
      },
      (e: unknown) => {
        if (!current) return;
        setError(`Its settings couldn’t be read: ${(e as Error)?.message ?? String(e)}`);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
    // broker changes identity on every render; the entity read is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id]);

  const artemis = flavor === 'artemis';
  const open = editor !== null && (artemis ? kind === 'queue' || kind === 'address' : kind === 'queue' || kind === 'topic');
  const max = optionalInt(maxConsumers);
  const invalid = loading || !name.trim() || (max !== undefined && Number.isNaN(max)) || (kind === 'address' && routingTypes.length === 0);
  // Fixed once created: only the filter, the most consumers and an address's routing types change.
  const fixed = saving || loading || !!editing;

  const save = async (): Promise<void> => {
    if (invalid || !kind) return;
    setSaving(true);
    setError(null);
    try {
      let config: EntityConfig;
      if (!artemis) {
        const c: ActiveMqDestinationConfig = { broker: 'activemq', kind: kind === 'topic' ? 'topic' : 'queue', name: name.trim() };
        config = c;
      } else if (kind === 'address') {
        const c: ArtemisAddressConfig = { broker: 'artemis', kind: 'address', name: name.trim(), routingTypes };
        config = c;
      } else {
        const c: ArtemisQueueConfig = {
          broker: 'artemis',
          kind: 'queue',
          name: name.trim(),
          address: address.trim() || name.trim(),
          routingType,
          durable,
          filter: filter.trim() || undefined,
          maxConsumers: max,
        };
        config = c;
      }
      await broker.saveEntity(config, editing);
      if (onAddress) void broker.loadChildren(onAddress.id);
      onClose();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  const toggleRouting = (t: ArtemisRoutingType, on: boolean): void =>
    setRoutingTypes((list) => (on ? [...new Set([...list, t])] : list.filter((x) => x !== t)));

  const title = editing
    ? `Edit ${editing.kind} ${editing.name}`
    : from
      ? `Duplicate ${from.kind} ${from.name}`
      : kind === 'topic'
        ? 'New topic'
        : kind === 'address'
          ? 'New address'
          : onAddress
            ? `New queue on ${onAddress.name}`
            : 'New queue';

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !saving && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent className={styles.form}>
            <Field label="Name" required className={styles.full}>
              <Input value={name} autoComplete="off" disabled={fixed} onChange={(_, d) => setName(d.value)} />
            </Field>
            {artemis && kind === 'queue' && (
              <>
                <Field label="Address" hint="Where messages for this queue are sent. Empty: the queue's name (created if missing).">
                  <Input value={address} placeholder={name || undefined} disabled={fixed || !!onAddress} onChange={(_, d) => setAddress(d.value)} />
                </Field>
                <Field label="Routing type" hint={ROUTING.find((r) => r.value === routingType)?.hint}>
                  <Dropdown
                    value={ROUTING.find((r) => r.value === routingType)?.label}
                    selectedOptions={[routingType]}
                    disabled={fixed}
                    onOptionSelect={(_, d) => setRoutingType((d.optionValue as ArtemisRoutingType) ?? 'anycast')}
                  >
                    {ROUTING.map((r) => (
                      <Option key={r.value} value={r.value}>
                        {r.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Field label="Filter" hint="A JMS selector: only matching messages reach the queue. Empty: all of them." className={styles.full}>
                  <Input value={filter} disabled={saving || loading} placeholder="e.g. region = 'EU'" onChange={(_, d) => setFilter(d.value)} />
                </Field>
                <Field label="Max consumers" hint="Empty or -1: unlimited." validationMessage={Number.isNaN(max) ? 'A whole number from -1' : undefined}>
                  <Input value={maxConsumers} disabled={saving || loading} onChange={(_, d) => setMaxConsumers(d.value)} />
                </Field>
                <div className={styles.checks}>
                  <Checkbox label="Durable" checked={durable} disabled={fixed} onChange={(_, d) => setDurable(d.checked === true)} />
                </div>
              </>
            )}
            {artemis && kind === 'address' && (
              <div className={styles.checks}>
                {ROUTING.map((r) => (
                  <Checkbox
                    key={r.value}
                    label={r.label}
                    checked={routingTypes.includes(r.value)}
                    disabled={saving || loading}
                    onChange={(_, d) => toggleRouting(r.value, d.checked === true)}
                  />
                ))}
              </div>
            )}
            {!artemis && kind === 'topic' && (
              <span className={styles.note}>A topic keeps no messages: only its subscribers connected at the time get them.</span>
            )}
            <span className={styles.note}>
              {artemis
                ? kind === 'address'
                  ? 'The routing types can change later; the name can’t.'
                  : 'The filter and the most consumers can change later; the name, address, routing type and durability can’t.'
                : 'ActiveMQ destinations have no settings: a name is all there is.'}
            </span>
            {error && <span className={styles.error}>{error}</span>}
            <div className={styles.full}>
              <NamespaceNote />
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={saving || invalid} icon={saving || loading ? <Spinner size="tiny" /> : undefined} onClick={() => void save()}>
              {editing ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
