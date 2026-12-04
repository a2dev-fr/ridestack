// Where an exchange would send a message: RabbitMQ's matching rules for
// direct, topic, fanout and headers exchanges (design D7). Pure functions.
import type { BindingInfo } from '../../../shared/types';

export type ExchangeType = 'direct' | 'topic' | 'fanout' | 'headers';

export function exchangeTypeOf(detail: string | undefined): ExchangeType | null {
  const t = (detail ?? '').toLowerCase();
  return t === 'direct' || t === 'topic' || t === 'fanout' || t === 'headers' ? t : null;
}

/** A topic binding key against a routing key: * is exactly one word, # any number (even none). */
export function topicMatches(pattern: string, key: string): boolean {
  const p = pattern.split('.');
  const w = key === '' ? [] : key.split('.');
  const memo = new Map<string, boolean>();
  const go = (i: number, j: number): boolean => {
    const id = `${i},${j}`;
    const known = memo.get(id);
    if (known !== undefined) return known;
    let out: boolean;
    if (i === p.length) out = j === w.length;
    else if (p[i] === '#') {
      out = false;
      for (let n = j; n <= w.length && !out; n++) out = go(i + 1, n);
    } else if (j === w.length) out = false;
    else out = (p[i] === '*' || p[i] === w[j]) && go(i + 1, j + 1);
    memo.set(id, out);
    return out;
  };
  return go(0, 0);
}

/** A headers binding against the message's headers ("x-match": all or any, the x- keys left out unless asked). */
export function headersMatch(args: Record<string, string | number | boolean> | undefined, headers: Record<string, string>): boolean {
  const all = args ?? {};
  const mode = String(all['x-match'] ?? 'all').toLowerCase();
  const withX = mode.endsWith('-with-x');
  const wanted = Object.entries(all).filter(([k]) => k !== 'x-match' && (withX || !k.startsWith('x-')));
  if (wanted.length === 0) return mode.startsWith('all');
  const ok = ([k, v]: [string, string | number | boolean]): boolean => k in headers && headers[k] === String(v);
  return mode.startsWith('any') ? wanted.some(ok) : wanted.every(ok);
}

/** Whether one binding takes the message. */
export function bindingTakes(type: ExchangeType, b: BindingInfo, key: string, headers: Record<string, string>): boolean {
  switch (type) {
    case 'fanout':
      return true;
    case 'direct':
      return b.routingKey === key;
    case 'topic':
      return topicMatches(b.routingKey, key);
    case 'headers':
      return headersMatch(b.arguments, headers);
  }
}

/** A topic binding that missed only because * means one word: what would have caught it. */
export function nearMiss(type: ExchangeType, bindings: BindingInfo[], key: string): string | null {
  if (type !== 'topic' || !key) return null;
  for (const b of bindings) {
    if (b.routingKey.includes('*') && !topicMatches(b.routingKey, key)) {
      const wider = b.routingKey.split('*').join('#');
      if (topicMatches(wider, key)) {
        return `${b.routingKey} doesn’t take ${key}: * stands for exactly one word. A binding ${wider} would.`;
      }
    }
  }
  return null;
}

/** "a=1, b=x" or "a=1\nb=x" as headers. */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(/[,\n]/)) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
