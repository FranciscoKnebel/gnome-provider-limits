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

export type LegacyProviderValues = Pick<
  MonitorValues,
  "enabled" | "displayName" | "shortDisplayName" | "cliPath" | "statusFields" | "panelFields"
>;

export function usesAuthPath(provider: ProviderName): boolean {
  return AUTH_FILE_PROVIDERS.has(provider);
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

/** Legacy key meaning depends on the provider: auth file for three, CLI binary otherwise. */
export function legacyToMonitorValues<P extends ProviderName>(
  provider: P,
  legacy: LegacyProviderValues,
): MonitorValues<P> {
  const authPath = usesAuthPath(provider) ? legacy.cliPath : "";
  return {
    ...defaultValuesFor(provider),
    enabled: legacy.enabled,
    displayName: legacy.displayName || provider,
    shortDisplayName: legacy.shortDisplayName || provider,
    authPath,
    cliPath: usesAuthPath(provider) ? "" : legacy.cliPath,
    statusFields: [...legacy.statusFields],
    panelFields: [...legacy.panelFields],
  };
}

/** One monitor per enabled provider, ordered by the legacy provider order. */
export function migrationSeeds(
  legacy: Readonly<Record<ProviderName, LegacyProviderValues>>,
  order: readonly string[],
): ReadonlyArray<readonly [MonitorId, MonitorValues]> {
  return normalizeProvidersOrder(order)
    .filter((provider) => legacy[provider].enabled)
    .map((provider) => [
      `${LEGACY_MONITOR_ID_PREFIX}${provider}`,
      legacyToMonitorValues(provider, legacy[provider]),
    ]);
}

/** The one validity and deduplication rule for persisted monitor id lists. */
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

/** Config keys that define a reader's source and therefore require a rebuild. */
export const READER_SOURCE_KEYS = new Set(["provider", "auth-path", "cli-path", "state-dir"]);

const STATE_DIR_ENV_KEYS: Partial<Record<ProviderName, string>> = {
  codex: "CODEX_HOME",
  claude: "CLAUDE_CONFIG_DIR",
};

/** Expanded, decoded source paths. Empty values mean "use the provider default". */
export interface MonitorSource {
  readonly stateDir: string | null;
  readonly authPath: string | null;
}

export function monitorSource(monitor: MonitorConfig, home: string): MonitorSource {
  const stateDir = expandHomePath(monitor.stateDir, home).trim();
  const authPath = expandHomePath(monitor.authPath, home).trim();
  return { stateDir: stateDir || null, authPath: authPath || null };
}

/** Environment overrides that make a monitor read a different local account. */
export function monitorEnv(monitor: MonitorConfig, base: Env, home: string): Env {
  const envKey = STATE_DIR_ENV_KEYS[monitor.provider];
  const stateDir = monitorSource(monitor, home).stateDir;
  if (!envKey || !stateDir) return { ...base };
  return { ...base, [envKey]: stateDir };
}

/** Exact state directory for OpenCode, overriding XDG_DATA_HOME resolution. */
export function monitorDataDir(monitor: MonitorConfig, base: Env, home: string): string {
  return monitorSource(monitor, home).stateDir ?? resolveOpenCodeDataDir(base, home);
}

/** Minimal environment for CLI fallbacks, with the monitor's config dir override. */
export function monitorCliEnv(monitor: MonitorConfig, home: string): Record<string, string> {
  const env: Record<string, string> = { LC_ALL: "C" };
  const stateDir = monitorSource(monitor, home).stateDir;
  if (stateDir) env.CLAUDE_CONFIG_DIR = stateDir;
  return env;
}

export function appearsInStatusBar(visibility: MonitorVisibility): boolean {
  return visibility === "both";
}
