import type { ApiErrorCode, ErrorResponse, HealthResponse } from "./api-contract.js";

const MAX_PATH_LENGTH = 1_024;
const DETAIL_PREFIX = "/api/v1/monitors/";

export function isRemoteMonitorId(id: string): boolean {
  return id.length <= MAX_PATH_LENGTH - DETAIL_PREFIX.length && /^[A-Za-z0-9_-]+$/.test(id);
}

export type ProtectedRoute =
  | { readonly path: "/api/v1/monitors/{id}"; readonly id: string }
  | { readonly path: "/api/v1/info" | "/api/v1/monitors" | "/api/v1/usage" };

export type ApiRoute =
  | ProtectedRoute
  | { readonly path: "/api/v1/health" }
  | { readonly path: "/api/v1/pair" };

export interface ApiResponse {
  readonly status: number;
  readonly body: object | null;
  readonly headers?: Readonly<Record<string, string>>;
}

export function matchRoute(path: string): ApiRoute | null {
  if (path.length > MAX_PATH_LENGTH) return null;
  switch (path) {
    case "/api/v1/health":
    case "/api/v1/pair":
      return { path };
    case "/api/v1/info":
    case "/api/v1/monitors":
    case "/api/v1/usage":
      return { path };
    default: {
      if (!path.startsWith(DETAIL_PREFIX)) return null;
      const id = path.slice(DETAIL_PREFIX.length);
      return isRemoteMonitorId(id) ? { path: "/api/v1/monitors/{id}", id } : null;
    }
  }
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  headers?: ApiResponse["headers"],
): ApiResponse {
  const body: ErrorResponse = { error: { code, message } };
  return headers ? { status, body, headers } : { status, body };
}

export function handleRoute(route: ApiRoute): ApiResponse {
  if (route.path === "/api/v1/health") {
    const health: HealthResponse = { apiVersion: 1, status: "ok" };
    return { status: 200, body: health };
  }
  if (route.path === "/api/v1/pair")
    return apiError(403, "pairing_disabled", "Pairing is disabled.");
  return unauthorizedResponse();
}

export function unauthorizedResponse(): ApiResponse {
  return apiError(401, "unauthorized", "Missing or invalid device token.", {
    "WWW-Authenticate": "Bearer",
  });
}
