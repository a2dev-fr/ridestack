import { createContext, useContext } from 'react';

/**
 * Name of the connected namespace (e.g. "contoso-prod"), so confirmations of
 * destructive actions can say where they apply. Provided by App.
 */
export const NamespaceContext = createContext<string | null>(null);

export function useNamespace(): string | null {
  return useContext(NamespaceContext);
}
