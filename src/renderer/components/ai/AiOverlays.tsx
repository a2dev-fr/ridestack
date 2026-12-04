import { useEffect, useRef } from 'react';
import {
  Button,
  Toast,
  ToastBody,
  ToastFooter,
  ToastTitle,
  makeStyles,
  tokens,
  useToastController,
} from '@fluentui/react-components';
import type { ConnectionEnvironment, McpAccessRequest, SavedConnection, StandbyPermission, StandbyRequest } from '../../../shared/types';
import { FEATURE_STANDBY } from '../../../shared/features';
import { MAX_ATTEMPTS } from '../../../shared/standby';
import { useMcpState, type UnlockTarget } from '../../hooks/useMcp';
import { useNotify } from '../../hooks/useNotify';
import { APP_TOASTER } from '../ErrorToast';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { AiChangeDialog } from './AiChangeDialog';
import { AiUnlockDialog } from './AiUnlockDialog';

const useStyles = makeStyles({
  where: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', fontWeight: tokens.fontWeightSemibold },
  what: { display: 'block', marginTop: '4px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  note: { display: 'block', marginTop: '4px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  preview: {
    display: 'block',
    margin: '6px 0 0',
    maxHeight: '120px',
    overflow: 'auto',
    padding: '6px 8px',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
});

/** A Claude Code permission prompt relayed by its channel (18A): answered here or in its terminal. */
function PermissionToast({ permission, onAnswer }: { permission: StandbyPermission; onAnswer: (allow: boolean) => void }) {
  const styles = useStyles();
  return (
    <Toast>
      <ToastTitle>
        {permission.client} wants to use {permission.toolName}
      </ToastTitle>
      <ToastBody>
        <span className={styles.what}>{permission.description}</span>
        {permission.inputPreview && <pre className={styles.preview}>{permission.inputPreview}</pre>}
        <span className={styles.note}>Also asked in its terminal: the first answer wins.{permission.requestId ? ` For ${permission.requestId}.` : ''}</span>
      </ToastBody>
      <ToastFooter>
        <Button size="small" appearance="primary" onClick={() => onAnswer(true)}>
          Allow
        </Button>
        <Button size="small" onClick={() => onAnswer(false)}>
          Deny
        </Button>
      </ToastFooter>
    </Toast>
  );
}

/** How a standby request ended, said once. */
function standbyEnd(r: StandbyRequest): string | null {
  const who = r.client ?? 'The assistant';
  switch (r.status) {
    case 'done':
      return `${who} finished ${r.id}${r.attempt > 1 ? ` on attempt ${r.attempt}` : ''}`;
    case 'failed':
      return `${who} couldn’t do ${r.id}${r.attempt > 1 ? ` after ${r.attempt} attempts` : ''}`;
    case 'declined':
      return `${who} declined ${r.id}`;
    case 'interrupted':
      return `${r.id} was interrupted`;
    default:
      return null;
  }
}

/** The endings that warn: they stay until closed, or until something later makes them moot. */
const BAD_END: readonly StandbyRequest['status'][] = ['failed', 'declined', 'interrupted'];

function RequestToast({
  request,
  environment,
  onReview,
  onDismiss,
}: {
  request: McpAccessRequest;
  environment?: ConnectionEnvironment;
  onReview: () => void;
  onDismiss: () => void;
}) {
  const styles = useStyles();
  return (
    <Toast>
      <ToastTitle>{request.client} asks to read a locked connection</ToastTitle>
      <ToastBody>
        <span className={styles.where}>
          {environment && <EnvironmentBadge environment={environment} />}
          {request.label}
        </span>
        <span className={styles.what}>{request.what}</span>
        <span className={styles.note}>Nothing is shared until you unlock it. It can ask again in 5 min.</span>
      </ToastBody>
      <ToastFooter>
        <Button size="small" appearance="primary" onClick={onReview}>
          Review…
        </Button>
        <Button size="small" onClick={onDismiss}>
          Dismiss
        </Button>
      </ToastFooter>
    </Toast>
  );
}

/**
 * What AI assistants bring up in the window, whatever tab is shown: their
 * requests to read a locked connection (toasts until answered), the unlock
 * dialog, the change waiting for an approval, and the receipt of a change
 * once it ends.
 */
export function AiOverlays({
  connections,
  environments,
}: {
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
}) {
  const { status, dismissRequest, showUnlock, standbyAct } = useMcpState();
  const shownPermissions = useRef(new Set<string>());
  const endedRequests = useRef<Set<string> | null>(null);
  const { dispatchToast, dismissToast } = useToastController(APP_TOASTER);
  const notify = useNotify();
  const shownRequests = useRef(new Set<string>());
  const lastChange = useRef<string | null>(null);

  const environmentOf = (name: string | undefined): ConnectionEnvironment | undefined =>
    environments.find((e) => e.name === name);

  // One toast per request, gone once it is answered (here, by an unlock, or by itself).
  const requests = status?.requests ?? [];
  const requestKey = requests.map((r) => r.id).join('|');
  useEffect(() => {
    const now = new Set(requests.map((r) => r.id));
    for (const id of shownRequests.current) {
      if (!now.has(id)) {
        dismissToast(`ai-request-${id}`);
        shownRequests.current.delete(id);
      }
    }
    for (const r of requests) {
      if (shownRequests.current.has(r.id)) continue;
      shownRequests.current.add(r.id);
      const review = (): void => {
        const target: UnlockTarget = { connectionId: r.connectionId, request: r };
        showUnlock(target);
      };
      dispatchToast(
        <RequestToast
          request={r}
          environment={environmentOf(r.environment)}
          onReview={review}
          onDismiss={() => void dismissRequest(r.id)}
        />,
        { toastId: `ai-request-${r.id}`, intent: 'warning', timeout: -1 },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the requests' ids say when they changed
  }, [requestKey]);

  // A change that ended: what was done, or why not (a denial is the user's own, no receipt).
  const change = status?.change;
  useEffect(() => {
    if (!change) return;
    const key = `${change.id}:${change.state}`;
    if (lastChange.current === key) return;
    lastChange.current = key;
    const where = `${change.client} · ${change.connection.label}`;
    if (change.state === 'done') notify.done(change.outcome ?? 'Done', where);
    else if (change.state === 'failed') notify.partial(`${change.title}: it didn’t go through`, `${change.outcome ?? ''} (${where})`);
    else if (change.state === 'expired') notify.partial(`${change.title}: nobody answered`, `Nothing was changed (${where}).`);
  }, [change, notify]);

  // Claude Code's permission prompts: one toast each, gone once answered (here, in its terminal, or it left).
  const permissions = FEATURE_STANDBY ? (status?.standby?.permissions ?? []) : [];
  const permissionKey = permissions.map((p) => p.id).join('|');
  useEffect(() => {
    if (!FEATURE_STANDBY) return;
    const now = new Set(permissions.map((p) => p.id));
    for (const id of shownPermissions.current) {
      if (!now.has(id)) {
        dismissToast(`ai-permission-${id}`);
        shownPermissions.current.delete(id);
      }
    }
    for (const p of permissions) {
      if (shownPermissions.current.has(p.id)) continue;
      shownPermissions.current.add(p.id);
      dispatchToast(<PermissionToast permission={p} onAnswer={(allow) => void standbyAct((api) => api.answerStandbyPermission(p.id, allow))} />, {
        toastId: `ai-permission-${p.id}`,
        intent: 'warning',
        timeout: -1,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the prompts' ids say when they changed
  }, [permissionKey]);

  // A standby request that ended: said once (those already ended when the window opened aren't).
  // A warning goes when it no longer holds: the request was sent again, a later attempt ended
  // (it speaks for the request from then on), or a later one for the same connection went through.
  const queue = FEATURE_STANDBY ? (status?.standby?.queue ?? []) : [];
  const endedKey = queue.map((r) => `${r.id}:${r.status}`).join('|');
  useEffect(() => {
    if (!FEATURE_STANDBY || !status) return;
    const first = endedRequests.current === null;
    const seen = endedRequests.current ?? new Set<string>();
    endedRequests.current = seen;
    for (const r of queue) if (r.retryOf && r.attempt === 1) notify.withdraw(`standby-${r.retryOf}`);
    for (const r of queue.slice().reverse()) {
      const text = standbyEnd(r);
      if (!text || seen.has(r.id)) continue;
      seen.add(r.id);
      if (first) continue;
      if (r.retryOf) notify.withdraw(`standby-${r.retryOf}`);
      if (r.status === 'done') {
        for (const x of queue) {
          if (x.id !== r.id && x.connectionId === r.connectionId && x.createdAt < r.createdAt && BAD_END.includes(x.status)) notify.withdraw(`standby-${x.id}`);
        }
        notify.done(text, r.summary ?? r.title);
        continue;
      }
      const next = r.status === 'failed' ? queue.find((x) => x.retryOf === r.id && x.attempt > 1) : undefined;
      const said = r.summary ?? r.title;
      notify.notice(`standby-${r.id}`, text, next ? `${said} Ridestack is trying again: attempt ${next.attempt} of ${MAX_ATTEMPTS}.` : said);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the requests' ids and states say when they changed
  }, [endedKey]);

  return (
    <>
      <AiUnlockDialog connections={connections} environments={environments} />
      <AiChangeDialog environments={environments} />
    </>
  );
}
