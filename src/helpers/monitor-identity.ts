import { SCHEMA_ID, type ProviderName } from "../constants.js";

declare const monitorIdBrand: unique symbol;

/** Branded identity of one configured monitor. Never a provider or tab id. */
export type MonitorId = string & { readonly [monitorIdBrand]: true };

export function asMonitorId(value: string): MonitorId {
  // The brand is applied exactly once at the persistence boundary.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return value as MonitorId;
}

export const MONITOR_SCHEMA_ID = `${SCHEMA_ID}.monitor`;
export const MONITOR_BASE_PATH = "/org/gnome/shell/extensions/gnome-provider-limits/monitors/";
export const SETTINGS_VERSION = 1;
export const OVERVIEW_TAB_ID = "overview";

export const MONITOR_KEYS = [
  "provider",
  "enabled",
  "visibility",
  "mobile-visible",
  "display-name",
  "display-name-short",
  "auth-path",
  "cli-path",
  "state-dir",
  "usage-mode",
  "collector-export",
  "collector-sdk",
  "collector-enterprise",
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

export const USAGE_MODES = ["manual", "sdk", "enterprise", "export"] as const;
export type UsageMode = (typeof USAGE_MODES)[number];

export function usageMode(value: string): UsageMode {
  return USAGE_MODES.find((mode) => mode === value) ?? "manual";
}

/** Where a monitor is rendered. Panel-only monitors never occupy status bar space. */
export type MonitorVisibility = "both" | "panel-only";

/** All values of one monitor instance, as plain data with no GSettings object. */
export interface MonitorValues<P extends ProviderName = ProviderName> {
  readonly provider: P;
  readonly enabled: boolean;
  readonly visibility: MonitorVisibility;
  readonly mobileVisible: boolean;
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly authPath: string;
  readonly cliPath: string;
  readonly stateDir: string;
  readonly usageMode: UsageMode;
  readonly collector: string;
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

export function appearsInStatusBar(visibility: MonitorVisibility): boolean {
  return visibility === "both";
}

export function uniqueValidMonitorIds(values: readonly string[]): MonitorId[] {
  const seen = new Set<MonitorId>();
  const ids: MonitorId[] = [];

  for (const value of values) {
    if (!isValidMonitorId(value) || seen.has(asMonitorId(value))) continue;
    const id = asMonitorId(value);
    seen.add(id);
    ids.push(id);
  }

  return ids;
}
