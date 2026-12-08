/** Epoch values at or above this magnitude are milliseconds; below, seconds. */
const EPOCH_MS_THRESHOLD = 1e12;

export function epochMilliseconds(value: number, threshold = EPOCH_MS_THRESHOLD): number {
  return value >= threshold ? value : value * 1000;
}

export function capProviderPercent(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(100, value)
    : null;
}
