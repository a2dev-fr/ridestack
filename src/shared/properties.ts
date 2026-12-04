// Application property typing shared by main and renderer. Keep this file
// free of Node/Electron imports.
import type { PropertyType } from './types';

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/**
 * Best guess of a property's AMQP type from its JavaScript value. AMQP int,
 * long, uint… all arrive as plain numbers, so integers are taken as `int`
 * (the usual .NET type) when they fit, `long` otherwise.
 */
export function inferPropertyType(value: unknown): PropertyType | undefined {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') {
    // NaN/Infinity can't be typed by hand; they go out as received.
    if (!Number.isFinite(value)) return undefined;
    if (!Number.isInteger(value)) return 'double';
    return value >= INT32_MIN && value <= INT32_MAX ? 'int' : 'long';
  }
  if (value instanceof Date) return 'datetime';
  return undefined;
}

/**
 * Checks a value against a type and returns it in its canonical form (numbers
 * for int/long/double, an ISO string for datetime). Throws with a message
 * naming the property when the value doesn't fit.
 */
export function coercePropertyValue(key: string, value: unknown, type: PropertyType): unknown {
  const fail = (what: string): never => {
    throw new Error(`Property "${key}" must be ${what}.`);
  };
  const num = (): number => {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!Number.isFinite(n)) fail('a number');
    return n;
  };
  switch (type) {
    case 'null':
      return null;
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 'false') return value === 'true';
      return fail('true or false');
    case 'string':
      return typeof value === 'string' ? value : String(value);
    case 'int': {
      const n = num();
      if (!Number.isInteger(n) || n < INT32_MIN || n > INT32_MAX) fail('a whole number between -2147483648 and 2147483647');
      return n;
    }
    case 'long': {
      const n = num();
      if (!Number.isSafeInteger(n)) fail('a whole number between -9007199254740991 and 9007199254740991');
      return n;
    }
    case 'double':
      return num();
    case 'datetime': {
      const ms =
        value instanceof Date ? value.getTime() : typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
      if (Number.isNaN(ms)) fail('a date and time, e.g. 2026-10-26T09:30:00Z');
      return new Date(ms).toISOString();
    }
  }
}
