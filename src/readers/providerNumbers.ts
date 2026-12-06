/** Epoch values at or above this magnitude are milliseconds; below, seconds. */
const EPOCH_MS_THRESHOLD = 1e12;

/** Provider-reported percentages clamp an over-limit value and reject negatives. */
export function coerceProviderPercent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(100, value);
}

export function epochMilliseconds(value: number): number {
  return value >= EPOCH_MS_THRESHOLD ? value : value * 1000;
}

export function epochSeconds(value: number): number {
  return value >= EPOCH_MS_THRESHOLD ? value / 1000 : value;
}
