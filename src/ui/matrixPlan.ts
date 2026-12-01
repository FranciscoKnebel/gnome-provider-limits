import { clampFillRatio } from "./fieldRows.js";

const FILLED_SEGMENT = "▰";
const EMPTY_SEGMENT = "▱";

/** Text micro-bar for a 0..1 usage ratio; the only segmented-bar formatter. */
export function formatSegmentedBar(ratio: number, segments = 8): string {
  const count = Math.max(1, Math.trunc(segments));
  const clamped = clampFillRatio(ratio);
  const filled = Math.round(clamped * count);
  return `${FILLED_SEGMENT.repeat(filled)}${EMPTY_SEGMENT.repeat(count - filled)}`;
}

export function resolveProviderExpanded<K extends string>(
  key: K,
  defaultExpanded: boolean,
  overrides: ReadonlyMap<K, boolean>,
): boolean {
  const explicit = overrides.get(key);
  if (explicit !== undefined) return explicit;
  return defaultExpanded;
}

export function areAllProvidersExpanded<K extends string>(
  keys: readonly K[],
  defaultExpanded: boolean,
  overrides: ReadonlyMap<K, boolean>,
): boolean {
  if (keys.length === 0) return false;
  return keys.every((key) => resolveProviderExpanded(key, defaultExpanded, overrides));
}

export function toggleAllProvidersExpanded<K extends string>(
  keys: readonly K[],
  defaultExpanded: boolean,
  overrides: ReadonlyMap<K, boolean>,
): Map<K, boolean> {
  const nextExpanded = !areAllProvidersExpanded(keys, defaultExpanded, overrides);
  const next = new Map<K, boolean>(overrides);
  for (const key of keys) {
    next.set(key, nextExpanded);
  }
  return next;
}
