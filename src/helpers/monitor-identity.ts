import { SCHEMA_ID, type ProviderName } from "../constants.js";
import { PROVIDER_DEFAULTS } from "../readers/fields.js";

/** Stable identity of one configured monitor. Never the provider type. */
export type MonitorId = string;

export const MONITOR_SCHEMA_ID = `${SCHEMA_ID}.monitor`;
export const MONITOR_BASE_PATH = "/org/gnome/shell/extensions/gnome-provider-limits/monitors/";
export const SETTINGS_VERSION = 1;
export const LEGACY_MONITOR_ID_PREFIX = "legacy-";
export const OVERVIEW_TAB_ID = "overview";

export const MONITOR_KEYS = [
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

const MONITOR_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isValidMonitorId(value: string): boolean {
  return value !== OVERVIEW_TAB_ID && MONITOR_ID_PATTERN.test(value);
}

export function monitorPath(id: MonitorId): string {
  if (!isValidMonitorId(id)) throw new Error(`Invalid monitor id: ${id}`);
  return `${MONITOR_BASE_PATH}${id}/`;
}

/** Where a monitor is rendered. Panel-only monitors never occupy status bar space. */
export type MonitorVisibility = "both" | "panel-only";

/** All values of one monitor instance, as plain data with no GSettings object. */
export interface MonitorValues<P extends ProviderName = ProviderName> {
  readonly provider: P;
  readonly enabled: boolean;
  readonly visibility: MonitorVisibility;
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly authPath: string;
  readonly cliPath: string;
  readonly stateDir: string;
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
}

interface MonitorConfigBase extends Omit<MonitorValues, "provider"> {
  readonly id: MonitorId;
}

export type MonitorConfig<P extends ProviderName = ProviderName> = MonitorConfigBase & {
  readonly provider: P;
};

/** Discriminated union so a switch narrows to the matching reader constructor. */
export type AnyMonitorConfig = { [P in ProviderName]: MonitorConfig<P> }[ProviderName];

export type LegacyProviderValues = Pick<
  MonitorValues,
  "enabled" | "displayName" | "shortDisplayName" | "cliPath" | "statusFields" | "panelFields"
>;

export function defaultValuesFor<P extends ProviderName>(provider: P): MonitorValues<P> {
  const defaults = PROVIDER_DEFAULTS[provider];
  return {
    provider,
    enabled: true,
    visibility: "both",
    displayName: defaults.displayName,
    shortDisplayName: defaults.shortDisplayName,
    authPath: "",
    cliPath: "",
    stateDir: "",
    statusFields: [...defaults.statusFields],
    panelFields: [...defaults.panelFields],
  };
}

/** Config keys that define a reader's source and therefore require a rebuild. */
export const READER_REBUILD_KEYS = new Set([
  "provider",
  "auth-path",
  "cli-path",
  "state-dir",
  "enabled",
]);

export function appearsInStatusBar(visibility: MonitorVisibility): boolean {
  return visibility === "both";
}

export function uniqueValidMonitorIds(values: readonly string[]): MonitorId[] {
  const seen = new Set<MonitorId>();
  const ids: MonitorId[] = [];

  for (const value of values) {
    if (!isValidMonitorId(value) || seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
  }

  return ids;
}
