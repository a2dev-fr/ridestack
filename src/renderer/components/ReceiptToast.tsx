// The receipt of an action whose dialog closed before it ended (a purge, a bulk
// action on messages, Resend…, the message editor): what was done, where, and its
// witness, the count read again from the broker, before → after, on a small departures
// board that rolls down and settles. Done or stopped, it goes after 6 s, paused while the
// pointer or the focus is on it; partial or failed, it stays until closed. Shown in the
// app's toaster (useNotify().receipt).
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { Button, Link, Spinner, Toast, ToastBody, ToastFooter, ToastTitle, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowRight12Regular, Checkmark12Regular, Dismiss16Regular, RecordStop20Regular } from '@fluentui/react-icons';
import type { ConnectionEnvironment } from '../../shared/types';
import type { AppError } from '../../shared/errors';
import { causeLine } from '../errorText';
import { EnvironmentBadge } from './EnvironmentBadge';
import { FlapCount } from './FlapCount';
import { useOpenActivityLog } from '../hooks/useActivityLog';
import { useErrorDetails } from '../hooks/useErrorDetails';

/** How long a receipt stays once its counts are read (paused while pointed at or focused). */
export const RECEIPT_LIFE_MS = 6000;
/** Counts slow to come back: the receipt starts going anyway after this. */
const WAIT_MS = 4000;

/** Done (green), stopped with Cancel (neutral): they go by themselves. Partial, failed: they stay. */
export type ReceiptTone = 'done' | 'stopped' | 'partial' | 'error';

/** A receipt that stays until closed: it says something went wrong. */
export function receiptStays(tone: ReceiptTone): boolean {
  return tone === 'partial' || tone === 'error';
}

/** One count the action changed, as the broker gave it before and after. */
export interface ReceiptCount {
  /** "Active messages", "Dead-letter", "payments · Active". */
  label: string;
  before: number;
  /** Read again from the broker: undefined while it is read, null if it couldn't be. */
  after?: number | null;
  /** What it reads if nothing else changed meanwhile: only that settles in green. */
  expected: number;
  /** Where the board starts rolling (a receipt merged with an earlier one: that one's after). */
  from?: number;
}

export interface ReceiptAction {
  label: string;
  onClick: () => void;
}

export interface ReceiptToastProps {
  tone: ReceiptTone;
  /** What was done: "Purged 1,243 messages", "Purge stopped". */
  title: string;
  /** The same action on the same entity again while it was shown: ×2, ×3. */
  times: number;
  /** The tab's environment, always said. */
  environment?: Pick<ConnectionEnvironment, 'id' | 'name' | 'color'>;
  /** The tab's name, only when it isn't the tab shown. */
  connection?: string;
  /** "orders · Active", "orders · Active → payments". */
  where: string;
  /** Null: the broker gives no counts; the receipt says what was done, nothing more. */
  counts: ReceiptCount[] | null;
  /** The broker's name: "Read again from Service Bus at 14:32:07". */
  broker: string;
  /** When the counts were read again. */
  readAt?: number;
  note?: string;
  /** A failed action: its cause under the title, and Details. */
  error?: AppError;
  /** The messages acted on, for one to three of them. */
  ids?: string[];
  actions: ReceiptAction[];
  onClose: () => void;
}

const useStyles = makeStyles({
  root: { position: 'relative', overflow: 'hidden' },
  // The mark: a green disc whose tick draws itself, or the stop sign of a stopped action.
  mark: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '18px',
    height: '18px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorPaletteGreenBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    animationName: { '0%': { transform: 'scale(0.3)' }, '100%': { transform: 'scale(1)' } },
    animationDuration: '460ms',
    animationTimingFunction: 'cubic-bezier(.3, 1.7, .5, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  tick: {
    width: '12px',
    height: '12px',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '2.4',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    '& path': {
      strokeDasharray: '14',
      strokeDashoffset: '14',
      animationName: { to: { strokeDashoffset: '0' } },
      animationDuration: '360ms',
      animationDelay: '180ms',
      animationTimingFunction: 'cubic-bezier(.6, 0, .3, 1)',
      animationFillMode: 'forwards',
    },
    '@media (prefers-reduced-motion: reduce)': { '& path': { animationName: 'none', strokeDashoffset: '0' } },
  },
  stopIcon: { color: tokens.colorNeutralForeground2 },
  count: {
    display: 'inline-flex',
    alignItems: 'center',
    whiteSpace: 'nowrap',
    height: '18px',
    marginLeft: '6px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    verticalAlign: '1px',
  },
  body: { display: 'flex', flexDirection: 'column', gap: '6px', overflowWrap: 'anywhere' },
  where: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  connection: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  ids: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    margin: 0,
    padding: 0,
    listStyleType: 'none',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  board: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  row: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '24px' },
  label: {
    flexGrow: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
  },
  from: {
    flexShrink: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: 'tabular-nums',
    textDecorationLine: 'line-through',
    textDecorationColor: tokens.colorNeutralForeground4,
  },
  arrow: { flexShrink: 0, color: tokens.colorNeutralForeground4 },
  unknown: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  said: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase100,
    color: tokens.colorNeutralForeground3,
  },
  saidIcon: { flexShrink: 0, color: tokens.colorPaletteGreenForeground1 },
  note: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  cause: { fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300, color: tokens.colorNeutralForeground1 },
  footer: { gap: '16px' },
  // The time left before it goes.
  life: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '2px' },
  lifeFill: {
    display: 'block',
    height: '100%',
    backgroundColor: tokens.colorPaletteGreenBorderActive,
    opacity: 0.75,
    transitionProperty: 'width, opacity',
    transitionDuration: '100ms, 150ms',
    transitionTimingFunction: 'linear',
  },
  lifeStopped: { backgroundColor: tokens.colorNeutralStroke1 },
  lifeHeld: { opacity: 0.3 },
  sr: {
    position: 'absolute',
    width: '1px',
    height: '1px',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
  },
});

function CountRow({ count, done }: { count: ReceiptCount; done: boolean }) {
  const styles = useStyles();
  const { label, before, after, expected } = count;
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span className={styles.from} aria-hidden>
        {before.toLocaleString()}
      </span>
      <ArrowRight12Regular className={styles.arrow} aria-hidden />
      {after === undefined ? (
        <Spinner size="extra-tiny" aria-hidden />
      ) : after === null ? (
        <span className={styles.unknown} aria-hidden>
          ?
        </span>
      ) : (
        <FlapCount from={count.from ?? before} to={after} expected={expected} done={done} />
      )}
      <span className={styles.sr}>
        {typeof after === 'number' ? `now ${after.toLocaleString()}, was ${before.toLocaleString()}` : `was ${before.toLocaleString()}`}
      </span>
    </div>
  );
}

function DoneMark() {
  const styles = useStyles();
  return (
    <span className={styles.mark} aria-hidden>
      <svg viewBox="0 0 20 20" className={styles.tick}>
        <path d="M5.5 10.5l3 3 6-6.5" />
      </svg>
    </span>
  );
}

function timeOf(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ReceiptToast({
  tone,
  title,
  times,
  environment,
  connection,
  where,
  counts,
  broker,
  readAt,
  note,
  error,
  ids,
  actions,
  onClose,
}: ReceiptToastProps) {
  const styles = useStyles();
  const openLog = useOpenActivityLog();
  const details = useErrorDetails();
  const stays = receiptStays(tone);
  const shownCounts = counts && counts.length > 0 ? counts : null;
  const reading = !!shownCounts && shownCounts.some((c) => c.after === undefined);
  const unread = !!shownCounts && shownCounts.some((c) => c.after === null);
  // Done, yet a count isn't what it should be (partial and failed say why themselves).
  const unexpected = tone === 'done' && !!shownCounts && shownCounts.some((c) => typeof c.after === 'number' && c.after !== c.expected);

  // Its time runs once the counts are back (or after WAIT_MS), never while it is pointed at or focused.
  const [waited, setWaited] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [left, setLeft] = useState(RECEIPT_LIFE_MS);
  const leftRef = useRef(RECEIPT_LIFE_MS);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!reading) return;
    const t = window.setTimeout(() => setWaited(true), WAIT_MS);
    return () => window.clearTimeout(t);
  }, [reading]);
  const held = hover || focus;
  const running = !stays && !held && (!reading || waited);
  useEffect(() => {
    if (!running) return;
    let last = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      leftRef.current = Math.max(0, leftRef.current - (now - last));
      last = now;
      setLeft(leftRef.current);
      if (leftRef.current <= 0) {
        window.clearInterval(id);
        closeRef.current();
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [running]);

  const onBlur = (e: FocusEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onClose();
  };

  return (
    <Toast
      className={styles.root}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <ToastTitle
        // Partial and failed take the icon of their intent (warning, error), as the other toasts.
        media={tone === 'done' ? <DoneMark /> : tone === 'stopped' ? <RecordStop20Regular className={styles.stopIcon} /> : undefined}
        action={<Button appearance="transparent" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />}
      >
        <span>
          {title}
          {times > 1 && <span className={styles.count}>×{times}</span>}
        </span>
      </ToastTitle>
      <ToastBody className={styles.body}>
        <span className={styles.where}>
          {environment && <EnvironmentBadge environment={environment} />}
          {connection && (
            <>
              <span className={styles.connection}>{connection}</span>
              <span aria-hidden>›</span>
            </>
          )}
          <span>{where}</span>
        </span>
        {error && <span className={styles.cause}>{causeLine(error)}</span>}
        {ids && ids.length > 0 && (
          <ul className={styles.ids}>
            {ids.map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ul>
        )}
        {shownCounts && (
          <div className={styles.board}>
            {shownCounts.map((c) => (
              <CountRow key={c.label} count={c} done={tone === 'done'} />
            ))}
            <span className={styles.said}>
              {reading ? (
                <>Checking the count on {broker}…</>
              ) : unread ? (
                <>Couldn’t read the count again.</>
              ) : (
                <>
                  <Checkmark12Regular className={styles.saidIcon} aria-hidden />
                  Read again from {broker}
                  {readAt ? ` at ${timeOf(readAt)}` : ''}
                </>
              )}
            </span>
            {unexpected && (
              <span className={styles.said}>Not the count expected: messages changed meanwhile, or the count is a few seconds behind.</span>
            )}
          </div>
        )}
        {note && <span className={styles.note}>{note}</span>}
      </ToastBody>
      <ToastFooter className={styles.footer}>
        {actions.map((a) => (
          <Link
            key={a.label}
            onClick={() => {
              onClose();
              a.onClick();
            }}
          >
            {a.label}
          </Link>
        ))}
        {error && details && <Link onClick={() => details.show(error, { title })}>Details</Link>}
        {openLog && <Link onClick={openLog}>Activity log</Link>}
      </ToastFooter>
      {!stays && (
        <span className={styles.life} aria-hidden>
          <span
            className={mergeClasses(styles.lifeFill, tone === 'stopped' && styles.lifeStopped, held && styles.lifeHeld)}
            style={{ width: `${(left / RECEIPT_LIFE_MS) * 100}%` }}
          />
        </span>
      )}
    </Toast>
  );
}
