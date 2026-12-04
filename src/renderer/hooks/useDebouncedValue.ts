import { useEffect, useState } from 'react';

/**
 * `value`, once it has stopped changing for `delayMs`. A delay of 0 passes it
 * through as is. For search boxes whose filtering is too heavy to redo on
 * every keystroke.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (delayMs <= 0) return;
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return delayMs <= 0 ? value : settled;
}
