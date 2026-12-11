import { useCallback, useState } from 'react';
import {
  Button,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  Tooltip,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Add16Regular, ArrowClockwise16Regular, Delete16Regular, Dismiss16Regular } from '@fluentui/react-icons';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LoadError } from '../../components/LoadError';
import type { BrokerState } from '../../hooks/useBroker';
import { useLoad } from '../../hooks/useLoad';
import { useAllowed } from '../../hooks/useTabEnvironment';
import { LockedButton } from '../../components/Locked';
import type { BindingInfo, EntityRef } from '../../../shared/types';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 12px',
    backgroundColor: tokens.colorNeutralBackground2,
    flexShrink: 0,
  },
  title: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold },
  count: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  spacer: { flex: 1 },
  scroll: { flex: 1, minHeight: 0, overflow: 'auto' },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: tokens.fontSizeBase200,
    '& th, & td': {
      padding: '6px 12px',
      textAlign: 'left',
      verticalAlign: 'top',
      borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    },
    '& th': { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  dim: { color: tokens.colorNeutralForeground3 },
  empty: { padding: '16px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  error: { padding: '8px 12px', color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  loadError: { margin: '8px 12px' },
  form: { display: 'flex', flexDirection: 'column', gap: '12px' },
  headerRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: '8px', alignItems: 'center' },
});

interface Props {
  /** An exchange (its bindings to queues) or a queue (the exchanges bound to it). */
  entity: EntityRef;
  brokerRef: React.MutableRefObject<BrokerState>;
}

/** RabbitMQ bindings of an exchange or a queue: how messages get from one to the other. */
export function BindingsSection({ entity, brokerRef }: Props) {
  const styles = useStyles();
  // Locked by the tab's environment: Add binding stays, greyed with the reason; the rows lose their buttons.
  const editLock = useAllowed().locked('manage');
  const canEdit = !editLock;
  const fromExchange = entity.kind === 'exchange';
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<BindingInfo | null>(null);
  const entityId = entity.id;

  const read = useCallback(() => brokerRef.current.listBindings(entityId), [entityId, brokerRef]);
  const {
    data: bindings,
    error,
    retrying,
    failures,
    reload: load,
  } = useLoad<BindingInfo[]>(read, { message: `Couldn’t read the bindings of "${entity.name}"` });

  const names = (kind: 'queue' | 'exchange'): string[] =>
    (brokerRef.current.roots[kind] ?? []).map((n) => n.name).sort((a, b) => a.localeCompare(b));

  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <span className={styles.title}>{fromExchange ? 'Bindings to queues and exchanges' : 'Exchanges bound to this queue'}</span>
        <span className={styles.count}>{bindings ? `${bindings.length} binding(s)` : ''}</span>
        <div className={styles.spacer} />
        {editLock ? (
          <LockedButton size="small" appearance="subtle" icon={<Add16Regular />} reason={editLock}>
            Add binding
          </LockedButton>
        ) : (
          <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAdding(true)}>
            Add binding
          </Button>
        )}
        <Tooltip content="Reload bindings" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={load} />
        </Tooltip>
      </div>
      {error && (
        <LoadError
          className={styles.loadError}
          error={error}
          title="Couldn’t read the bindings"
          onRetry={load}
          retrying={retrying}
          failures={failures}
        />
      )}
      <div className={styles.scroll}>
        {bindings === null ? (
          !error && (
            <div className={styles.empty}>
              <Spinner size="tiny" label="Loading bindings…" />
            </div>
          )
        ) : bindings.length === 0 ? (
          <div className={styles.empty}>
            {fromExchange
              ? 'No bindings: messages published to this exchange go nowhere.'
              : 'No exchange is bound to this queue: it only receives messages sent to it directly.'}
          </div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{fromExchange ? 'To' : 'From exchange'}</th>
                <th>Routing key</th>
                <th>Arguments</th>
                {canEdit && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {bindings.map((b) => (
                <tr key={`${b.source}|${b.destinationType}|${b.destination}|${b.key}`}>
                  <td>
                    {fromExchange ? (
                      <>
                        <span className={styles.dim}>{b.destinationType} </span>
                        {b.destination}
                      </>
                    ) : (
                      b.source
                    )}
                  </td>
                  <td className={styles.mono}>{b.routingKey || <span className={styles.dim}>(any)</span>}</td>
                  <td className={styles.mono}>{b.arguments ? JSON.stringify(b.arguments) : ''}</td>
                  {canEdit && (
                    <td>
                      <Tooltip content="Delete this binding" relationship="label">
                        <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setDeleting(b)} />
                      </Tooltip>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <BindingEditorDialog
        open={adding}
        entity={entity}
        queues={adding ? names('queue') : []}
        exchanges={adding ? names('exchange') : []}
        typeOf={(name) => (brokerRef.current.roots.exchange ?? []).find((n) => n.name === name)?.detail}
        onCancel={() => setAdding(false)}
        onSave={async (binding) => {
          await brokerRef.current.createBinding(binding);
          setAdding(false);
          load();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this binding?"
        confirmLabel="Delete"
        confirmIcon={<Delete16Regular />}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await brokerRef.current.deleteBinding(deleting);
          setDeleting(null);
          load();
        }}
      >
        Messages published to <strong>{deleting?.source}</strong>
        {deleting?.routingKey ? ` with routing key ${deleting.routingKey}` : ''} will stop reaching{' '}
        <strong>{deleting?.destination}</strong> through this binding.
      </ConfirmDialog>
    </div>
  );
}

interface EditorProps {
  open: boolean;
  entity: EntityRef;
  queues: string[];
  exchanges: string[];
  /** An exchange's type (direct, topic, fanout, headers), by name. */
  typeOf: (exchange: string) => string | undefined;
  onCancel: () => void;
  onSave: (binding: Omit<BindingInfo, 'key'>) => Promise<void>;
}

function BindingEditorDialog({ open, entity, queues, exchanges, typeOf, onCancel, onSave }: EditorProps) {
  const styles = useStyles();
  const fromExchange = entity.kind === 'exchange';
  // The other end: a queue or exchange (from an exchange), or an exchange (to a queue).
  const [other, setOther] = useState('');
  const [otherIsExchange, setOtherIsExchange] = useState(false);
  const [routingKey, setRoutingKey] = useState('');
  // A headers exchange matches on header values instead of a routing key (design D13).
  const [xMatch, setXMatch] = useState<'all' | 'any'>('all');
  const [headerRows, setHeaderRows] = useState<{ key: string; value: string }[]>([{ key: '', value: '' }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setOther('');
      setOtherIsExchange(false);
      setRoutingKey('');
      setXMatch('all');
      setHeaderRows([{ key: '', value: '' }]);
      setError(null);
    }
  }

  // The exchange the binding starts from: this one, or the one picked.
  const sourceType = (fromExchange ? entity.detail : typeOf(other.trim()))?.toLowerCase();
  const headers = sourceType === 'headers';
  const args = (): Record<string, string> | undefined => {
    if (!headers) return undefined;
    const out: Record<string, string> = { 'x-match': xMatch };
    for (const r of headerRows) if (r.key.trim()) out[r.key.trim()] = r.value;
    return out;
  };

  const options = fromExchange ? (otherIsExchange ? exchanges.filter((e) => e !== entity.name) : queues) : exchanges;

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await onSave(
        fromExchange
          ? { source: entity.name, destination: other.trim(), destinationType: otherIsExchange ? 'exchange' : 'queue', routingKey: headers ? '' : routingKey, arguments: args() }
          : { source: other.trim(), destination: entity.name, destinationType: 'queue', routingKey: headers ? '' : routingKey, arguments: args() },
      );
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !saving && onCancel()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{fromExchange ? `Bind exchange ${entity.name}` : `Bind an exchange to ${entity.name}`}</DialogTitle>
          <DialogContent className={styles.form}>
            {fromExchange && (
              <Field label="Destination">
                <Combobox
                  value={otherIsExchange ? 'Exchange' : 'Queue'}
                  selectedOptions={[otherIsExchange ? 'exchange' : 'queue']}
                  onOptionSelect={(_, d) => {
                    setOtherIsExchange(d.optionValue === 'exchange');
                    setOther('');
                  }}
                >
                  <Option value="queue">Queue</Option>
                  <Option value="exchange">Exchange</Option>
                </Combobox>
              </Field>
            )}
            <Field label={fromExchange ? (otherIsExchange ? 'Exchange' : 'Queue') : 'Exchange'} required>
              <Combobox
                freeform
                value={other}
                selectedOptions={other ? [other] : []}
                onOptionSelect={(_, d) => setOther(d.optionValue ?? '')}
                onChange={(e) => setOther(e.target.value)}
                placeholder="Pick or type a name"
              >
                {options.map((name) => (
                  <Option key={name} value={name}>
                    {name}
                  </Option>
                ))}
              </Combobox>
            </Field>
            {headers ? (
              <>
                <Field label="A message matches when">
                  <RadioGroup layout="horizontal" value={xMatch} onChange={(_, d) => setXMatch(d.value as 'all' | 'any')}>
                    <Radio value="all" label="All these headers match" />
                    <Radio value="any" label="Any of them matches" />
                  </RadioGroup>
                </Field>
                <Field label="Headers" hint="Values are compared as text. Keys starting with x- are left out.">
                  <div className={styles.form} style={{ gap: 6 }}>
                    {headerRows.map((r, i) => (
                      <div key={i} className={styles.headerRow}>
                        <Input
                          placeholder="Name"
                          aria-label={`Header ${i + 1} name`}
                          value={r.key}
                          onChange={(_, d) => setHeaderRows((rows) => rows.map((x, j) => (j === i ? { ...x, key: d.value } : x)))}
                        />
                        <Input
                          placeholder="Value"
                          aria-label={`Header ${i + 1} value`}
                          value={r.value}
                          onChange={(_, d) => setHeaderRows((rows) => rows.map((x, j) => (j === i ? { ...x, value: d.value } : x)))}
                        />
                        <Button
                          appearance="subtle"
                          icon={<Dismiss16Regular />}
                          aria-label={`Remove header ${i + 1}`}
                          disabled={headerRows.length === 1}
                          onClick={() => setHeaderRows((rows) => rows.filter((_, j) => j !== i))}
                        />
                      </div>
                    ))}
                    <div>
                      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setHeaderRows((rows) => [...rows, { key: '', value: '' }])}>
                        Add a header
                      </Button>
                    </div>
                  </div>
                </Field>
              </>
            ) : (
              <Field
                label="Routing key"
                hint={
                  sourceType === 'topic'
                    ? 'Words separated by dots: * stands for exactly one word, # for any number of words.'
                    : sourceType === 'fanout'
                      ? 'A fanout exchange ignores it: everything bound gets every message.'
                      : 'Direct exchanges match it exactly; topic exchanges accept * (one word) and # (any words). Fanout exchanges ignore it.'
                }
              >
                <Input value={routingKey} onChange={(_, d) => setRoutingKey(d.value)} />
              </Field>
            )}
            {error && <span className={styles.error}>{error}</span>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={saving} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              disabled={saving || !other.trim()}
              icon={saving ? <Spinner size="tiny" /> : <Add16Regular />}
              onClick={() => void save()}
            >
              Bind
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
