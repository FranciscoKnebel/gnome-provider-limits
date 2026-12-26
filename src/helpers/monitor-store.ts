import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { providerRecord, type ProviderName } from "../constants.js";
import { logWarn } from "./log.js";
import {
  MONITOR_KEYS,
  asMonitorId,
  isValidMonitorId,
  MONITOR_SCHEMA_ID,
  SETTINGS_VERSION,
  type LegacyProviderValues,
  type MonitorConfig,
  type MonitorId,
  type MonitorValues,
  monitorPath,
  uniqueValidMonitorIds,
} from "./monitor-identity.js";
import { legacyToMonitorValues, migrationSeeds } from "./monitor-source.js";
import { isProviderName } from "./provider-settings.js";
import { reorderValue } from "./reorder.js";

export type MonitorChangeHandler = (id: MonitorId, key: string) => void;

function readValues(settings: Gio.Settings): MonitorValues | null {
  const provider = settings.get_string("provider");
  if (!isProviderName(provider)) return null;
  const visibility = settings.get_string("visibility");
  if (visibility !== "both" && visibility !== "panel-only") return null;
  return {
    provider,
    enabled: settings.get_boolean("enabled"),
    visibility,
    mobileVisible: settings.get_boolean("mobile-visible"),
    displayName: settings.get_string("display-name"),
    shortDisplayName: settings.get_string("display-name-short"),
    authPath: settings.get_string("auth-path"),
    cliPath: settings.get_string("cli-path"),
    stateDir: settings.get_string("state-dir"),
    statusFields: settings.get_strv("status-fields"),
    panelFields: settings.get_strv("panel-fields"),
  };
}

/** Owns the relocatable GSettings instances and the single ordered monitor list. */
export class MonitorStore {
  private readonly _settings: Gio.Settings;
  private readonly _monitorSchema: Gio.SettingsSchema;
  private readonly _instances = new Map<MonitorId, Gio.Settings>();
  private readonly _signalIds = new Map<MonitorId, number[]>();
  private _handler: MonitorChangeHandler | null = null;

  constructor(settings: Gio.Settings, extensionPath: string) {
    this._settings = settings;
    const source = Gio.SettingsSchemaSource.new_from_directory(
      GLib.build_filenamev([extensionPath, "schemas"]),
      Gio.SettingsSchemaSource.get_default(),
      false,
    );
    const schema = source.lookup(MONITOR_SCHEMA_ID, false);
    if (!schema) throw new Error(`Missing bundled schema: ${MONITOR_SCHEMA_ID}`);
    this._monitorSchema = schema;
  }

  migrate(): void {
    if (this._settings.get_int("settings-version") >= SETTINGS_VERSION) {
      this.normalizeOrder();
      return;
    }

    const legacy = providerRecord((provider) => this._readLegacy(provider));
    const seeds = migrationSeeds(legacy, this._settings.get_strv("providers-order"));

    if (
      !seeds.every(([id, values]) => this._writeValues(id, values)) ||
      !this._updateOrder(() => seeds.map(([id]) => id)) ||
      !this._settings.set_int("settings-version", SETTINGS_VERSION)
    ) {
      throw new Error("Failed to migrate Monitor settings");
    }
  }

  normalizeOrder(): void {
    this._updateOrder((ids) => ids);
  }

  private _readOrder(): { stored: string[]; ids: MonitorId[] } {
    const stored = this._settings.get_strv("monitor-order");
    return { stored, ids: uniqueValidMonitorIds(stored) };
  }

  private _updateOrder(change: (ids: MonitorId[]) => string[] | null): boolean {
    const { stored, ids } = this._readOrder();
    const next = change(ids);
    if (!next) return false;
    if (next.length === stored.length && next.every((id, i) => id === stored[i])) return true;
    if (this._settings.set_strv("monitor-order", next)) return true;
    logWarn("Failed to save Monitor order.");
    return false;
  }

  /** Pure read: never repairs persisted state as a side effect. */
  list(): MonitorConfig[] {
    const configs: MonitorConfig[] = [];
    for (const id of this._readOrder().ids) {
      const config = this._read(id);
      if (config) configs.push(config);
    }
    return configs;
  }

  get(id: MonitorId): MonitorConfig | null {
    return this._readOrder().ids.includes(id) ? this._read(id) : null;
  }

  private _read(id: MonitorId): MonitorConfig | null {
    const values = readValues(this._open(id));
    return values ? { id, ...values } : null;
  }

  settingsFor(id: MonitorId): Gio.Settings {
    return this._open(id);
  }

  add(provider: ProviderName): MonitorId | null {
    const id = asMonitorId(GLib.uuid_string_random());
    const values = legacyToMonitorValues(provider, this._readLegacy(provider));
    if (!this._writeValues(id, { ...values, enabled: true, visibility: "both" })) {
      logWarn("Failed to save new Monitor settings.");
      return null;
    }
    if (this._updateOrder((ids) => [...ids, id])) return id;
    this._reset(id);
    return null;
  }

  move(source: string, target: MonitorId): boolean {
    return this._updateOrder((ids) => reorderValue(ids, source, target));
  }

  remove(id: MonitorId): void {
    if (!isValidMonitorId(id)) return;
    if (
      this._updateOrder((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : null))
    ) {
      this._reset(id);
    }
  }

  private _reset(id: MonitorId): void {
    this.unwatch(id);
    const instance = this._open(id);
    for (const key of MONITOR_KEYS) instance.reset(key);
    this._instances.delete(id);
  }

  onChange(handler: MonitorChangeHandler | null): void {
    this._handler = handler;
  }

  watch(id: MonitorId): void {
    if (this._signalIds.has(id)) return;
    const settings = this._open(id);
    const ids = MONITOR_KEYS.map((key) =>
      settings.connect(`changed::${key}`, () => this._handler?.(id, key)),
    );
    this._signalIds.set(id, ids);
  }

  unwatch(id: MonitorId): void {
    const ids = this._signalIds.get(id);
    if (!ids) return;
    const settings = this._open(id);
    for (const signalId of ids) settings.disconnect(signalId);
    this._signalIds.delete(id);
  }

  release(id: MonitorId): void {
    this.unwatch(id);
    this._instances.delete(id);
  }

  destroy(): void {
    this._handler = null;
    for (const id of this._signalIds.keys()) this.unwatch(id);
    this._instances.clear();
  }

  private _createSettings(id: MonitorId): Gio.Settings {
    return new Gio.Settings({ settings_schema: this._monitorSchema, path: monitorPath(id) });
  }

  private _writeValues(id: MonitorId, values: MonitorValues): boolean {
    // delay() is permanent on a Settings instance and accepts writes to locked keys.
    const settings = this._createSettings(id);
    if (!MONITOR_KEYS.every((key) => settings.is_writable(key))) return false;
    settings.delay();
    if (
      !settings.set_string("provider", values.provider) ||
      !settings.set_boolean("enabled", values.enabled) ||
      !settings.set_string("visibility", values.visibility) ||
      !settings.set_boolean("mobile-visible", values.mobileVisible) ||
      !settings.set_string("display-name", values.displayName) ||
      !settings.set_string("display-name-short", values.shortDisplayName) ||
      !settings.set_string("auth-path", values.authPath) ||
      !settings.set_string("cli-path", values.cliPath) ||
      !settings.set_string("state-dir", values.stateDir) ||
      !settings.set_strv("status-fields", [...values.statusFields]) ||
      !settings.set_strv("panel-fields", [...values.panelFields])
    ) {
      settings.revert();
      return false;
    }
    settings.apply();
    return true;
  }

  private _open(id: MonitorId): Gio.Settings {
    let settings = this._instances.get(id);
    if (!settings) {
      settings = this._createSettings(id);
      this._instances.set(id, settings);
    }
    return settings;
  }

  private _readLegacy(provider: ProviderName): LegacyProviderValues {
    return {
      enabled: this._settings.get_boolean(`${provider}-enabled`),
      displayName: this._settings.get_string(`${provider}-display-name`),
      shortDisplayName: this._settings.get_string(`${provider}-display-name-short`),
      cliPath: this._settings.get_string(`${provider}-cli-path`),
      statusFields: this._settings.get_strv(`${provider}-status-fields`),
      panelFields: this._settings.get_strv(`${provider}-panel-fields`),
    };
  }
}
