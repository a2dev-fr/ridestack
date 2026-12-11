import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Delete16Regular } from '@fluentui/react-icons';
import { PurgeConfirmDialog, type PurgeRequest } from '../components/PurgeConfirmDialog';
import type { EntityEditorMode } from '../components/entityEditorMode';
import { EntityEditor } from '../components/EntityEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { entityLabel, toEntityRef, type BrokerState } from './useBroker';
import { EntityCapabilitiesContext, useBrokerUi } from './useBrokerInfo';
import type { Selection } from '../App';
import type { DateRange, EntityCapabilities, EntityId, EntityKind, EntityNode, EntityParentRef, EntityRef } from '../../shared/types';
import { kindPlural } from '../format';

/** Entity dialogs of a tab, opened from the sidebar menu and the command bar. */
export interface EntityDialogsApi {
  /** A new top-level entity of a section, or one under `parent` (a topic's subscription). */
  create: (kind: EntityKind, parent?: EntityParentRef) => void;
  edit: (ref: EntityRef) => void;
  /** A new entity of the same kind, filled from this one's settings (Service Bus). */
  duplicate: (ref: EntityRef) => void;
  remove: (ref: EntityRef) => void;
  /** Starts from the entity's date filter, if any; `transfer`: its transfer dead-letter queue. */
  purge: (entity: EntityRef, deadLetter: boolean, transfer?: boolean) => void;
}

interface PurgeState extends PurgeRequest {
  target: EntityId;
  /** Where the entity differs from the broker (a stream can't be purged by date…). */
  capabilities?: EntityCapabilities;
}

interface Options {
  broker: BrokerState;
  selection: Selection;
  onSelect: (s: Selection) => void;
  /** Enqueued-date filters keyed by entity id: a purge starts from the entity's one. */
  dateRanges: Record<string, DateRange>;
  /** An entity was just created: the tab opens it (or says so) and lands it in the sidebar. */
  onCreated?: (node: EntityNode, summary: string) => void;
}

/** True when `ref` is (or contains) the entity shown. */
function covers(ref: EntityRef, selection: Selection): boolean {
  if (!selection) return false;
  return selection.id === ref.id || selection.parent?.id === ref.id;
}

/** An entity as listed now (with its counts), wherever the sidebar has it. */
export function listedNode(broker: Pick<BrokerState, 'roots' | 'children'>, id: EntityId): EntityNode | undefined {
  for (const list of Object.values(broker.roots)) {
    const found = list.find((n) => n.id === id);
    if (found) return found;
  }
  for (const list of Object.values(broker.children)) {
    const found = list.find((n) => n.id === id);
    if (found) return found;
  }
  return undefined;
}

export function useEntityDialogs({ broker, selection, onSelect, dateRanges, onCreated }: Options): {
  api: EntityDialogsApi;
  dialogs: ReactNode;
} {
  const brokerUi = useBrokerUi();
  const [editor, setEditor] = useState<EntityEditorMode | null>(null);
  const [deleting, setDeleting] = useState<EntityRef | null>(null);
  const [purge, setPurge] = useState<PurgeState | null>(null);
  const [purging, setPurging] = useState(false);

  // The api stays the same object; it reads the latest date filters and counts.
  const rangesRef = useRef(dateRanges);
  rangesRef.current = dateRanges;
  const brokerRef = useRef(broker);
  brokerRef.current = broker;
  const api = useMemo<EntityDialogsApi>(
    () => ({
      create: (kind, parent) => setEditor({ mode: 'create', kind, parent }),
      edit: (ref) => setEditor({ mode: 'edit', ref }),
      duplicate: (ref) => setEditor({ mode: 'create', kind: ref.kind, parent: ref.parent, from: ref }),
      remove: (ref) => setDeleting(ref),
      purge: (entity, deadLetter, transfer) => {
        const counts = listedNode(brokerRef.current, entity.id)?.counts;
        const inTransfer = deadLetter && !!transfer;
        setPurge({
          target: entity.id,
          label: entityLabel(entity),
          name: entity.name,
          deadLetter,
          transfer: inTransfer || undefined,
          count: inTransfer ? counts?.transferDeadLetter : deadLetter ? counts?.deadLetter : counts?.active,
          range: rangesRef.current[entity.id],
          kind: entity.kind,
          capabilities: entity.capabilities,
        });
      },
    }),
    [],
  );

  const deleteEntity = async (ref: EntityRef): Promise<void> => {
    await broker.deleteEntity(ref);
    setDeleting(null);
    // Don't leave the details on something that no longer exists.
    if (covers(ref, selection)) onSelect(null);
  };

  // `range` is the bounds as confirmed in the dialog.
  const confirmPurge = async (range: DateRange): Promise<void> => {
    if (!purge) return;
    const { target, deadLetter, transfer } = purge;
    setPurging(true);
    // Close the dialog after a short delay so the user sees it was acknowledged,
    // then progress continues in the status bar.
    setTimeout(() => {
      setPurge(null);
      setPurging(false);
    }, 1500);
    try {
      await broker.purge(target, deadLetter, range, transfer);
    } catch {
      // already logged
    }
  };

  const dialogs = (
    <>
      <EntityCapabilitiesContext.Provider value={purge?.capabilities}>
        <PurgeConfirmDialog
          request={purge}
          purging={purging}
          blocked={broker.purgeState.active}
          onCancel={() => setPurge(null)}
          onConfirm={(range) => void confirmPurge(range)}
        />
      </EntityCapabilitiesContext.Provider>
      <EntityEditor
        editor={editor}
        broker={broker}
        onClose={() => setEditor(null)}
        onCreated={onCreated}
        onOpenExisting={(node) => onSelect(toEntityRef(node))}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.kind} ${entityLabel(deleting)}?` : ''}
        confirmLabel="Delete"
        confirmIcon={<Delete16Regular />}
        onCancel={() => setDeleting(null)}
        onConfirm={() => (deleting ? deleteEntity(deleting) : undefined)}
        confirmName={deleting?.name}
      >
        This permanently deletes <strong>{deleting ? entityLabel(deleting) : ''}</strong>
        {deleting?.childKind
          ? `, all its ${kindPlural(deleting.childKind)} and every message they hold`
          : ` and every message it holds${brokerUi.deadLettersGoWithEntity ? ', dead-letter queue included' : ''}`}
        . This cannot be undone.
      </ConfirmDialog>
    </>
  );

  return { api, dialogs };
}
