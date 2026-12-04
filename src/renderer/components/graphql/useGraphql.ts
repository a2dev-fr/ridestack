// A GraphQL tab's calls: the gql methods of electronAPI bound to the tab's session id, and the
// schema as the tab uses it (read from main, built and indexed here once per read: the sidebar,
// the schema search, the ticket and the editor all read the same one).
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GraphQLSchema } from 'graphql';
import type { GraphqlApiInfo, GraphqlCoverage, GraphqlLibrary, GraphqlSchemaChanges, GraphqlSchemaRead, GraphqlSessionApi, GraphqlTabRules } from '../../../shared/types';
import { buildSchemaFrom, schemaIndex, type SchemaIndex } from '../../../shared/gqlSchema';
import { AppError, toAppError } from '../../../shared/errors';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';

export type GraphqlApi = GraphqlSessionApi;

export function bindGraphqlApi(sessionId: string): GraphqlApi {
  const api = electronAPI as unknown as Record<string, (...args: unknown[]) => unknown>;
  return new Proxy({} as GraphqlApi, {
    get: (_t, key: string) => (...args: unknown[]) => api[key](sessionId, ...args),
  });
}

export interface SchemaState {
  status: 'reading' | 'read' | 'failed';
  read: GraphqlSchemaRead | null;
  schema: GraphQLSchema | null;
  index: SchemaIndex | null;
  error: AppError | null;
  /** Reads it again (Ctrl Alt R). */
  reload: () => void;
  fromFile: () => Promise<void>;
  fromUrl: (url: string) => Promise<void>;
  /** Lot ④: a twin's schema, taken where this API hides its own (marked borrowed). */
  borrow: (twinId: string) => Promise<void>;
  /** Lot ⑤ (22A): the stage's schema, read in the API's registry. */
  fromRegistry: () => Promise<void>;
}

export function useGraphqlSchema(api: GraphqlApi): SchemaState {
  const { report } = useErrors();
  const [read, setRead] = useState<GraphqlSchemaRead | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [status, setStatus] = useState<SchemaState['status']>('reading');
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let live = true;
    api.gqlSchema().then(
      (r) => {
        if (!live) return;
        setRead(r);
        setStatus('read');
      },
      (err: unknown) => {
        if (!live) return;
        setError(report(err, { source: 'graphql', message: 'Couldn’t read the schema' }));
        setStatus('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [api, report, reads]);

  const built = useMemo(() => {
    if (!read) return { schema: null, index: null, error: null };
    try {
      const schema = buildSchemaFrom(read);
      return { schema, index: schemaIndex(schema), error: null };
    } catch (err) {
      return { schema: null, index: null, error: err as Error };
    }
  }, [read]);

  // A schema that doesn't build is logged once; it is the error shown.
  const buildError = useMemo(() => (built.error ? toAppError(built.error, { op: 'gql:schema', broker: 'graphql', origin: 'window' }) : null), [built.error]);
  useEffect(() => {
    if (built.error) report(built.error, { source: 'graphql', message: 'The schema couldn’t be built' });
  }, [built.error, report]);

  const reload = useCallback(() => {
    setStatus('reading');
    setError(null);
    setReads((n) => n + 1);
  }, []);
  const take = useCallback(
    async (get: () => Promise<GraphqlSchemaRead | null>, what: string) => {
      try {
        const r = await get();
        if (!r) return;
        setRead(r);
        setStatus('read');
        setError(null);
      } catch (err) {
        report(err, { source: 'graphql', message: `Couldn’t read the schema ${what}`, toast: { title: 'Couldn’t read the schema' } });
      }
    },
    [report],
  );
  const fromFile = useCallback(() => take(() => api.gqlSchemaFromFile(), 'from the file'), [api, take]);
  const fromUrl = useCallback((url: string) => take(() => api.gqlSchemaFromUrl(url), 'at this address'), [api, take]);
  const borrow = useCallback((twinId: string) => take(() => api.gqlBorrowSchema(twinId), 'of the twin'), [api, take]);
  const fromRegistry = useCallback(() => take(() => api.gqlSchemaFromRegistry(), 'in the registry'), [api, take]);

  return {
    status: built.error ? 'failed' : status,
    read,
    schema: built.schema,
    index: built.index,
    error: buildError ?? error,
    reload,
    fromFile,
    fromUrl,
    borrow,
    fromRegistry,
  };
}

/** The coverage ticket and the tour's switch (gql:coverage), read once per tab and after each run. */
export function useCoverage(api: GraphqlApi): { coverage: GraphqlCoverage | null; setCoverage: (c: GraphqlCoverage) => void; refresh: () => void } {
  const [coverage, setCoverage] = useState<GraphqlCoverage | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api.gqlCoverage().then(
      (c) => live && setCoverage(c),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, n]);
  return { coverage, setCoverage, refresh: useCallback(() => setN((x) => x + 1), []) };
}

/** What changed since the reading before (gql:schemaChanges), read again after each reading. */
export function useSchemaChanges(api: GraphqlApi, read: GraphqlSchemaRead | null): GraphqlSchemaChanges | null {
  const [changes, setChanges] = useState<GraphqlSchemaChanges | null>(null);
  useEffect(() => {
    if (!read || read.borrowedFrom) return;
    let live = true;
    api.gqlSchemaChanges().then(
      (c) => live && setChanges(c),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, read]);
  return changes;
}

/** The API's details (gql:info), read once per tab and on demand (a renewed Entra token). */
export function useApiInfo(api: GraphqlApi): { info: GraphqlApiInfo | null; refresh: () => void } {
  const [info, setInfo] = useState<GraphqlApiInfo | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api.gqlInfo().then(
      (i) => live && setInfo(i),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, n]);
  return { info, refresh: useCallback(() => setN((x) => x + 1), []) };
}

/** The rules the tab runs under and its twins (gql:tabRules), read once per tab and after a change. */
export function useTabRules(api: GraphqlApi): { tab: GraphqlTabRules | null; refresh: () => void; setTab: (t: GraphqlTabRules) => void } {
  const [tab, setTab] = useState<GraphqlTabRules | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api.gqlTabRules().then(
      (t) => live && setTab(t),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, n]);
  return { tab, setTab, refresh: useCallback(() => setN((x) => x + 1), []) };
}

/** The connection's saved operations and history (14A), read again after each run. */
export function useLibrary(api: GraphqlApi): { library: GraphqlLibrary | null; refresh: () => void; setLibrary: (l: GraphqlLibrary) => void } {
  const [library, setLibrary] = useState<GraphqlLibrary | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api.gqlLibrary().then(
      (l) => live && setLibrary(l),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, n]);
  return { library, setLibrary, refresh: useCallback(() => setN((x) => x + 1), []) };
}
