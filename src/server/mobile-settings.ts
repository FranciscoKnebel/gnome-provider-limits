import Gio from "gi://Gio";
import GLib from "gi://GLib";

import type { PairingHandoff, PairingSettings } from "./pairing.js";

export const PAIRING_KEYS = [
  "mobile-pairing-code",
  "mobile-pairing-expires-at",
  "mobile-pairing-address",
] as const;

export function ensureServerId(settings: Gio.Settings): string | null {
  if (!settings.get_boolean("mobile-server-enabled")) return null;
  const existing = settings.get_string("mobile-server-id");
  if (existing) return existing;
  const id = GLib.uuid_string_random();
  return settings.set_string("mobile-server-id", id) ? id : null;
}

export class GSettingsPairingHandoff implements PairingSettings {
  constructor(private readonly _settings: Gio.Settings) {}

  read(): PairingHandoff {
    return {
      code: this._settings.get_string("mobile-pairing-code"),
      expiresAt: this._settings.get_int64("mobile-pairing-expires-at"),
      address: this._settings.get_string("mobile-pairing-address"),
    };
  }

  write(handoff: PairingHandoff): boolean {
    if (!this._settings.get_boolean("mobile-server-enabled")) return false;
    const pending = this._beginWrite();
    if (!pending) return false;
    if (
      !pending.set_string("mobile-pairing-code", handoff.code) ||
      !pending.set_int64("mobile-pairing-expires-at", handoff.expiresAt) ||
      !pending.set_string("mobile-pairing-address", handoff.address)
    ) {
      pending.revert();
      return false;
    }
    pending.apply();
    return true;
  }

  clear(): boolean {
    const { code, expiresAt, address } = this.read();
    if (!code && !expiresAt && !address) return true;
    const pending = this._beginWrite();
    if (!pending) return false;
    for (const key of PAIRING_KEYS) pending.reset(key);
    pending.apply();
    return true;
  }

  private _beginWrite(): Gio.Settings | null {
    if (!PAIRING_KEYS.every((key) => this._settings.is_writable(key))) return null;
    const pending = new Gio.Settings({ settings_schema: this._settings.settings_schema });
    pending.delay();
    return pending;
  }
}
