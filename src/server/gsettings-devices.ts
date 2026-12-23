import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../constants.js";
import { isCredentialDigest } from "./credentials.js";
import { DEVICE_LIMIT, type DevicePersistence, type StoredDevice } from "./device-store.js";

export const DEVICE_SCHEMA_ID = `${SCHEMA_ID}.mobile-device`;
const DEVICE_BASE_PATH = "/org/gnome/shell/extensions/gnome-provider-limits/mobile-devices/";
export const DEVICE_KEYS = [
  "name",
  "platform",
  "app-version",
  "token-hash",
  "created-at",
  "last-seen-at",
] as const;
const ORDER = "mobile-device-order";

export class GSettingsDevices implements DevicePersistence {
  private readonly _schema: Gio.SettingsSchema;

  constructor(
    private readonly _settings: Gio.Settings,
    extensionPath: string,
  ) {
    const source = Gio.SettingsSchemaSource.new_from_directory(
      GLib.build_filenamev([extensionPath, "schemas"]),
      Gio.SettingsSchemaSource.get_default(),
      false,
    );
    const schema = source.lookup(DEVICE_SCHEMA_ID, false);
    if (!schema) throw new Error("Missing bundled Mobile Device schema");
    this._schema = schema;
  }

  ids(): string[] {
    return [
      ...new Set(this._settings.get_strv(ORDER).filter((id) => GLib.uuid_string_is_valid(id))),
    ].filter((id) => this.read(id) !== null);
  }

  maintainOrder(): () => void {
    const watches: Array<() => void> = [];
    const clear = () => {
      for (const stop of watches.splice(0)) stop();
    };
    const sync = () => {
      clear();
      const current = this._settings.get_strv(ORDER);
      const ids = this.ids();
      for (const id of ids) {
        const device = this._open(id);
        const signal = device.connect("changed::token-hash", sync);
        watches.push(() => device.disconnect(signal));
        device.get_string("token-hash");
      }
      if (current.length !== ids.length) this._settings.set_strv(ORDER, ids);
    };
    const orderSignal = this._settings.connect("changed::mobile-device-order", sync);
    const stop = () => {
      this._settings.disconnect(orderSignal);
      clear();
    };
    try {
      sync();
      return stop;
    } catch (error) {
      stop();
      throw error;
    }
  }

  read(id: string): StoredDevice | null {
    if (!GLib.uuid_string_is_valid(id)) return null;
    const device = this._open(id);
    const tokenHash = device.get_string("token-hash");
    if (!isCredentialDigest(tokenHash) || device.get_string("platform") !== "android") return null;
    return {
      id,
      tokenHash,
      deviceName: device.get_string("name"),
      platform: "android",
      appVersion: device.get_string("app-version"),
      createdAt: device.get_int64("created-at"),
      lastSeenAt: device.get_int64("last-seen-at"),
    };
  }

  insert(record: StoredDevice): boolean {
    const ids = this.ids();
    if (
      !GLib.uuid_string_is_valid(record.id) ||
      ids.includes(record.id) ||
      ids.length >= DEVICE_LIMIT
    ) {
      return false;
    }
    const device = this._open(record.id);
    device.delay();
    if (
      !device.set_string("name", record.deviceName) ||
      !device.set_string("platform", record.platform) ||
      !device.set_string("app-version", record.appVersion) ||
      !device.set_string("token-hash", record.tokenHash) ||
      !device.set_int64("created-at", record.createdAt) ||
      !device.set_int64("last-seen-at", record.lastSeenAt)
    ) {
      device.revert();
      return false;
    }
    device.apply();
    if (this._settings.set_strv(ORDER, [...ids, record.id])) return true;
    this._reset(device);
    return false;
  }

  watchLastSeen(id: string, onChange: (timestamp: number) => void): () => void {
    const device = this._open(id);
    const reportTime = () => onChange(device.get_int64("last-seen-at"));
    const signal = device.connect("changed::last-seen-at", reportTime);
    reportTime();
    return () => device.disconnect(signal);
  }

  updateLastSeen(id: string, now: number): void {
    if (!this.ids().includes(id)) return;
    this._open(id).set_int64("last-seen-at", now);
  }

  remove(ids: readonly string[]): boolean {
    const current = this.ids();
    const revoked = current.filter((id) => ids.includes(id));
    if (revoked.length === 0) return true;
    const devices = revoked.map((id) => this._open(id));
    if (devices.some((device) => DEVICE_KEYS.some((key) => !device.is_writable(key)))) return false;
    // Only Shell writes the shared order. Preferences invalidate individual records.
    for (const device of devices) this._reset(device);
    return true;
  }

  private _open(id: string): Gio.Settings {
    return new Gio.Settings({ settings_schema: this._schema, path: `${DEVICE_BASE_PATH}${id}/` });
  }

  private _reset(device: Gio.Settings): void {
    device.delay();
    for (const key of DEVICE_KEYS) device.reset(key);
    device.apply();
  }
}
