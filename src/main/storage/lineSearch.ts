// Searching a blob's lines with a user's regular expression, off the main thread: the expression
// runs in a worker that is ended when one blob takes longer than its time limit, so a pattern that
// backtracks badly on one long line can't freeze Ridestack (regexProblem refuses the obvious ones).
import { Worker } from 'node:worker_threads';

export interface LineMatch {
  line: number;
  preview: string;
}

/** Lines longer than this show cut in the results. */
const PREVIEW_CHARS = 260;
/** Matches kept per blob. */
export const MAX_MATCHES = 25;

function preview(line: string): string {
  return line.length > PREVIEW_CHARS ? `${line.slice(0, PREVIEW_CHARS)}…` : line;
}

/** Plain text, case-insensitive: indexOf can't backtrack, so it runs here. */
export function findText(text: string, query: string): LineMatch[] {
  const needle = query.toLowerCase();
  const lines = text.split(/\r?\n/);
  const out: LineMatch[] = [];
  for (let i = 0; i < lines.length && out.length < MAX_MATCHES; i++) {
    if (lines[i].toLowerCase().includes(needle)) out.push({ line: i + 1, preview: preview(lines[i]) });
  }
  return out;
}

// The worker's code, as text: main is bundled into one file (and compiled to bytecode), so the
// worker can't be a module of its own. Never built from a function's source (toString is blanked).
const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', (job) => {
  const re = new RegExp(job.pattern, job.flags);
  const lines = job.text.split(/\\r?\\n/);
  const matches = [];
  for (let i = 0; i < lines.length && matches.length < job.max; i++) {
    const l = lines[i];
    if (re.test(l)) matches.push({ line: i + 1, preview: l.length > ${PREVIEW_CHARS} ? l.slice(0, ${PREVIEW_CHARS}) + '\\u2026' : l });
  }
  parentPort.postMessage({ id: job.id, matches });
});
`;

/** One regular expression, searched blob after blob in a worker with a time limit per blob. */
export class RegexLineSearcher {
  private worker: Worker | null = null;
  private seq = 0;

  constructor(
    private readonly pattern: string,
    private readonly flags: string,
    private readonly timeoutMs = 2000,
  ) {}

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(WORKER_SOURCE, { eval: true });
      this.worker.unref();
    }
    return this.worker;
  }

  /** The blob's matching lines, or `slow` when the expression ran past its time on it (the worker is ended). */
  search(text: string): Promise<{ matches: LineMatch[]; slow: boolean }> {
    const worker = this.ensure();
    const id = ++this.seq;
    return new Promise((resolve) => {
      const done = (result: { matches: LineMatch[]; slow: boolean }): void => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        worker.off('error', onError);
        resolve(result);
      };
      const onMessage = (msg: { id: number; matches: LineMatch[] }): void => {
        if (msg.id === id) done({ matches: msg.matches, slow: false });
      };
      const onError = (): void => {
        this.worker = null;
        done({ matches: [], slow: true });
      };
      const timer = setTimeout(() => {
        void worker.terminate();
        this.worker = null;
        done({ matches: [], slow: true });
      }, this.timeoutMs);
      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.postMessage({ id, text, pattern: this.pattern, flags: this.flags, max: MAX_MATCHES });
    });
  }

  dispose(): void {
    void this.worker?.terminate();
    this.worker = null;
  }
}
