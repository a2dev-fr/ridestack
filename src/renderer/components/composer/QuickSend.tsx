import { useRef, useState } from 'react';
import { Button, Input, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowMaximize16Regular, CheckmarkCircle16Regular, ErrorCircle16Regular, Send16Regular } from '@fluentui/react-icons';
import type { EntityRef, SendMessageRequest } from '../../../shared/types';
import type { TelemetryProps } from '../../../shared/telemetry';
import { checkJsonText } from '../../../shared/jsonText';
import { fillVariables, maskVariables, variablesIn } from '../../../shared/messageVariables';
import { useBrokerInfo, useBrokerUi, useCapabilities } from '../../hooks/useBrokerInfo';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { ShortcutKey } from '../ShortcutKey';

const useStyles = makeStyles({
  dock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    flexShrink: 0,
    margin: '0 12px 12px',
    padding: '8px 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
    ':focus-within': { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), boxShadow: `0 0 0 1px ${tokens.colorCompoundBrandStroke}, ${tokens.shadow4}` },
  },
  input: {
    width: '100%',
    minHeight: '38px',
    maxHeight: '120px',
    padding: 0,
    border: 0,
    outline: 'none',
    resize: 'none',
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '19px',
    '::placeholder': { color: tokens.colorNeutralForeground4 },
  },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' },
  subject: { width: '200px' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, display: 'inline-flex', alignItems: 'center', gap: '4px' },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  bad: { color: tokens.colorPaletteRedForeground1 },
  spacer: { flex: 1 },
  link: { minWidth: 0, height: 'auto', padding: 0, fontSize: tokens.fontSizeBase200 },
  kbd: { marginLeft: '4px', fontSize: tokens.fontSizeBase100, opacity: 0.8, fontWeight: tokens.fontWeightRegular },
  note: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, margin: '0 12px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

const utcTime = (at: Date): string => `${at.toISOString().slice(11, 19)} UTC`;

/**
 * The quick send bar under an entity's message list: a body, its label, Ctrl
 * Enter. For the quick test; the Composer (⤢) takes the message for the rest
 * (properties, headers, several, schedule). Not where the environment asks to
 * type the destination's name: New message does that.
 */
export function QuickSend({
  entity,
  send,
  onShow,
  onOpenComposer,
}: {
  entity: EntityRef;
  send: (req: SendMessageRequest, stats?: TelemetryProps) => Promise<void>;
  /** Searches the list for the message just sent. */
  onShow: (messageId: string) => void;
  /** Opens New message with this body and label, to this entity. */
  onOpenComposer: (text: string, subject: string) => void;
}) {
  const styles = useStyles();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const { rules } = useTabEnvironment();
  const brokerKind = useBrokerInfo()?.broker;
  const [text, setText] = useState('');
  const [subject, setSubject] = useState('');
  const [sending, setSending] = useState(false);
  const [last, setLast] = useState<{ messageId?: string; at: Date; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What is typed and what the last send did belong to their entity: another
  // one starts empty, so Ctrl Enter never sends a body to where it wasn't written.
  // Each entity keeps its draft for when it is opened again.
  const [drafts] = useState(() => new Map<string, { text: string; subject: string }>());
  const [shownFor, setShownFor] = useState(entity.id);
  if (shownFor !== entity.id) {
    if (text !== '' || subject !== '') drafts.set(shownFor, { text, subject });
    else drafts.delete(shownFor);
    const draft = drafts.get(entity.id);
    setShownFor(entity.id);
    setText(draft?.text ?? '');
    setSubject(draft?.subject ?? '');
    setError(null);
    setLast(null);
  }
  const sends = useRef(0);
  const has = (field: 'subject' | 'messageId' | 'contentType'): boolean => caps.sendFields.includes(field);
  // RabbitMQ reaches a queue by its name: no routing key there.
  const showSubject = has('subject') && !(brokerKind === 'rabbitmq' && entity.kind === 'queue');

  if (rules.confirm) {
    return (
      <div className={styles.note}>
        <span>This connection asks to type the destination’s name before sending: write the message in New message.</span>
        <Button size="small" icon={<ArrowMaximize16Regular />} onClick={() => onOpenComposer('', '')}>
          New message
        </Button>
      </div>
    );
  }

  const trimmed = text.trim();
  const json = trimmed !== '' && 'node' in checkJsonText(maskVariables(text));
  const variables = variablesIn(text);

  const go = async (): Promise<void> => {
    if (sending || trimmed === '') return;
    setSending(true);
    setError(null);
    const n = sends.current + 1;
    const messageId = has('messageId') ? crypto.randomUUID() : undefined;
    const body =
      variables.length > 0
        ? fillVariables(text, { n, now: new Date(), uuid: () => crypto.randomUUID(), randomInt: () => Math.floor(Math.random() * 1001) })
        : text;
    try {
      await send(
        {
          destination: entity.id,
          body,
          messageId,
          subject: (has('subject') && subject.trim()) || undefined,
          contentType: has('contentType') ? (json ? 'application/json' : 'text/plain') : undefined,
        },
        { via: 'quick', kind: entity.kind, variables: variables.length > 0 ? 1 : 0 },
      );
      sends.current = n;
      setLast((prev) => ({ messageId, at: new Date(), count: (prev?.count ?? 0) + 1 }));
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={styles.dock}
      role="group"
      aria-label={`Quick send to ${entity.name}`}
      onKeyDown={(e) => {
        // Ctrl Enter sends from the body or the label.
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void go();
        }
      }}
    >
      <textarea
        aria-label="Message body"
        className={styles.input}
        rows={2}
        spellCheck={false}
        placeholder={`Type or paste a body. Ctrl Enter sends it to ${entity.name}.`}
        value={text}
        disabled={sending}
        onChange={(e) => setText(e.target.value)}
      />
      <div className={styles.row}>
        {showSubject ? (
          <Input
            size="small"
            className={styles.subject}
            input={{ className: styles.mono }}
            value={subject}
            placeholder={brokerUi.subjectColumn}
            aria-label={brokerUi.subjectLabel}
            onChange={(_, d) => setSubject(d.value)}
            spellCheck={false}
          />
        ) : null}
        {trimmed !== '' && (
          <span className={mergeClasses(styles.small, json && styles.ok)}>
            {json ? 'JSON' : 'Sent as text'}
            {variables.length > 0 ? ` · ${variables.map((v) => `$${v}`).join(' ')} filled in` : ''}
          </span>
        )}
        <span className={styles.spacer} />
        {error ? (
          <span className={mergeClasses(styles.small, styles.bad)} title={error}>
            <ErrorCircle16Regular />
            Not sent: {error.length > 80 ? `${error.slice(0, 79)}…` : error}
          </span>
        ) : (
          last && (
            <span className={styles.small} role="status">
              <CheckmarkCircle16Regular className={styles.ok} />
              {last.count === 1 ? 'Sent' : `Sent ${last.count}`} · {utcTime(last.at)}
              {last.messageId && (
                <Button appearance="transparent" size="small" className={styles.link} onClick={() => last.messageId && onShow(last.messageId)}>
                  Show it
                </Button>
              )}
            </span>
          )
        )}
        <Tooltip content="Open in New message: properties, headers, several, schedule" relationship="description">
          <Button size="small" appearance="subtle" icon={<ArrowMaximize16Regular />} onClick={() => onOpenComposer(text, subject)}>
            New message
          </Button>
        </Tooltip>
        <Button size="small" appearance="primary" icon={<Send16Regular />} disabled={sending || trimmed === ''} onClick={() => void go()}>
          {sending ? 'Sending…' : 'Send'}
          <ShortcutKey keys="Ctrl ↵" className={styles.kbd} bare />
        </Button>
      </div>
    </div>
  );
}
