import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { providerRecord, type ProviderName } from "../constants.js";
import {
  MONITOR_SCHEMA_ID,
  SETTINGS_VERSION,
  asMonitorId,
  defaultValuesFor,
  isValidMonitorId,
  migrationSeeds,
  monitorPath,
  type LegacyProviderValues,
  type MonitorConfig,
  type MonitorId,
  type MonitorValues,
} from "./monitors.js";
import { isProviderName } from "./provider-settings.js";

const MONITOR_KEYS = [
  "provider",
  "enabled",
  "visibility",
  "display-name",
  "display-name-short",
  "auth-path",
  "cli-path",
  "state-dir",
  "status-fields",
  "panel-fields",
] as const;

export type MonitorChangeHandler = (id: MonitorId, key: string) => void;

function readValues(settings: Gio.Settings): MonitorValues {
  const provider = settings.get_string("provider");
  return {
    provider: isProviderName(provider) ? provider : "codex",
    enabled: settings.get_boolean("enabled"),
    visibility: settings.get_string("visibility") === "panel-only" ? "panel-only" : "both",
    displayName: settings.get_string("display-name"),
    shortDisplayName: settings.get_string("display-name-short"),
    authPath: settings.get_string("auth-path"),
    cliPath: settings.get_string("cli-path"),
    stateDir: settings.get_string("state-dir"),
    statusFields: settings.get_strv("status-fields"),
    panelFields: settings.get_strv("panel-fields"),
  };
}

function writeValues(settings: Gio.Settings, values: MonitorValues): void {
  settings.set_string("provider", values.provider);
  settings.set_boolean("enabled", values.enabled);
  settings.set_string("visibility", values.visibility);
  settings.set_string("display-name", values.displayName);
  settings.set_string("display-name-short", values.shortDisplayName);
  settings.set_string("auth-path", values.authPath);
  settings.set_string("cli-path", values.cliPath);
  settings.set_string("state-dir", values.stateDir);
  settings.set_strv("status-fields", [...values.statusFields]);
  settings.set_strv("panel-fields", [...values.panelFields]);
}

/** Owns the relocatable GSettings instances and the single ordered monitor list. */
export class MonitorStore {
  private readonly _settings: Gio.Settings;
  private readonly _instances = new Map<MonitorId, Gio.Settings>();
  private readonly _signalIds = new Map<MonitorId, number[]>();
  private _handler: MonitorChangeHandler | null = null;

  constructor(settings: Gio.Settings) {
    this._settings = settings;
  }

  migrate(): void {
    if (this._settings.get_int("settings-version") >= SETTINGS_VERSION) return;

    const legacy = providerRecord((provider) => this._readLegacy(provider));
    const seeds = migrationSeeds(legacy, this._settings.get_strv("providers-order"));

    for (const seed of seeds) {
      writeValues(this._open(seed.id), seed.values);
    }
    this._settings.set_strv(
      "monitor-order",
      seeds.map((seed) => seed.id),
    );
    this._settings.set_int("settings-version", SETTINGS_VERSION);
  }

  list(): MonitorConfig[] {
    const ids = this._settings.get_strv("monitor-order").filter(isValidMonitorId).map(asMonitorId);
    const seen = new Set<MonitorId>();
    const configs: MonitorConfig[] = [];

    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      configs.push({ id, ...readValues(this._open(id)) });
    }

    return configs;
  }

  settingsFor(id: MonitorId): Gio.Settings {
    return this._open(id);
  }

  add(provider: ProviderName): MonitorId {
    const id = asMonitorId(GLib.uuid_string_random());
    const template = this._readLegacy(provider);
    writeValues(this._open(id), {
      ...defaultValuesFor(provider),
      displayName: template.displayName || provider,
      shortDisplayName: template.shortDisplayName || provider,
      statusFields: template.statusFields,
      panelFields: template.panelFields,
    });
    this._settings.set_strv("monitor-order", [...this._settings.get_strv("monitor-order"), id]);
    return id;
  }

  remove(id: MonitorId): void {
    this.unwatch(id);
    const instance = this._instances.get(id);
    if (instance) {
      for (const key of MONITOR_KEYS) instance.reset(key);
      this._instances.delete(id);
    }
    this._settings.set_strv(
      "monitor-order",
      this._settings.get_strv("monitor-order").filter((value) => value !== id),
    );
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

  destroy(): void {
    this._handler = null;
    for (const id of this._signalIds.keys()) this.unwatch(id);
    this._instances.clear();
  }

  private _open(id: MonitorId): Gio.Settings {
    let settings = this._instances.get(id);
    if (!settings) {
      settings = new Gio.Settings({ schema_id: MONITOR_SCHEMA_ID, path: monitorPath(id) });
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
