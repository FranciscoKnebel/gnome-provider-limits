/** Epoch values at or above this magnitude are milliseconds; below, seconds. */
const EPOCH_MS_THRESHOLD = 1e12;

export function epochMilliseconds(value: number, threshold = EPOCH_MS_THRESHOLD): number {
  return value >= threshold ? value : value * 1000;
}
