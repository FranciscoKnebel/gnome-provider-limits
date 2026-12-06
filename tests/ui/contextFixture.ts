import type { ProviderName } from "../../src/constants.js";
import { asMonitorId as mid } from "../../src/helpers/monitor-identity.js";
import type { ReaderResult } from "../../src/readers/base.js";
import type { FieldDef } from "../../src/readers/fieldTypes.js";
import {
  deriveDisplayModel,
  type DisplayModelOptions,
  type MonitorDisplayModel,
} from "../../src/ui/displayModel.js";
import type { MonitorViewContext, ViewPhase } from "../../src/ui/viewContext.js";

/** Derivation inputs plus a phase, kept out of the public MonitorViewContext. */
export interface ViewFixtureInput {
  readonly results: ReadonlyMap<ProviderName, ReaderResult>;
  readonly fieldDefs: Readonly<Record<ProviderName, readonly FieldDef[]>>;
  readonly activeProviders: readonly ProviderName[];
  readonly displayNames: Readonly<Record<ProviderName, string>>;
  readonly shortDisplayNames: Readonly<Record<ProviderName, string>>;
  readonly statusFields: Readonly<Record<ProviderName, readonly string[]>>;
  readonly panelFields: Readonly<Record<ProviderName, readonly string[]>>;
  readonly locale: string;
  readonly t: (text: string) => string;
  readonly phase: ViewPhase;
}

/** Assemble the narrow context the renderers actually consume. */
export function viewContextFromFixture(input: ViewFixtureInput): MonitorViewContext {
  const optionsFor = (provider: ProviderName): DisplayModelOptions => ({
    fieldDefs: input.fieldDefs[provider],
    statusFields: input.statusFields[provider],
    panelFields: input.panelFields[provider],
    displayName: input.displayNames[provider],
    shortDisplayName: input.shortDisplayNames[provider],
    locale: input.locale,
    t: input.t,
  });

  const models: MonitorDisplayModel[] = [];
  for (const provider of input.activeProviders) {
    const result = input.results.get(provider);
    if (!result) continue;
    const model = deriveDisplayModel(mid(provider), provider, result, optionsFor(provider));
    if (model) models.push(model);
  }

  return {
    phase: input.phase,
    activeMonitors: input.activeProviders.map(mid),
    results: new Map([...input.results].map(([id, value]) => [mid(id), value])),
    displayNames: new Map(
      Object.entries(input.displayNames).map(([id, value]) => [mid(id), value]),
    ),
    models,
    visibility: new Map(input.activeProviders.map((provider) => [mid(provider), "both"])),
    locale: input.locale,
    t: input.t,
  };
}
