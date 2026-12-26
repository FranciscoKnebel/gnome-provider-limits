import type Gio from "gi://Gio";
import GLib from "gi://GLib";

import { logWarn } from "../helpers/log.js";
import { RemoteApiAuth } from "./auth.js";
import { DeviceStore } from "./device-store.js";
import { serveSnapshot } from "./endpoints.js";
import { credentialCrypto } from "./gjs-credentials.js";
import { GSettingsDevices } from "./gsettings-devices.js";
import { ensureServerId, GSettingsPairingHandoff } from "./mobile-settings.js";
import { PairingCode } from "./pairing.js";
import { apiError, handleRoute, type ApiResponse } from "./router.js";
import { RemoteApiServer, type ApiRequest, type ListenerStatus } from "./server.js";
import type { SnapshotSource } from "./snapshot.js";

const LISTENER_KEYS = ["mobile-server-enabled", "mobile-bind", "mobile-port"] as const;

type Listener = Pick<RemoteApiServer, "port" | "start" | "stop">;
type MakeListener = (
  handle: (request: ApiRequest) => ApiResponse,
  beforePair: (address: string | null) => ApiResponse | null,
) => Listener;

interface SnapshotProvider {
  readonly extensionVersion: string;
  readSnapshot(now: number): SnapshotSource | null;
}

export class RemoteApiController {
  private readonly _signalIds: number[] = [];
  private readonly _pairing: PairingCode;
  private readonly _server: Listener;
  private _stopOrder: (() => void) | null = null;
  private _expirySource: number | null = null;
  private _running: { auth: RemoteApiAuth; startedAt: number } | null = null;

  constructor(
    private readonly _settings: Gio.Settings,
    private readonly _extensionPath: string,
    private readonly _snapshotProvider: SnapshotProvider,
    makeListener: MakeListener = (handle, beforePair) =>
      new RemoteApiServer(handle, undefined, beforePair),
  ) {
    this._pairing = new PairingCode(new GSettingsPairingHandoff(_settings), credentialCrypto);
    this._server = makeListener(
      (request) => this._handleRequest(request),
      (address) =>
        this._running?.auth.startPairingAttempt(address, GLib.get_monotonic_time() / 1000) ?? null,
    );
  }

  start(): void {
    if (this._signalIds.length > 0) return;
    for (const key of LISTENER_KEYS) {
      this._signalIds.push(this._settings.connect(`changed::${key}`, () => this._restart()));
    }
    this._signalIds.push(
      this._settings.connect("changed::mobile-pairing-code", () => this._updatePairing()),
    );
    this._restart();
  }

  destroy(): void {
    for (const id of this._signalIds.splice(0)) this._settings.disconnect(id);
    this._stopListener();
    this._cancelExpiry();
    this._pairing.clear();
    this._settings.reset("mobile-server-status");
  }

  private _handleRequest(request: ApiRequest): ApiResponse {
    const { route, body, headers, remoteAddress } = request;
    const running = this._running;
    if (!running || route.path === "/api/v1/health") return handleRoute(route);
    const { auth, startedAt } = running;
    const now = Date.now();
    if (route.path === "/api/v1/pair") {
      const [contentType] = headers.get_content_type();
      const bytes =
        contentType?.toLowerCase() === "application/json"
          ? (body?.flatten().get_data() ?? null)
          : null;
      return auth.pair(
        bytes,
        this._settings.get_string("mobile-server-id"),
        GLib.get_host_name(),
        now,
      );
    }
    const refusal = auth.authenticate(
      headers.get_list("Authorization"),
      remoteAddress,
      now,
      GLib.get_monotonic_time() / 1000,
    );
    if (refusal) return refusal;
    const snapshot = this._snapshotProvider.readSnapshot(now);
    return snapshot
      ? serveSnapshot(route, snapshot, this._snapshotProvider.extensionVersion, startedAt)
      : apiError(500, "internal_error", "Internal server error.");
  }

  private _stopListener(): void {
    this._stopOrder?.();
    this._stopOrder = null;
    this._server.stop();
    this._running = null;
  }

  private _restart(): void {
    const wasListening = this._server.port !== null;
    this._stopListener();
    this._cancelExpiry();
    if (wasListening) this._pairing.clear();

    const enabled = this._settings.get_boolean("mobile-server-enabled");
    const bind = this._settings.get_string("mobile-bind");
    const port = this._settings.get_int("mobile-port");
    if (!enabled) {
      this._pairing.clear();
      this._settings.reset("mobile-server-status");
      return;
    }

    let status: ListenerStatus = "bind-failed";
    try {
      if (ensureServerId(this._settings)) {
        const persistence = new GSettingsDevices(this._settings, this._extensionPath);
        const devices = new DeviceStore(persistence, credentialCrypto, () =>
          GLib.uuid_string_random(),
        );
        const auth = new RemoteApiAuth(devices, this._pairing);
        status = this._server.start(bind, port);
        if (status === "listening") {
          this._stopOrder = persistence.maintainOrder();
          this._running = { auth, startedAt: Date.now() };
        }
      }
    } catch {
      status = "bind-failed";
      this._stopListener();
    }
    if (!this._settings.set_string("mobile-server-status", status)) {
      this._stopListener();
      this._pairing.clear();
      this._settings.reset("mobile-server-status");
      logWarn("Mobile server stopped because its status could not be saved.");
      return;
    }
    if (status !== "listening") {
      this._pairing.clear();
      const reason =
        status === "port-in-use" ? "port is already in use" : "listener could not start";
      logWarn(`Mobile server on port ${port}: ${reason}. Check the Mobile settings.`);
      return;
    }
    this._updatePairing();
  }

  private _updatePairing(): void {
    this._cancelExpiry();
    if (this._server.port === null) {
      this._pairing.clear();
      return;
    }
    const now = Date.now();
    const expiry = this._pairing.reload(now);
    if (expiry === null) return;
    this._expirySource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, expiry - now, () => {
      this._expirySource = null;
      this._pairing.expire(Math.max(Date.now(), expiry));
      return GLib.SOURCE_REMOVE;
    });
  }

  private _cancelExpiry(): void {
    if (this._expirySource === null) return;
    GLib.Source.remove(this._expirySource);
    this._expirySource = null;
  }
}
