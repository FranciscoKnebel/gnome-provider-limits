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
  readonly stateDir: boolean;
  readonly cliPath: boolean;
  readonly envKey: string | null;
}

/** Single typed owner of which source paths each provider edits and reads. */
export const PROVIDER_META: Record<ProviderName, ProviderSourceMeta> = {
  codex: { stateDir: true, cliPath: true, envKey: "CODEX_HOME" },
  claude: { stateDir: true, cliPath: false, envKey: null },
  opencode: { stateDir: true, cliPath: false, envKey: null },
  grok: { stateDir: true, cliPath: false, envKey: null },
  cursor: { stateDir: true, cliPath: false, envKey: null },
  google: { stateDir: false, cliPath: true, envKey: null },
};

export function legacyToMonitorValues<P extends ProviderName>(
  provider: P,
  legacy: LegacyProviderValues,
): MonitorValues<P> {
  // Historical Google, Grok and Cursor settings stored a credential path in the CLI key.
  const legacyAuthFile = provider === "google" || provider === "grok" || provider === "cursor";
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

export function monitorStateDir(monitor: MonitorConfig, home: string): string | null {
  return expandHomePath(monitor.stateDir.trim(), home) || null;
}

/** Environment overrides that make a monitor read a different local account. */
export function monitorEnv(monitor: MonitorConfig, base: Env, home: string): Env {
  const meta = PROVIDER_META[monitor.provider];
  const stateDir = monitorStateDir(monitor, home);
  if (!meta.stateDir || !meta.envKey || !stateDir) return { ...base };
  return { ...base, [meta.envKey]: stateDir };
}

/** Exact state directory for OpenCode, overriding XDG_DATA_HOME resolution. */
export function monitorDataDir(monitor: MonitorConfig, base: Env, home: string): string {
  return monitorStateDir(monitor, home) ?? resolveOpenCodeDataDir(base, home);
}
