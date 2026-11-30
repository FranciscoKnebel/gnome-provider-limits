import type { MonitorId } from "../helpers/monitor-identity.js";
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

export function resolveMonitorExpanded(
  id: MonitorId,
  defaultExpanded: boolean,
  overrides: ReadonlyMap<MonitorId, boolean>,
): boolean {
  const explicit = overrides.get(id);
  if (explicit !== undefined) return explicit;
  return defaultExpanded;
}

export function areAllMonitorsExpanded(
  ids: readonly MonitorId[],
  defaultExpanded: boolean,
  overrides: ReadonlyMap<MonitorId, boolean>,
): boolean {
  if (ids.length === 0) return false;
  return ids.every((id) => resolveMonitorExpanded(id, defaultExpanded, overrides));
}

export function toggleAllMonitorsExpanded(
  ids: readonly MonitorId[],
  defaultExpanded: boolean,
  overrides: ReadonlyMap<MonitorId, boolean>,
): Map<MonitorId, boolean> {
  const nextExpanded = !areAllMonitorsExpanded(ids, defaultExpanded, overrides);
  const next = new Map<MonitorId, boolean>(overrides);
  for (const id of ids) {
    next.set(id, nextExpanded);
  }
  return next;
}
