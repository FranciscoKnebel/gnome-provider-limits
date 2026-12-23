import type Gio from "gi://Gio";
import GLib from "gi://GLib";

import { logWarn } from "../helpers/log.js";
import { credentialCrypto } from "./gjs-credentials.js";
import { ensureServerId, GSettingsPairingHandoff } from "./mobile-settings.js";
import { PairingCode } from "./pairing.js";
import { RemoteApiServer, type ListenerStatus } from "./server.js";

const LISTENER_KEYS = ["mobile-server-enabled", "mobile-bind", "mobile-port"] as const;

export class RemoteApiController {
  private readonly _signalIds: number[] = [];
  private readonly _pairing: PairingCode;
  private _expirySource: number | null = null;

  constructor(
    private readonly _settings: Gio.Settings,
    private readonly _server = new RemoteApiServer(),
  ) {
    this._pairing = new PairingCode(new GSettingsPairingHandoff(_settings), credentialCrypto);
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
    this._server.stop();
    this._cancelExpiry();
    this._pairing.clear();
    this._setStatus("stopped");
  }

  consumePairingCode(code: string, now = Date.now()): boolean {
    return this._server.port !== null && this._pairing.consume(code, now);
  }

  private _restart(): void {
    const wasListening = this._server.port !== null;
    this._server.stop();
    this._cancelExpiry();
    if (wasListening) this._pairing.clear();

    const enabled = this._settings.get_boolean("mobile-server-enabled");
    const bind = this._settings.get_string("mobile-bind");
    const port = this._settings.get_int("mobile-port");
    if (!enabled) {
      this._pairing.clear();
      this._setStatus("stopped");
      return;
    }

    let status: ListenerStatus = "bind-failed";
    try {
      if (ensureServerId(this._settings)) status = this._server.start(bind, port);
    } catch {
      this._server.stop();
    }
    this._setStatus(status);
    if (status !== "listening") {
      this._pairing.clear();
      const reason =
        status === "port-in-use" ? "port is already in use" : "listener could not start";
      logWarn(`Mobile server on port ${port}: ${reason}. Check the Mobile settings.`);
      return;
    }
    this._updatePairing();
  }

  private _setStatus(status: ListenerStatus): void {
    if (status === "stopped") this._settings.reset("mobile-server-status");
    else this._settings.set_string("mobile-server-status", status);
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
