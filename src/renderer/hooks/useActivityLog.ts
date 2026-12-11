import { createContext, useContext } from 'react';

/** Opens the activity log (App's console): a toast's "Activity log" link. */
export const ActivityLogContext = createContext<(() => void) | null>(null);

export function useOpenActivityLog(): (() => void) | null {
  return useContext(ActivityLogContext);
}
