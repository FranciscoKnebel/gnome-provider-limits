import { asMonitorId } from "../helpers/monitor-identity.js";
import { apiError, type ApiResponse, type ProtectedRoute } from "./router.js";
import {
  snapshotInfo,
  snapshotMonitor,
  snapshotMonitors,
  type SnapshotSource,
} from "./snapshot.js";

export function serveSnapshot(
  route: ProtectedRoute,
  source: SnapshotSource,
  extensionVersion: string,
  startedAt: number,
): ApiResponse {
  if (route.path === "/api/v1/info") {
    return { status: 200, body: snapshotInfo(source, extensionVersion, startedAt) };
  }
  if (route.path === "/api/v1/monitors/{id}") {
    const snapshot = snapshotMonitor(source, asMonitorId(route.id));
    return snapshot ? { status: 200, body: snapshot } : apiError(404, "not_found", "Not found.");
  }
  return { status: 200, body: snapshotMonitors(source) };
}
