import type { ProviderName } from "../constants.js";
import {
  appearsInStatusBar,
  type MonitorConfig,
  type MonitorId,
  type MonitorVisibility,
} from "../helpers/monitor-identity.js";
import type { BaseReader, ReaderResult } from "../readers/base.js";
import { ReaderStatus } from "../readers/base.js";
import type { FieldDef } from "../readers/fieldTypes.js";
import {
  deriveDisplayModel,
  type DisplayModelOptions,
  type MonitorDisplayModel,
} from "./displayModel.js";

export type ViewPhase = "empty" | "loading" | "ready";

/** The one immutable snapshot passed to every plan builder and renderer. */
export interface MonitorViewContext {
  readonly phase: ViewPhase;
  readonly activeMonitors: readonly MonitorId[];
  readonly results: ReadonlyMap<MonitorId, ReaderResult>;
  readonly displayNames: ReadonlyMap<MonitorId, string>;
  /** All monitors, including panel-only ones. Consumed by the expanded panel. */
  readonly models: readonly MonitorDisplayModel[];
  /** Visibility is the only zone-specific input; the bar projection is derived from it. */
  readonly visibility: ReadonlyMap<MonitorId, MonitorVisibility>;
  readonly locale: string;
  readonly t: (text: string) => string;
}

/** Empty when nothing is enabled, loading until results arrive, ready otherwise. */
export function resolveViewPhase(
  activeMonitors: readonly MonitorId[],
  results: ReadonlyMap<MonitorId, ReaderResult>,
): ViewPhase {
  if (activeMonitors.length === 0) return "empty";
  if (results.size === 0) return "loading";
  return "ready";
}

/** Active monitors keep the canonical order from GSettings. */
export function resolveActiveMonitors(
  monitors: ReadonlyMap<MonitorId, MonitorConfig>,
  readers: ReadonlyMap<MonitorId, BaseReader>,
  results: ReadonlyMap<MonitorId, ReaderResult>,
): MonitorId[] {
  return [...monitors.keys()].filter((id) => {
    const result = results.get(id);
    if (result) return result.status !== ReaderStatus.DISABLED;
    return readers.has(id) || monitors.get(id)?.enabled === true;
  });
}

/** A genuine empty-phase snapshot for renderers before their first real render. */
export function emptyViewContext(locale: string, t: (text: string) => string): MonitorViewContext {
  return {
    phase: "empty",
    activeMonitors: [],
    results: new Map(),
    displayNames: new Map(),
    models: [],
    visibility: new Map(),
    locale,
    t,
  };
}

/** Project the canonical view onto the status-bar zone only. */
export function statusBarView(view: MonitorViewContext): MonitorViewContext {
  const activeMonitors = view.activeMonitors.filter((id) => {
    const visibility = view.visibility.get(id);
    return visibility !== undefined && appearsInStatusBar(visibility);
  });
  const eligible = new Set(activeMonitors);
  const results = new Map<MonitorId, ReaderResult>();
  for (const id of activeMonitors) {
    const result = view.results.get(id);
    if (result) results.set(id, result);
  }
  const models = view.models.filter((model) => eligible.has(model.monitorId));
  const phase = resolveViewPhase(activeMonitors, results);

  return { ...view, phase, activeMonitors, results, models };
}

/** Build the one canonical context from monitors, readers and fresh results. */
export function viewContextFor(
  monitors: ReadonlyMap<MonitorId, MonitorConfig>,
  readers: ReadonlyMap<MonitorId, BaseReader>,
  results: ReadonlyMap<MonitorId, ReaderResult>,
  fieldDefs: Readonly<Record<ProviderName, readonly FieldDef[]>>,
  locale: string,
  t: (text: string) => string,
): MonitorViewContext {
  const activeMonitors = resolveActiveMonitors(monitors, readers, results);
  const activeIds = new Set(activeMonitors);
  const displayNames = new Map<MonitorId, string>();
  const visibility = new Map<MonitorId, MonitorVisibility>();
  const phase = resolveViewPhase(activeMonitors, results);
  const models: MonitorDisplayModel[] = [];

  for (const [id, monitor] of monitors) {
    if (!activeIds.has(id)) continue;
    const displayName = monitor.displayName || monitor.provider;
    displayNames.set(id, displayName);
    visibility.set(id, monitor.visibility);

    const result = results.get(id);
    if (!result) continue;
    const options: DisplayModelOptions = {
      fieldDefs: fieldDefs[monitor.provider],
      statusFields: monitor.statusFields,
      panelFields: monitor.panelFields,
      displayName,
      shortDisplayName: monitor.shortDisplayName || monitor.provider,
      locale,
      t,
    };
    const model = deriveDisplayModel(id, monitor.provider, result, options);
    if (model) models.push(model);
  }

  return {
    phase,
    activeMonitors,
    results,
    displayNames,
    models,
    visibility,
    locale,
    t,
  };
}
