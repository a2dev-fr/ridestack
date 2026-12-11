import type { StorageBlobHierarchyPage, StorageBlobItem } from '../../shared/types';

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function xmlText(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[\dA-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    if (entity[0] !== '#') return entities[entity];
    const hex = entity[1] === 'x';
    return String.fromCodePoint(Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10));
  });
}

const root = /^\s*(?:<\?xml [^?]*\?>\s*)?<EnumerationResults(?:\s[^<>]*)?>/;
const opening = /<Blobs\s*(\/?)>/;
const ending = /^\s*<NextMarker\s*(?:\/>|>([^<]*)<\/NextMarker>)\s*<\/EnumerationResults>\s*$/;
const nameField = /^\s*<Name(?:\s+Encoded=["'](true|false)["'])?>([^<]*)<\/Name>/;
const propertyFields = /<(Content-Length|Last-Modified|Creation-Time|Content-Type|Etag|BlobType|AccessTier|LeaseState)>([^<]*)<\/\1>/g;

function asDate(text: string): string {
  return new Date(text).toISOString();
}

function metadataOf(xml: string): Record<string, string> | undefined {
  const field = /<([^\s<>/]+)\s*(?:\/>|>([^<]*)<\/\1>)\s*/gy;
  xml = xml.trim();
  const entries: [string, string][] = [];
  while (field.lastIndex < xml.length) {
    const next = field.exec(xml);
    if (!next || next[1] === 'x-ms-invalid-name') return undefined;
    entries.push([next[1], xmlText(next[2] ?? '')]);
  }
  return Object.fromEntries(entries);
}

/** Reads just the list envelope and the fields displayed by Ridestack. An unknown layout uses the SDK. */
export function parseBlobListXml(container: string, xml: string): StorageBlobHierarchyPage | undefined {
  const start = root.exec(xml);
  if (!start) return undefined;
  const blobs = opening.exec(xml.slice(start[0].length));
  if (!blobs) return undefined;
  const first = start[0].length + blobs.index + blobs[0].length;
  const empty = blobs[1] === '/';
  const end = empty ? first : xml.indexOf('</Blobs>', first);
  if (end < 0) return undefined;
  const tail = ending.exec(xml.slice(end + (empty ? 0 : '</Blobs>'.length)));
  if (!tail) return undefined;

  const items: StorageBlobItem[] = [];
  const prefixes: string[] = [];
  const records = /\s*<(Blob|BlobPrefix)>([\s\S]*?)<\/\1>\s*/gy;
  records.lastIndex = first;
  try {
    while (records.lastIndex < end) {
      const record = records.exec(xml);
      if (!record) {
        if (items.length === 0 && prefixes.length === 0 && xml.slice(first, end).trim() === '') break;
        return undefined;
      }
      const body = record[2];
      const field = nameField.exec(body);
      if (!field) return undefined;
      const name = field[1] === 'true' ? decodeURIComponent(xmlText(field[2])) : xmlText(field[2]);
      if (record[1] === 'BlobPrefix') {
        prefixes.push(name);
        continue;
      }
      const properties = /<Properties>([\s\S]*?)<\/Properties>/.exec(body);
      if (!properties) return undefined;
      const item: StorageBlobItem = {
        container, name, size: 0, lastModified: undefined, createdOn: undefined, contentType: undefined,
        etag: undefined, blobType: undefined, accessTier: undefined, leaseState: undefined,
      };
      propertyFields.lastIndex = 0;
      for (let prop; (prop = propertyFields.exec(properties[1]));) {
        const value = xmlText(prop[2]);
        switch (prop[1]) {
          case 'Content-Length': item.size = Number(value); break;
          case 'Last-Modified': item.lastModified = asDate(value); break;
          case 'Creation-Time': item.createdOn = asDate(value); break;
          case 'Content-Type': item.contentType = value; break;
          case 'Etag': item.etag = value; break;
          case 'BlobType': item.blobType = value; break;
          case 'AccessTier': item.accessTier = value; break;
          case 'LeaseState': item.leaseState = value; break;
        }
      }
      if (!Number.isFinite(item.size)) return undefined;
      const metadata = /<Metadata\s*(?:\/>|>([\s\S]*?)<\/Metadata>)/.exec(body);
      if (metadata) {
        item.metadata = metadataOf(metadata[1] ?? '');
        if (!item.metadata) return undefined;
      }
      items.push(item);
    }
    return { items, prefixes, continuationToken: tail[1] ? xmlText(tail[1]) : undefined };
  } catch {
    // Invalid date, character reference or encoded name. Let the SDK read the page.
    return undefined;
  }
}
