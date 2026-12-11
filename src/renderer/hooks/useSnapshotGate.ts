import { createContext, useContext } from 'react';

/**
 * Whether a tab asks before reading a queue by snapshot (RabbitMQ: the
 * messages are taken and handed back), and how it remembers the answer.
 * Provided by the connection's workspace (design D6).
 */
export interface SnapshotGate {
  /** Ask before the first snapshot read of a queue. */
  ask: boolean;
  /** PROD: always asked, "Don't ask again" off. */
  prod: boolean;
  /** The connection's name, for "Don't ask again for …". */
  connectionLabel?: string;
  /** A saved connection that can remember "Don't ask again" (not PROD, not used once). */
  canRemember: boolean;
  /** Messages a snapshot read takes. */
  size: number;
  /** The user read: this tab stops asking (except on PROD); `remember` keeps it for the connection. */
  confirm: (remember: boolean) => void;
}

const NEVER: SnapshotGate = { ask: false, prod: false, canRemember: false, size: 500, confirm: () => undefined };

export const SnapshotGateContext = createContext<SnapshotGate>(NEVER);

export function useSnapshotGate(): SnapshotGate {
  return useContext(SnapshotGateContext);
}
