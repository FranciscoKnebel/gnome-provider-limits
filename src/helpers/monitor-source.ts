import type { ProviderName } from "../constants.js";
import { defaultValuesFor } from "../readers/fields.js";
import {
  asMonitorId,
  type LegacyProviderValues,
  type MonitorConfig,
  type MonitorId,
  type MonitorValues,
} from "./monitor-identity.js";
import { expandHomePath, resolveOpenCodeDataDir, type Env } from "./paths.js";
import { normalizeProvidersOrder } from "./provider-settings.js";

export interface ProviderSourceMeta {
  readonly authPath: boolean;
  readonly stateDir: boolean;
  readonly cliPath: boolean;
  readonly envKey: string | null;
}

/** Single typed owner of which source paths each provider edits and reads. */
export const PROVIDER_META: Record<ProviderName, ProviderSourceMeta> = {
  codex: { authPath: false, stateDir: true, cliPath: false, envKey: "CODEX_HOME" },
  claude: { authPath: false, stateDir: true, cliPath: true, envKey: "CLAUDE_CONFIG_DIR" },
  opencode: { authPath: false, stateDir: true, cliPath: false, envKey: null },
  grok: { authPath: true, stateDir: false, cliPath: false, envKey: null },
  cursor: { authPath: true, stateDir: false, cliPath: false, envKey: null },
  google: { authPath: false, stateDir: false, cliPath: true, envKey: null },
};

export function usesAuthPath(provider: ProviderName): boolean {
  return PROVIDER_META[provider].authPath;
}

export function legacyToMonitorValues<P extends ProviderName>(
  provider: P,
  legacy: LegacyProviderValues,
): MonitorValues<P> {
  // Historical Google settings stored a credential path in the CLI key.
  const legacyAuthFile = provider === "google" || usesAuthPath(provider);
  return {
    ...defaultValuesFor(provider),
    enabled: legacy.enabled,
    displayName: legacy.displayName || provider,
    shortDisplayName: legacy.shortDisplayName || provider,
    authPath: legacyAuthFile ? legacy.cliPath : "",
    cliPath: legacyAuthFile ? "" : legacy.cliPath,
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
      asMonitorId(`legacy-${provider}`),
      legacyToMonitorValues(provider, legacy[provider]),
    ]);
}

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
  if (!meta.stateDir || !meta.envKey || !stateDir) return { ...base };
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
  return fromEnv || expandHomePath(fallback, home);
}
