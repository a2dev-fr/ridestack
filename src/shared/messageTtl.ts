/** Parse the optional compose/file TTL, in seconds, without silently dropping invalid input. */
export function parseTimeToLiveSeconds(value: string): { timeToLive?: number; error?: string } {
  if (!value.trim()) return {};
  const seconds = Number(value);
  const milliseconds = seconds * 1000;
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return { error: 'Time to Live must be a positive number of seconds, or left empty for the default.' };
  }
  return { timeToLive: milliseconds };
}
