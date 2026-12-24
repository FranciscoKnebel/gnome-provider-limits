import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

import { logDebug } from "../helpers/log.js";
import { revalidateGet } from "./etag.js";
import { apiError, handleRoute, matchRoute, type ApiResponse, type ApiRoute } from "./router.js";

const PAIR_BODY_LIMIT = 4096;
const REQUEST_TIMEOUT_MS = 5_000;
const CONNECTION_LIMIT = 32;
const LOG_METHODS = new Set(["GET", "POST", "OPTIONS", "HEAD", "PUT", "DELETE", "PATCH"]);
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

export interface ApiRequest {
  readonly route: ApiRoute;
  readonly headers: Soup.MessageHeaders;
  readonly remoteAddress: string | null;
  readonly body: Soup.MessageBody | null;
}

function remoteAddress(message: Soup.ServerMessage): string | null {
  const remote = message.get_remote_address();
  return remote instanceof Gio.InetSocketAddress ? remote.get_address().to_string() : null;
}

function closeConnection(message: Soup.ServerMessage): void {
  try {
    message.get_socket()?.shutdown(true, true);
  } catch {
    logDebug("Mobile request connection already closed");
  }
}

interface RequestState {
  readonly timeoutId: number;
  readonly startedAt: number;
  path: ApiRoute["path"] | "unmatched";
  method: string;
  status?: number;
}

export type ListenerStatus = "stopped" | "listening" | "port-in-use" | "bind-failed";

export class RemoteApiServer {
  private _server: Soup.Server | null = null;
  private _port: number | null = null;
  private readonly _requests = new Map<Soup.ServerMessage, RequestState>();

  constructor(
    private readonly _handle: (request: ApiRequest) => ApiResponse = ({ route }) =>
      handleRoute(route),
    private readonly _timeoutMs = REQUEST_TIMEOUT_MS,
    private readonly _beforePair?: (address: string | null) => ApiResponse | null,
    private readonly _connectionLimit = CONNECTION_LIMIT,
  ) {}

  get port(): number | null {
    return this._port;
  }

  start(bind: string, port: number): ListenerStatus {
    this.stop();
    if (
      (bind !== "loopback" && bind !== "lan") ||
      !Number.isInteger(port) ||
      port < 0 ||
      port > 65535
    ) {
      return "bind-failed";
    }
    const server = new Soup.Server({ raw_paths: true });
    server.connect("request-started", (_server, message) => this._track(message));
    server.connect("request-finished", (_server, message) => this._finish(message));
    server.connect("request-aborted", (_server, message) => this._finish(message));
    server.add_early_handler(null, (_server, message, path) => {
      this._earlyResponse(message, path);
    });
    server.add_handler(null, (_server, message, path) => this._handleBody(message, path));
    server.add_handler("*", (_server, message) => this._earlyResponse(message, "*"));

    try {
      const options = Soup.ServerListenOptions.IPV4_ONLY;
      const listening =
        bind === "loopback" ? server.listen_local(port, options) : server.listen_all(port, options);
      if (!listening) return "bind-failed";
      const assignedPort = server.get_uris()[0]?.get_port();
      if (!assignedPort) {
        server.disconnect();
        return "bind-failed";
      }
      this._port = assignedPort;
      this._server = server;
      return "listening";
    } catch (error: unknown) {
      server.disconnect();
      if (
        error instanceof GLib.Error &&
        error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.ADDRESS_IN_USE)
      ) {
        return "port-in-use";
      }
      return "bind-failed";
    }
  }

  stop(): void {
    const server = this._server;
    this._server = null;
    this._port = null;
    server?.disconnect();
    for (const message of this._requests.keys()) this._close(message);
  }

  private _track(message: Soup.ServerMessage): void {
    if (this._requests.size >= this._connectionLimit) {
      closeConnection(message);
      return;
    }
    const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeoutMs, () => {
      this._close(message, true);
      return GLib.SOURCE_REMOVE;
    });
    this._requests.set(message, {
      timeoutId,
      startedAt: GLib.get_monotonic_time(),
      path: "unmatched",
      method: "other",
    });
  }

  private _finish(message: Soup.ServerMessage): void {
    const state = this._requests.get(message);
    if (!state) return;
    this._requests.delete(message);
    GLib.Source.remove(state.timeoutId);
    this._log(state, state.status ?? message.get_status());
  }

  private _close(message: Soup.ServerMessage, timedOut = false): void {
    const state = this._requests.get(message);
    if (!state) return;
    this._requests.delete(message);
    if (!timedOut) GLib.Source.remove(state.timeoutId);
    this._log(state, timedOut ? 408 : (state.status ?? message.get_status()));
    closeConnection(message);
  }

  private _log(state: RequestState, status: number): void {
    const duration = Math.round((GLib.get_monotonic_time() - state.startedAt) / 1000);
    logDebug(`Mobile request ${state.method} ${state.path} ${status} ${duration}ms`);
  }

  private _earlyResponse(message: Soup.ServerMessage, path: string): void {
    const method = message.get_method();
    const route = matchRoute(path);
    const state = this._requests.get(message);
    if (!state) return;
    state.path = route?.path ?? "unmatched";
    state.method = LOG_METHODS.has(method) ? method : "other";
    const headers = message.get_request_headers();
    const body = message.get_request_body();
    body.set_accumulate(false);
    if (headers.get_one("Origin") !== null) {
      this._send(
        message,
        apiError(403, "forbidden_origin", "Requests with an Origin header are forbidden."),
      );
      return;
    }
    if (!route) {
      this._send(message, apiError(404, "not_found", "Not found."));
      return;
    }
    const allow = route.path === "/api/v1/pair" ? "POST" : "GET";
    if (method !== allow) {
      this._send(
        message,
        apiError(405, "method_not_allowed", "Method not allowed.", { Allow: allow }),
      );
      return;
    }
    if (route.path !== "/api/v1/pair") {
      this._dispatch(message, route, null);
      return;
    }

    const refusal = this._beforePair?.(remoteAddress(message));
    if (refusal) {
      this._send(message, refusal);
      return;
    }
    if (headers.get_content_length() > PAIR_BODY_LIMIT) {
      this._send(
        message,
        apiError(413, "invalid_pairing_code", "Invalid pairing code or request."),
      );
    } else if (
      headers.get_encoding() !== Soup.Encoding.CONTENT_LENGTH ||
      headers.get_content_length() === 0
    ) {
      this._send(
        message,
        apiError(400, "invalid_pairing_code", "Invalid pairing code or request."),
      );
    } else {
      body.set_accumulate(true);
    }
  }

  private _handleBody(message: Soup.ServerMessage, path: string): void {
    if (!this._requests.has(message)) return;
    const route = matchRoute(path);
    if (route?.path === "/api/v1/pair" && message.get_method() === "POST") {
      this._dispatch(message, route, message.get_request_body());
    }
  }

  private _dispatch(
    message: Soup.ServerMessage,
    route: ApiRoute,
    body: Soup.MessageBody | null,
  ): void {
    try {
      const headers = message.get_request_headers();
      const response = this._handle({
        route,
        body,
        headers,
        remoteAddress: remoteAddress(message),
      });
      this._send(
        message,
        route.path === "/api/v1/pair"
          ? response
          : revalidateGet(response, headers.get_list("If-None-Match")),
      );
    } catch {
      this._send(message, apiError(500, "internal_error", "Internal server error."));
    }
  }

  private _send(message: Soup.ServerMessage, response: ApiResponse): void {
    const state = this._requests.get(message);
    if (state) state.status = response.status;
    const headers = message.get_response_headers();
    headers.replace("Cache-Control", "no-store");
    headers.replace("X-Content-Type-Options", "nosniff");
    headers.replace("Connection", "close");
    for (const [name, value] of Object.entries(response.headers ?? {}))
      headers.replace(name, value);
    message.set_status(response.status, response.status === 429 ? "Too Many Requests" : null);
    if (response.body === null) return;
    message.set_response(
      JSON_CONTENT_TYPE,
      Soup.MemoryUse.COPY,
      new TextEncoder().encode(JSON.stringify(response.body)),
    );
  }
}
