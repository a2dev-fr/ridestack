import { useEffect, useMemo, useState } from 'react';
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
  Link,
  MessageBar,
  MessageBarBody,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { CheckmarkCircle16Filled, Copy16Regular, FolderOpen16Regular } from '@fluentui/react-icons';
import {
  LOCAL_COPY_MESSAGES,
  PROD_ENVIRONMENT_ID,
  type LocalBrokerOnQuit,
  type NamespaceExport,
  type SavedConnection,
} from '../../../shared/types';
import { BROKER_NAMES } from '../../../shared/connections';
import { isLocalPort, localConnectionString } from '../../../shared/local';
import { namespaceExportProblem } from '../../../shared/namespaceExport';
import type { SavedConnectionsState } from '../../hooks/useSavedConnections';
import { useLocalBrokers } from '../../hooks/useLocalBrokers';
import { track } from '../../telemetry';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { EnvironmentBar } from '../NameConfirmation';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  surface: { width: 'min(680px, calc(100vw - 32px))', maxWidth: '680px' },
  content: { display: 'flex', flexDirection: 'column', gap: '16px' },
  lead: { margin: 0, color: tokens.colorNeutralForeground2 },
  subhead: { margin: '0 0 8px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px' },
  tile: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '6px',
    padding: '12px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground3,
    font: 'inherit',
    textAlign: 'left',
  },
  tileOn: {
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorNeutralForeground1,
  },
  tileHead: { display: 'flex', alignItems: 'center', gap: '8px', width: '100%' },
  tileGrow: { flexGrow: 1 },
  tileName: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: tokens.fontWeightSemibold },
  tileDesc: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200 },
  check: { color: tokens.colorCompoundBrandForeground1 },
  optionLabel: { display: 'flex', flexDirection: 'column' },
  optionDesc: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px 16px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  envBar: { marginBottom: 0 },
  small: { margin: 0, fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  row2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' },
  fileRow: { display: 'flex', gap: '8px', alignItems: 'center' },
  grow: { flexGrow: 1, minWidth: 0 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  code: {
    flexGrow: 1,
    minWidth: 0,
    margin: 0,
    padding: '8px 10px',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    overflowWrap: 'anywhere',
  },
  codeRow: { display: 'flex', alignItems: 'flex-start', gap: '8px' },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

type Source = 'empty' | 'copy' | 'file';

/** "Acme — Rec" → "Acme — Local"; another name gets " — Local". */
function localName(label: string): string {
  const parts = label.split(' — ');
  return parts.length > 1 ? [...parts.slice(0, -1), 'Local'].join(' — ') : `${label} — Local`;
}

function counts(data: NamespaceExport): string {
  const subs = data.topics.reduce((n, t) => n + (t.subscriptions?.length ?? 0), 0);
  const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  return [
    plural(data.queues.length, 'queue', 'queues'),
    plural(data.topics.length, 'topic', 'topics'),
    plural(subs, 'subscription', 'subscriptions'),
  ].join(' · ');
}

interface Props {
  open: boolean;
  saved: SavedConnectionsState;
  onClose: () => void;
  /** The broker is saved: start it, fill it and connect a tab. */
  onCreated: (created: SavedConnection) => void;
}

/** New local broker: Service Bus only (the Ridestack emulator). */
export function NewLocalBrokerDialog({ open, saved, onClose, onCreated }: Props) {
  const styles = useStyles();
  const local = useLocalBrokers();
  const copyable = useMemo(
    // Remote namespaces first, then the other local brokers.
    () =>
      saved.connections
        .filter((c) => c.broker === 'servicebus' && !c.unreadable)
        .sort((a, b) => Number(!!a.local) - Number(!!b.local)),
    [saved.connections],
  );
  const [label, setLabel] = useState('');
  const [labelEdited, setLabelEdited] = useState(false);
  const [source, setSource] = useState<Source>('empty');
  const [copyFrom, setCopyFrom] = useState<string | undefined>(undefined);
  const [copyMessages, setCopyMessages] = useState(false);
  const [autoCreate, setAutoCreate] = useState(true);
  const [file, setFile] = useState<{ name: string; data: NamespaceExport } | null>(null);
  const [port, setPort] = useState('');
  const [onQuit, setOnQuit] = useState<LocalBrokerOnQuit>('stop');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each opening starts afresh, with a free port.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const first = copyable[0];
      setSource(first ? 'copy' : 'empty');
      setCopyFrom(first?.id);
      setLabel(first ? localName(first.label) : 'Local');
      setLabelEdited(false);
      setCopyMessages(false);
      setAutoCreate(!first);
      setFile(null);
      setPort('');
      setOnQuit('stop');
      setError(null);
    }
  }
  useEffect(() => {
    if (!open) return;
    electronAPI.suggestLocalPort().then(
      (p) => setPort((current) => current || String(p)),
      () => setPort((current) => current || '5680'),
    );
  }, [open]);

  const from = copyable.find((c) => c.id === copyFrom);
  const fromProd = from?.environment === PROD_ENVIRONMENT_ID;
  const prodEnvironment = saved.environments.find((e) => e.id === PROD_ENVIRONMENT_ID);
  const portNumber = Number(port);
  const portOk = isLocalPort(portNumber);
  // A port another program or local broker holds is said before Create, with the next
  // free one (the first free port from it: itself when it is free).
  const [portCheck, setPortCheck] = useState<{ port: number; free: number } | null>(null);
  useEffect(() => {
    if (!open || !portOk) return;
    let live = true;
    const timer = setTimeout(() => {
      electronAPI.suggestLocalPort(portNumber - 1).then(
        (free) => live && setPortCheck({ port: portNumber, free }),
        () => undefined,
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, portOk, portNumber]);
  const portTaken = portOk && portCheck?.port === portNumber && portCheck.free !== portNumber ? portCheck : null;
  const labelTaken = saved.connections.some((c) => c.label.trim().toLowerCase() === label.trim().toLowerCase());
  const ready =
    !busy &&
    label.trim() !== '' &&
    portOk &&
    local.emulator?.available !== false &&
    (source !== 'copy' || !!from) &&
    (source !== 'file' || !!file);

  const pickSource = (next: Source): void => {
    setSource(next);
    setAutoCreate(next === 'empty');
    if (!labelEdited) setLabel(next === 'copy' && from ? localName(from.label) : 'Local');
  };

  const pickFrom = (id: string): void => {
    setCopyFrom(id);
    const c = copyable.find((x) => x.id === id);
    if (c?.environment === PROD_ENVIRONMENT_ID) setCopyMessages(false);
    if (!labelEdited && c) setLabel(localName(c.label));
  };

  const browse = async (): Promise<void> => {
    setError(null);
    try {
      const result = await electronAPI.showOpenDialog();
      if (result.canceled || !result.content) return;
      const data: unknown = JSON.parse(result.content);
      const problem = namespaceExportProblem(data);
      if (problem) throw new Error(problem);
      const name = result.filePath?.split(/[\\/]/).pop() ?? 'definition.json';
      setFile({ name, data: data as NamespaceExport });
      // The label is the file's name without .json, or .ridestack.json (.busrider.json before the rename).
      if (!labelEdited) setLabel(`${name.replace(/(\.(?:ridestack|busrider))?\.json$/i, '')} — Local`);
    } catch (e) {
      setError(`This file can’t be used: ${(e as Error)?.message ?? String(e)}`);
    }
  };

  const create = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const created = await electronAPI.createLocalBroker({
        label: label.trim(),
        source,
        copyFrom: source === 'copy' ? copyFrom : undefined,
        copyMessages: source === 'copy' && copyMessages && !fromProd,
        definition: source === 'file' ? file?.data : undefined,
        fileName: source === 'file' ? file?.name : undefined,
        port: portNumber,
        onQuit,
        autoCreate: source === 'empty' ? autoCreate : false,
      });
      track('local_broker_created', { source, messages: source === 'copy' && copyMessages ? 1 : 0 });
      await saved.refresh();
      onCreated(created);
      onClose();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const sourceOption = (value: Source, title: string, desc: string, disabled = false) => (
    <Radio
      value={value}
      disabled={disabled}
      label={
        <span className={styles.optionLabel}>
          <strong>{title}</strong>
          <span className={styles.optionDesc}>{desc}</span>
        </span>
      }
    />
  );

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>New local broker</DialogTitle>
          <DialogContent className={styles.content}>
            <p className={styles.lead}>
              Ridestack runs it on this computer. Your apps connect to it the way they connect to the real broker.
            </p>
            {local.emulator && !local.emulator.available && (
              <MessageBar intent="warning" layout="multiline">
                <MessageBarBody>
                  This build of Ridestack has no emulator for this system: local brokers can’t run here.
                </MessageBarBody>
              </MessageBar>
            )}

            <div>
              <p className={styles.subhead}>Broker</p>
              <div className={styles.tiles} role="group" aria-label="Broker">
                <div className={mergeClasses(styles.tile, styles.tileOn)} aria-current="true">
                  <span className={styles.tileHead}>
                    <BrokerLogo broker="servicebus" size={24} />
                    <span className={styles.tileGrow} />
                    <CheckmarkCircle16Filled className={styles.check} aria-label="Chosen" />
                  </span>
                  <span className={styles.tileName}>{BROKER_NAMES.servicebus}</span>
                  <span className={styles.tileDesc}>The Ridestack emulator: queues, topics, subscriptions, rules, sessions.</span>
                </div>
              </div>
            </div>

            <Field
              label="Name"
              hint={labelTaken ? 'Another connection already has this name.' : 'Names the tab. Tagged DEV for you.'}
              validationState={labelTaken ? 'warning' : 'none'}
            >
              <Input
                value={label}
                onChange={(_, d) => {
                  setLabel(d.value);
                  setLabelEdited(true);
                }}
              />
            </Field>

            <div>
              <p className={styles.subhead}>Start from</p>
              <RadioGroup value={source} onChange={(_, d) => pickSource(d.value as Source)} aria-label="Start from">
                {sourceOption('empty', 'Empty', 'No queue or topic yet: create them here, or let your app create them.')}
                {sourceOption(
                  'copy',
                  'Copy a saved connection',
                  copyable.length > 0
                    ? 'Same queues, topics, subscriptions and rules as a Service Bus namespace. Its configuration is only read.'
                    : 'No saved Service Bus connection to copy yet.',
                  copyable.length === 0,
                )}
                {sourceOption('file', 'Definition file', 'A file saved with Namespace › Export configuration, or shared by your team.')}
              </RadioGroup>
            </div>

            {source === 'copy' && (
              <div className={styles.panel}>
                <Field label="Copy from" hint="Service Bus connections only: the emulator speaks Service Bus.">
                  <Dropdown
                    value={from ? `${from.label} · ${from.endpoint ?? ''}` : ''}
                    selectedOptions={copyFrom ? [copyFrom] : []}
                    onOptionSelect={(_, d) => d.optionValue && pickFrom(d.optionValue)}
                  >
                    {copyable.map((c) => (
                      <Option key={c.id} value={c.id} text={`${c.label} · ${c.endpoint ?? ''}`}>
                        {c.label} · {c.endpoint}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                {fromProd && prodEnvironment ? (
                  <EnvironmentBar
                    className={styles.envBar}
                    environment={prodEnvironment}
                    title="Production: only the configuration is read"
                    connectionLabel={`Queues, topics, subscriptions and rules. Nothing is changed on ${from?.label ?? 'it'}.`}
                  />
                ) : (
                  <p className={styles.small}>
                    Queues, topics, subscriptions and rules, with their settings. {from?.label ?? 'It'} is only read.
                  </p>
                )}
                <Checkbox
                  checked={copyMessages && !fromProd}
                  disabled={fromProd}
                  onChange={(_, d) => setCopyMessages(!!d.checked)}
                  label={
                    <span className={styles.optionLabel}>
                      <span>Also copy queue messages</span>
                      <span className={styles.optionDesc}>
                        {fromProd
                          ? 'Not offered for production connections.'
                          : `Up to ${LOCAL_COPY_MESSAGES} per queue, peeked: they stay in ${from?.label ?? 'the namespace'}. Subscriptions start empty.`}
                      </span>
                    </span>
                  }
                />
                {copyMessages && !fromProd && (
                  <MessageBar intent="warning" layout="multiline">
                    <MessageBarBody>
                      Messages may hold personal data. They are saved on this computer, in the broker’s data folder.
                    </MessageBarBody>
                  </MessageBar>
                )}
              </div>
            )}

            {source === 'empty' && (
              <div className={styles.panel}>
                <Checkbox
                  checked={autoCreate}
                  onChange={(_, d) => setAutoCreate(!!d.checked)}
                  label={
                    <span className={styles.optionLabel}>
                      <span>Create a queue when an app uses an unknown name</span>
                      <span className={styles.optionDesc}>Handy to get started; Azure would refuse it. You can turn it off later.</span>
                    </span>
                  }
                />
              </div>
            )}

            {source === 'file' && (
              <div className={styles.panel}>
                <div className={styles.fileRow}>
                  <Input className={mergeClasses(styles.grow, styles.mono)} readOnly value={file?.name ?? ''} placeholder="No file chosen" aria-label="Definition file" />
                  <Button icon={<FolderOpen16Regular />} onClick={() => void browse()}>
                    Browse…
                  </Button>
                </div>
                <p className={styles.small}>
                  {file
                    ? `${counts(file.data)}. The file Namespace › Export configuration saves: keep it next to your code.`
                    : 'The file Namespace › Export configuration saves: keep it next to your code.'}
                </p>
              </div>
            )}

            <div className={styles.row2}>
              <Field
                label="Port"
                validationState={port && !portOk ? 'error' : portTaken ? 'warning' : 'none'}
                validationMessage={
                  port && !portOk ? (
                    'Between 1024 and 55535.'
                  ) : portTaken ? (
                    <>
                      Used by another program or local broker.{' '}
                      <Link as="button" onClick={() => setPort(String(portTaken.free))}>
                        Use {portTaken.free}
                      </Link>
                    </>
                  ) : undefined
                }
                hint="First free port from 5680. 5672 is left to RabbitMQ and Microsoft’s emulator."
              >
                <Input className={styles.mono} value={port} onChange={(_, d) => setPort(d.value.replace(/\D/g, '').slice(0, 5))} />
              </Field>
              <Field label="When Ridestack closes" hint="Messages are kept either way.">
                <Dropdown
                  value={onQuit === 'stop' ? 'Stop the emulator' : 'Keep it running'}
                  selectedOptions={[onQuit]}
                  onOptionSelect={(_, d) => setOnQuit(d.optionValue === 'keep' ? 'keep' : 'stop')}
                >
                  <Option value="stop">Stop the emulator</Option>
                  <Option value="keep">Keep it running</Option>
                </Dropdown>
              </Field>
            </div>

            {portOk && (
              <div>
                <p className={styles.subhead}>Your apps will connect with</p>
                <div className={styles.codeRow}>
                  <code className={styles.code}>{localConnectionString(portNumber)}</code>
                  <Tooltip content="Copy" relationship="label">
                    <Button
                      appearance="subtle"
                      icon={<Copy16Regular />}
                      onClick={() => void navigator.clipboard.writeText(localConnectionString(portNumber))}
                    />
                  </Tooltip>
                </div>
                <p className={styles.optionDesc}>
                  The development key is public and only works on this computer. Send-only and listen-only keys can be added in the broker’s settings.
                </p>
              </div>
            )}

            {error && <div className={styles.error}>{error}</div>}
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!ready} icon={busy ? <Spinner size="tiny" /> : undefined} onClick={() => void create()}>
              {source === 'copy' ? 'Copy and connect' : 'Create and connect'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
