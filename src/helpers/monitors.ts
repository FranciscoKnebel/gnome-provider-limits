import { SCHEMA_ID, type ProviderName } from "../constants.js";
import { expandHomePath, resolveOpenCodeDataDir, type Env } from "./paths.js";
import { normalizeProvidersOrder } from "./provider-settings.js";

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

interface ProviderDefaults {
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
}

/** Single source of truth for default display names and default field zones. */
const PROVIDER_DEFAULTS: Record<ProviderName, ProviderDefaults> = {
  codex: {
    displayName: "Codex",
    shortDisplayName: "codex",
    statusFields: ["used_percent_primary", "reset_at_primary"],
    panelFields: [
      "used_percent_secondary",
      "reset_at_secondary",
      "window_minutes_primary",
      "window_minutes_secondary",
      "limit_reached",
      "plan_type",
      "reset_credits_available",
      "reset_credits_expire_at",
    ],
  },
  claude: {
    displayName: "Claude",
    shortDisplayName: "claude",
    statusFields: ["used_percent_session", "reset_at_session"],
    panelFields: [
      "used_percent_weekly",
      "reset_at_weekly",
      "used_percent_sonnet",
      "used_percent_opus",
      "has_extra_usage_enabled",
      "extra_usage_disabled_reason",
    ],
  },
  opencode: {
    displayName: "OpenCode Go",
    shortDisplayName: "opc",
    statusFields: ["used_percent_rolling", "reset_at_rolling"],
    panelFields: [
      "used_percent_weekly",
      "reset_at_weekly",
      "used_percent_monthly",
      "reset_at_monthly",
      "limit_reached",
      "total_cost",
      "sessions_count",
      "usage_source",
    ],
  },
  grok: {
    displayName: "Grok",
    shortDisplayName: "grok",
    statusFields: ["used_percent_credits", "reset_at_credits"],
    panelFields: [
      "remaining_percent_credits",
      "prepaid_balance",
      "unified_billing",
      "plan_type",
      "usage_source",
    ],
  },
  cursor: {
    displayName: "Cursor",
    shortDisplayName: "cursor",
    statusFields: ["used_percent_credits", "reset_at_credits"],
    panelFields: [
      "remaining_percent_credits",
      "used_percent_auto",
      "used_percent_api",
      "remaining_credits",
      "spend_limit_used",
      "limit_reached",
      "plan_type",
      "usage_source",
    ],
  },
  google: {
    displayName: "Google",
    shortDisplayName: "google",
    statusFields: ["used_percent_session", "reset_at_session"],
    panelFields: [
      "used_percent_weekly",
      "reset_at_weekly",
      "used_percent_3p_session",
      "used_percent_3p_weekly",
      "limit_reached",
      "plan_type",
      "usage_source",
    ],
  },
};

export type ProviderSourceMeta =
  | { readonly kind: "auth-file" }
  | { readonly kind: "state-dir"; readonly envKey: string | null; readonly hint: string };

/** Single typed owner of how each provider locates a local account. */
export const PROVIDER_META: Record<ProviderName, ProviderSourceMeta> = {
  codex: {
    kind: "state-dir",
    envKey: "CODEX_HOME",
    hint: "Directory with auth.json and logs_2.sqlite. Log in with CODEX_HOME=DIR codex login.",
  },
  claude: {
    kind: "state-dir",
    envKey: "CLAUDE_CONFIG_DIR",
    hint: "Directory with .credentials.json. Log in with CLAUDE_CONFIG_DIR=DIR claude login.",
  },
  opencode: {
    kind: "state-dir",
    envKey: null,
    hint: "Directory with opencode.db and auth.json for this account.",
  },
  grok: { kind: "auth-file" },
  cursor: { kind: "auth-file" },
  google: { kind: "auth-file" },
};

export function usesAuthPath(provider: ProviderName): boolean {
  return PROVIDER_META[provider].kind === "auth-file";
}

export function stateDirHint(provider: ProviderName): string {
  const meta = PROVIDER_META[provider];
  return meta.kind === "state-dir" ? meta.hint : "";
}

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
export const READER_REBUILD_KEYS = new Set([
  "provider",
  "auth-path",
  "cli-path",
  "state-dir",
  "enabled",
]);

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
  const meta = PROVIDER_META[monitor.provider];
  const stateDir = monitorSource(monitor, home).stateDir;
  if (meta.kind !== "state-dir" || !meta.envKey || !stateDir) return { ...base };
  return { ...base, [meta.envKey]: stateDir };
}

/** Exact state directory for OpenCode, overriding XDG_DATA_HOME resolution. */
export function monitorDataDir(monitor: MonitorConfig, base: Env, home: string): string {
  return monitorSource(monitor, home).stateDir ?? resolveOpenCodeDataDir(base, home);
}

/** Final auth-file path: explicit monitor source, then env override, then default. */
export function resolveAuthFilePath(
  monitor: MonitorConfig,
  home: string,
  envPath: string | null,
  fallback: string,
): string {
  const explicit = monitorSource(monitor, home).authPath;
  if (explicit) return explicit;
  const fromEnv = envPath?.trim() ? expandHomePath(envPath.trim(), home) : "";
  return fromEnv || fallback;
}

export function appearsInStatusBar(visibility: MonitorVisibility): boolean {
  return visibility === "both";
}
