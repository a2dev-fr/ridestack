import { useRef, useState } from 'react';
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
  Input,
  Option,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type {
  BrokerKind,
  ConnectionDetails,
  ConnectionEnvironment,
  ConnectionEnvironmentInput,
  ConnectionSecret,
  SavedConnection,
  SavedConnectionInput,
} from '../../shared/types';
import { BROKER_KINDS, BROKER_NAMES, brokerAvailable } from '../../shared/connections';
import { connectionForms, type FieldPatch } from '../brokers/forms';
import { EnvironmentPicker } from './EnvironmentPicker';
import { ConnectionChecks } from './ConnectionChecks';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { isSqlEngine } from '../../shared/types';
import type { SqlDetection } from '../../shared/sqlConnection';
import { SqlConnectDialog } from './sql/SqlConnectDialog';
import { GraphqlConnectDialog } from './graphql/GraphqlConnectDialog';

const useStyles = makeStyles({
  title: { display: 'flex', alignItems: 'center', gap: '10px' },
  option: { display: 'inline-flex', alignItems: 'center', gap: '8px' },
  surface: { maxWidth: '980px', width: 'calc(100vw - 48px)' },
  columns: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.25fr) minmax(260px, 1fr)',
    gap: '20px',
    alignItems: 'start',
    '@media (max-width: 760px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  form: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
  saveHint: { marginRight: 'auto', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  error: { color: tokens.colorPaletteRedForeground1 },
});

interface Props {
  open: boolean;
  /** The connection to edit; null adds a new one. */
  editing: SavedConnection | null;
  /** Broker of a new connection (the picker starts on it). */
  initialBroker?: BrokerKind;
  /** A new connection's fields, prefilled (what the start page recognized in a pasted address). */
  initialDetails?: ConnectionDetails;
  /** A SQL connection string, URI or portal page the start page recognized (feature sql). */
  initialSql?: SqlDetection;
  /** An address or a request the start page recognized as a GraphQL API's (feature graphql). */
  initialGraphql?: string;
  /** Opens a connection just saved (a GraphQL API's Save and open). */
  onOpenSaved?: (saved: SavedConnection) => void;
  /** Opens a GraphQL API's draft once, without saving it. */
  onOpenDraft?: (draftId: string, name: string) => void;
  /** What can be shown of the edited connection's secret (URLs, user name). */
  loadDetails: (id: string) => Promise<ConnectionDetails>;
  /** The saved connections, so two don't get the same label (their tabs would look the same). */
  connections?: SavedConnection[];
  environments: ConnectionEnvironment[];
  onCreateEnvironment: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onClose: () => void;
  /** Rejecting keeps the dialog open and shows the error. */
  onSave: (input: SavedConnectionInput) => Promise<SavedConnection | void>;
}

/** Add or edit a saved connection: its broker's details, label, environment tag. */
export function ConnectionDialog({
  open,
  editing,
  initialBroker,
  initialDetails,
  initialSql,
  initialGraphql,
  onOpenSaved,
  onOpenDraft,
  loadDetails,
  connections = [],
  environments,
  onCreateEnvironment,
  onClose,
  onSave,
}: Props) {
  const styles = useStyles();
  const [label, setLabel] = useState('');
  const [labelTouched, setLabelTouched] = useState(false);
  const [broker, setBroker] = useState<BrokerKind>(BROKER_KINDS[0]);
  /** What the broker's fields make up; null: incomplete, or kept as saved. */
  const [secret, setSecret] = useState<ConnectionSecret | null>(null);
  // Remounts the broker's fields, so typed secrets don't outlive an opening.
  const [fieldsKey, setFieldsKey] = useState(0);
  // The edited connection's shown details; undefined while loading.
  const [details, setDetails] = useState<ConnectionDetails | undefined>(undefined);
  /** Environment id, or "none". */
  const [environment, setEnvironment] = useState('none');
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A fix from the checks, for the fields; and how many checks failed (null: not all answered).
  const [patch, setPatch] = useState<FieldPatch | undefined>(undefined);
  const [failed, setFailed] = useState<number | null>(null);

  // Each opening starts from the connection being edited (or from scratch),
  // and a typed key doesn't stay in memory once the dialog is gone.
  const openedFor = open ? (editing?.id ?? '') : null;
  const openedForRef = useRef(openedFor);
  openedForRef.current = openedFor;
  const [lastOpenedFor, setLastOpenedFor] = useState<string | null>(openedFor);
  if (openedFor !== lastOpenedFor) {
    setLastOpenedFor(openedFor);
    setSecret(null);
    setFieldsKey((k) => k + 1);
    setSaveError(null);
    setPatch(undefined);
    setFailed(null);
    if (open) {
      setLabel(editing?.label ?? '');
      setLabelTouched(editing !== null);
      setEnvironment(editing?.environment ?? 'none');
      setBroker(editing?.broker ?? initialSql?.engine ?? (initialGraphql !== undefined ? 'graphql' : undefined) ?? initialBroker ?? BROKER_KINDS[0]);
      setDetails(editing ? undefined : (initialDetails ?? null));
      if (editing) {
        const id = editing.id;
        loadDetails(id).then(
          (d) => {
            // Still the same opening (not closed, or reopened for another connection).
            if (openedForRef.current === id) setDetails(d);
          },
          () => {
            if (openedForRef.current === id) setDetails(null);
          },
        );
      }
    }
  }

  const forms = connectionForms(broker);
  const onFieldsChange = (next: ConnectionSecret | null, suggestedLabel: string | null): void => {
    setSecret(next);
    if (!labelTouched) setLabel(suggestedLabel ?? '');
  };

  const canSave = !!label.trim() && (editing !== null || secret !== null);
  // Each connection gets its own label: it is what its tab says.
  const sameLabel = label.trim()
    ? connections.find((c) => c.id !== editing?.id && c.label.trim().toLowerCase() === label.trim().toLowerCase())
    : undefined;

  const save = async (): Promise<void> => {
    if (!canSave) return;
    setSubmitting(true);
    setSaveError(null);
    try {
      await onSave({
        id: editing?.id,
        label: label.trim(),
        secret: secret ?? undefined,
        environment: environment === 'none' ? null : environment,
      });
      onClose();
    } catch (e) {
      setSaveError((e as Error)?.message ?? String(e));
    } finally {
      setSubmitting(false);
    }
  };

  // A GraphQL API connects through its gate (the module's decisions 5A, 6A).
  if (broker === 'graphql') {
    return (
      <GraphqlConnectDialog
        open={open}
        editing={editing}
        pasted={editing ? undefined : initialGraphql}
        connections={connections}
        environments={environments}
        onCreateEnvironment={onCreateEnvironment}
        onClose={onClose}
        onSave={onSave}
        onOpenSaved={onOpenSaved}
        onOpenDraft={onOpenDraft}
      />
    );
  }

  // SQL Server and PostgreSQL connect in their own four steps (decision 14A).
  if (isSqlEngine(broker)) {
    return (
      <SqlConnectDialog
        open={open && (editing === null || details !== undefined)}
        editing={editing}
        engine={broker}
        details={(details ?? null) as Record<string, unknown> | null}
        pasted={editing ? undefined : initialSql}
        connections={connections}
        environments={environments}
        onCreateEnvironment={onCreateEnvironment}
        onEngineChange={(e) => setBroker(e)}
        onClose={onClose}
        onSave={async (input) => {
          await onSave(input);
        }}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(_, d) => {
        if (!d.open) onClose();
      }}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>
            <span className={styles.title}>
              <BrokerLogo broker={broker} size={24} />
              {editing
                ? `Edit the ${BROKER_NAMES[broker]} connection`
                : `Add ${/^[aeiou]/i.test(BROKER_NAMES[broker]) ? 'an' : 'a'} ${BROKER_NAMES[broker]} connection`}
              <BetaBadge broker={broker} />
            </span>
          </DialogTitle>
          <DialogContent className={styles.columns}>
            <div className={styles.form}>
            {!editing && BROKER_KINDS.filter(brokerAvailable).length > 1 && (
              <Field label="Broker">
                <Dropdown
                  value={BROKER_NAMES[broker]}
                  selectedOptions={[broker]}
                  onOptionSelect={(_, d) => {
                    setBroker(d.optionValue as BrokerKind);
                    setSecret(null);
                    setFieldsKey((k) => k + 1);
                  }}
                >
                  {BROKER_KINDS.filter(brokerAvailable).map((k) => (
                    <Option key={k} value={k} text={BROKER_NAMES[k]}>
                      <span className={styles.option}>
                        <BrokerLogo broker={k} />
                        {BROKER_NAMES[k]}
                        <BetaBadge broker={k} size="small" tooltip={false} />
                      </span>
                    </Option>
                  ))}
                </Dropdown>
              </Field>
            )}
            {details !== undefined && (
              <forms.Fields
                key={`${broker}-${fieldsKey}`}
                editing={editing !== null}
                initial={details}
                patch={patch}
                onChange={onFieldsChange}
              />
            )}
            <Field
              label="Label"
              required
              validationState={sameLabel ? 'warning' : 'none'}
              validationMessage={
                sameLabel
                  ? `Another connection is already called “${sameLabel.label}”: their tabs would look the same.`
                  : undefined
              }
              hint={sameLabel ? undefined : 'Names the tab and the start page tile, e.g. Orders PROD, Rabbit local.'}
            >
              <Input
                placeholder="e.g. Orders PROD, Rabbit local"
                value={label}
                onChange={(_, d) => {
                  setLabel(d.value);
                  setLabelTouched(true);
                }}
              />
            </Field>
            <EnvironmentPicker
              environments={environments}
              value={environment}
              onChange={setEnvironment}
              onCreate={onCreateEnvironment}
              hint="Its colour marks the connection on the start page and the top bar once connected."
            />
            {saveError && <Text className={styles.error}>{saveError}</Text>}
            </div>
            <ConnectionChecks
              key={`${broker}-${fieldsKey}`}
              broker={broker}
              secret={secret}
              savedId={editing?.id}
              onFix={(field, value) => setPatch((p) => ({ field, value, seq: (p?.seq ?? 0) + 1 }))}
              onResult={setFailed}
            />
          </DialogContent>
          <DialogActions>
            {failed !== null && failed > 0 && (
              <span className={styles.saveHint}>
                {failed === 1 ? 'A check failed: ' : `${failed} checks failed: `}it can be saved anyway and fixed later.
              </span>
            )}
            <Button appearance="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={submitting || !canSave} onClick={() => void save()}>
              {failed ? (editing ? 'Update anyway' : 'Save anyway') : editing ? 'Update' : 'Save'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
