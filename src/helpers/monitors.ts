import { AUTH_FILE_PROVIDERS, SCHEMA_ID, type ProviderName } from "../constants.js";
import { expandHomePath, resolveOpenCodeDataDir, type Env } from "./paths.js";
import { normalizeProvidersOrder } from "./provider-settings.js";

/** Stable identity of one configured monitor. Never the provider type. */
export type MonitorId = string;

export const MONITOR_SCHEMA_ID = `${SCHEMA_ID}.monitor`;
export const MONITOR_BASE_PATH = "/org/gnome/shell/extensions/gnome-provider-limits/monitors/";
export const SETTINGS_VERSION = 1;
export const LEGACY_MONITOR_ID_PREFIX = "legacy-";

const MONITOR_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function asMonitorId(value: string): MonitorId {
  return value;
}

export function isValidMonitorId(value: string): boolean {
  return MONITOR_ID_PATTERN.test(value);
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

export interface MonitorConfig<P extends ProviderName = ProviderName> extends MonitorValues<P> {
  readonly id: MonitorId;
}

export interface LegacyProviderValues {
  readonly enabled: boolean;
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly cliPath: string;
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
}

export interface MonitorSeed {
  readonly id: MonitorId;
  readonly values: MonitorValues;
}

export function usesAuthPath(provider: ProviderName): boolean {
  return AUTH_FILE_PROVIDERS.has(provider);
}

/** Legacy key meaning depends on the provider: auth file for three, CLI binary otherwise. */
export function legacyToMonitorValues<P extends ProviderName>(
  provider: P,
  legacy: LegacyProviderValues,
): MonitorValues<P> {
  const authPath = usesAuthPath(provider) ? legacy.cliPath : "";
  return {
    provider,
    enabled: legacy.enabled,
    visibility: "both",
    displayName: legacy.displayName || provider,
    shortDisplayName: legacy.shortDisplayName || provider,
    authPath,
    cliPath: usesAuthPath(provider) ? "" : legacy.cliPath,
    stateDir: "",
    statusFields: [...legacy.statusFields],
    panelFields: [...legacy.panelFields],
  };
}

/** One monitor per enabled provider, ordered by the legacy provider order. */
export function migrationSeeds(
  legacy: Readonly<Record<ProviderName, LegacyProviderValues>>,
  order: readonly string[],
): readonly MonitorSeed[] {
  return normalizeProvidersOrder(order)
    .filter((provider) => legacy[provider].enabled)
    .map((provider) => ({
      id: asMonitorId(`${LEGACY_MONITOR_ID_PREFIX}${provider}`),
      values: legacyToMonitorValues(provider, legacy[provider]),
    }));
}

/** The one validity and deduplication rule for persisted monitor id lists. */
export function uniqueValidMonitorIds(values: readonly string[]): MonitorId[] {
  const seen = new Set<MonitorId>();
  const ids: MonitorId[] = [];

  for (const value of values) {
    if (!isValidMonitorId(value)) continue;
    const id = asMonitorId(value);
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  return ids;
}

/** Keep only ids that still exist, then append any monitor missing from the order. */
export function normalizeMonitorOrder(
  values: readonly string[],
  knownIds: readonly MonitorId[],
): MonitorId[] {
  const known = new Set<MonitorId>(knownIds);
  const ordered = uniqueValidMonitorIds(values).filter((id) => known.has(id));
  const present = new Set(ordered);
  return [...ordered, ...knownIds.filter((id) => !present.has(id))];
}

/** Config keys that define a reader's source and therefore require a rebuild. */
export const READER_SOURCE_KEYS = new Set(["provider", "auth-path", "cli-path", "state-dir"]);

const STATE_DIR_ENV_KEYS: Partial<Record<ProviderName, string>> = {
  codex: "CODEX_HOME",
  claude: "CLAUDE_CONFIG_DIR",
};

/** Environment overrides that make a monitor read a different local account. */
export function monitorEnv(monitor: MonitorConfig, base: Env, home: string): Env {
  const envKey = STATE_DIR_ENV_KEYS[monitor.provider];
  if (!envKey) return { ...base };
  const stateDir = expandHomePath(monitor.stateDir, home);
  return { ...base, [envKey]: stateDir || base[envKey] };
}

/** Exact state directory for OpenCode, overriding XDG_DATA_HOME resolution. */
export function monitorDataDir(monitor: MonitorConfig, base: Env, home: string): string {
  const stateDir = expandHomePath(monitor.stateDir, home);
  return stateDir || resolveOpenCodeDataDir(base, home);
}

export function monitorAuthPath(monitor: MonitorConfig, home: string): string | null {
  const authPath = expandHomePath(monitor.authPath, home);
  return authPath.trim() ? authPath : null;
}

export function appearsInStatusBar(visibility: MonitorVisibility): boolean {
  return visibility === "both";
}

/** Monitors without an explicit source mirror the provider's default account. */
export function hasExplicitSource(monitor: MonitorConfig): boolean {
  return Boolean(monitor.authPath.trim() || monitor.stateDir.trim());
}

/** Minimal environment for CLI fallbacks, with the monitor's config dir override. */
export function monitorCliEnv(monitor: MonitorConfig, home: string): Record<string, string> {
  const env: Record<string, string> = { LC_ALL: "C" };
  const stateDir = expandHomePath(monitor.stateDir, home);
  if (stateDir.trim()) env.CLAUDE_CONFIG_DIR = stateDir;
  return env;
}

export function defaultValuesFor<P extends ProviderName>(provider: P): MonitorValues<P> {
  return {
    provider,
    enabled: true,
    visibility: "both",
    displayName: provider,
    shortDisplayName: provider,
    authPath: "",
    cliPath: "",
    stateDir: "",
    statusFields: [],
    panelFields: [],
  };
}
