// An AI assistant proposed an operation for a saved GraphQL API that no tab has open (lot ⑤,
// decision 17A): Ridestack keeps it and says so, with Open, which opens the connection; its tab then
// shows it at the counter, marked "Proposed by …". A tab already open takes it by itself.
import { useEffect } from 'react';
import type { SavedConnection } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import { useNotify } from '../../hooks/useNotify';

interface Props {
  connections: SavedConnection[];
  onOpen: (connection: SavedConnection) => void;
}

export function GraphqlAssistantNotices({ connections, onOpen }: Props) {
  const { notice } = useNotify();
  useEffect(
    () =>
      electronAPI.onGqlAssistant((e) => {
        if (e.open) return;
        const saved = connections.find((c) => c.id === e.connectionId);
        if (!saved) return;
        notice(`gql-assistant-${e.connectionId}`, `${e.client} proposed ${e.name ?? 'an operation'} for ${e.label}`, 'Nothing ran: it waits at the API’s counter, for you to review and run.', [{ label: 'Open', onClick: () => onOpen(saved) }]);
      }),
    [connections, notice, onOpen],
  );
  return null;
}
