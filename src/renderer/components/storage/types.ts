// What a storage tab shows in its main area.
export type StorageSelection =
  | { kind: 'overview' }
  | { kind: 'folder'; container: string; prefix: string }
  | { kind: 'search' }
  | { kind: 'table'; table: string }
  /** One of the account's queues (decision 2A), shown by Ridestack's message views. */
  | { kind: 'queue'; id: string; name: string };

/** A blob open in the panel at the right. */
export interface OpenBlob {
  container: string;
  name: string;
}
