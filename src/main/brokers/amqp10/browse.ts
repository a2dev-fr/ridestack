// Non-destructive reads (distribution mode copy) that page through a queue.
// A browse link is kept open between pages: the cursor names it and how far
// it has read, so "Load more" continues where the last page ended. A cursor
// whose link is gone (closed when idle) opens a new one and skips ahead.
import { randomUUID } from 'node:crypto';
import type { Message } from 'rhea';
import type { AmqpClient, LinkReader, Received } from './client';
import { MessageKeys } from './messages';

/** Browse links left unused this long are closed. */
const IDLE_MS = 60_000;
/** Open browse links kept at most (the oldest closes first). */
const MAX_OPEN = 8;
/** Messages read per round while skipping to a cursor's position. */
const SKIP_BATCH = 500;

interface Browser {
  id: string;
  address: string;
  selector: string | undefined;
  reader: LinkReader;
  keys: MessageKeys;
  /** Messages read so far (the position of the next one, from 0). */
  read: number;
  lastUsed: number;
  busy: boolean;
}

export interface BrowsePage {
  items: { received: Received; key: string }[];
  /** Where reading continues; undefined at the end of the queue. */
  next?: string;
}

function parseCursor(cursor: string | undefined): { id?: string; position: number } {
  if (!cursor) return { position: 0 };
  const at = cursor.lastIndexOf('@');
  const position = Number(cursor.slice(at + 1));
  if (at < 0 || !Number.isSafeInteger(position) || position < 0) return { position: 0 };
  return { id: cursor.slice(0, at) || undefined, position };
}

export class Browsers {
  private open = new Map<string, Browser>();
  private timer: NodeJS.Timeout;

  constructor(
    private readonly client: AmqpClient,
    private readonly jmsIdOf: (m: Message) => string | undefined,
  ) {
    this.timer = setInterval(() => this.closeIdle(), IDLE_MS / 2);
    this.timer.unref();
  }

  private closeIdle(): void {
    const now = Date.now();
    for (const b of this.open.values()) {
      if (!b.busy && now - b.lastUsed > IDLE_MS) this.close(b);
    }
  }

  private close(b: Browser): void {
    this.open.delete(b.id);
    try {
      b.reader.close();
    } catch {
      // Already closed with its connection.
    }
  }

  /** A browse link at `position`: the cursor's own when it is still there, else a new one skipped ahead. */
  private async browserAt(address: string, selector: string | undefined, cursor: string | undefined): Promise<Browser> {
    const { id, position } = parseCursor(cursor);
    const kept = id ? this.open.get(id) : undefined;
    if (kept && !kept.busy && kept.address === address && kept.selector === selector && kept.read === position && kept.reader.usable) {
      return kept;
    }
    if (this.open.size >= MAX_OPEN) {
      const oldest = [...this.open.values()].filter((b) => !b.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (oldest) this.close(oldest);
    }
    const reader = await this.client.openReceiver({ address, browse: true, selector });
    const b: Browser = {
      id: randomUUID(),
      address,
      selector,
      reader,
      keys: new MessageKeys(this.jmsIdOf),
      read: 0,
      lastUsed: Date.now(),
      busy: false,
    };
    this.open.set(b.id, b);
    // Messages before the cursor were shown already: read past them (keys
    // follow, so a repeated message keeps its occurrence number).
    while (b.read < position) {
      const { items, end } = await reader.read(Math.min(SKIP_BATCH, position - b.read));
      for (const r of items) {
        b.keys.next(r.message);
        r.delivery.accept();
      }
      b.read += items.length;
      if (end) break;
    }
    return b;
  }

  /**
   * Up to `max` messages from `cursor` (undefined: the head of the queue).
   * `keepAtEnd`: the link stays open at the end of the queue and the page
   * still gives a cursor, so a live tail reads on from there (Artemis
   * delivers what arrives later to a browse link that reached the end).
   */
  async page(
    address: string,
    selector: string | undefined,
    cursor: string | undefined,
    max: number,
    keepAtEnd = false,
  ): Promise<BrowsePage> {
    const b = await this.browserAt(address, selector, cursor);
    b.busy = true;
    try {
      const { items, end } = await b.reader.read(max);
      const out = items.map((received) => {
        // A copy: accepting it settles the delivery and leaves the message where it is.
        received.delivery.accept();
        return { received, key: b.keys.next(received.message) };
      });
      b.read += items.length;
      b.lastUsed = Date.now();
      if (end && !keepAtEnd) {
        this.close(b);
        return { items: out };
      }
      return { items: out, next: `${b.id}@${b.read}` };
    } catch (err) {
      this.close(b);
      throw err;
    } finally {
      b.busy = false;
    }
  }

  closeAll(): void {
    clearInterval(this.timer);
    for (const b of [...this.open.values()]) this.close(b);
  }
}
