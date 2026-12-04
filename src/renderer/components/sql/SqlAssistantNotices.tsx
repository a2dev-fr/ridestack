// An AI assistant charted or profiled a saved SQL connection that no tab has open (lot 3,
// decision 1A): Ridestack keeps it and says so, with Open, which opens the connection; its tab
// then takes the chart into its console. A tab already open takes it by itself (SqlWorkspace).
import { useEffect } from 'react';
import type { SavedConnection } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import { useNotify } from '../../hooks/useNotify';

interface Props {
  connections: SavedConnection[];
  onOpen: (connection: SavedConnection) => void;
}

export function SqlAssistantNotices({ connections, onOpen }: Props) {
  const { notice } = useNotify();
  useEffect(
    () =>
      electronAPI.onSqlAssistant((e) => {
        if (e.open) return;
        const saved = connections.find((c) => c.id === e.connectionId);
        if (!saved) return;
        const what = e.kind === 'chart' ? 'drew a chart' : e.kind === 'profile' ? 'made statistics' : e.kind === 'migration' ? 'proposed a migration' : e.kind === 'mapping' ? 'proposed labels for a column' : 'wrote its reading';
        const where = e.kind === 'migration' ? 'Nothing is applied: it opens in the connection’s Model, for you to review.' : e.kind === 'mapping' ? 'Nothing is kept: they open in the table’s Data tab, for you to accept.' : 'Ridestack keeps it: it opens in the connection’s console.';
        notice(`sql-assistant-${e.connectionId}`, `${e.client} ${what} for ${e.label}`, where, [{ label: 'Open', onClick: () => onOpen(saved) }]);
      }),
    [connections, notice, onOpen],
  );
  return null;
}
