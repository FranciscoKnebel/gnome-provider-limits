import { formatField } from "../formatters.js";
import type { ReaderResult } from "../readers/base.js";
import { FieldStatus, isHardStatus, isLimitReached, ReaderStatus } from "../readers/base.js";
import type {
  FieldCategory,
  FieldDef,
  FieldType,
  FieldValueKind,
  FieldZone,
} from "../readers/fieldTypes.js";
import type { FieldValue } from "../readers/fieldValues.js";
import { emptyMeter, gaugeArc } from "./cairoDrawing.js";
import type { DisplayStatus } from "./displayStatus.js";
import type { FieldTone } from "./fieldRows.js";
import { fieldTone } from "./fieldRows.js";
import type { GaugeSpec } from "./gaugeTypes.js";
import { UNAVAILABLE_TAG } from "./providerHealth.js";

/**
 * The one formatted projection of a field. Text is rendered at derivation for
 * the view's zone, so renderers consume it directly without a second stage.
 */
export interface FieldView {
  readonly name: string;
  readonly type: FieldType;
  readonly category: FieldCategory;
  readonly label: string;
  readonly labelText: string;
  readonly valueText: string;
  readonly accessibleText: string;
  readonly hasValue: boolean;
  readonly status: FieldStatus;
  readonly tone?: FieldTone;
  readonly errorText?: string;
  readonly ratio: number | null;
  readonly usageRatio: number | null;
  readonly fillPercent?: number;
  readonly resetName: string | null;
}

export function usedPercentOf(valueKind: FieldValueKind | undefined, value: FieldValue): number {
  const num = Number(value);
  return valueKind === "remaining" ? 100 - num : num;
}

export interface FieldViewOptions {
  readonly zone: FieldZone;
  readonly locale: string;
  readonly t: (s: string) => string;
}

/** The single zone-aware derivation for one provider's configured fields. */
export function deriveFieldViews(
  defs: readonly FieldDef[],
  result: ReaderResult,
  fieldNames: readonly string[],
  options: FieldViewOptions,
): FieldView[] {
  const { zone, locale, t: tr } = options;
  const limitReached = isLimitReached(result.fields);
  const fieldByName = new Map(result.fields.map((field) => [field.name, field]));
  const views: FieldView[] = [];
  const seen = new Set<string>();

  for (const name of fieldNames) {
    if (seen.has(name)) continue;
    seen.add(name);
    const def = defs.find((candidate) => candidate.name === name);
    if (!def) continue;

    const field = fieldByName.get(name);
    const value = field?.value ?? null;
    const hasValue = field?.status === FieldStatus.OK;

    let usageRatio: number | null = null;
    let ratio: number | null = null;
    let fillPercent: number | undefined;
    if (def.type === "percent") {
      const usable = hasValue && value !== null;
      const usedPercent = usable ? usedPercentOf(def.valueKind, value) : null;
      usageRatio = usedPercent === null ? null : usedPercent / 100;
      if (limitReached) usageRatio = usageRatio === null ? 1 : Math.max(usageRatio, 1);
      fillPercent = usable ? Number(value) : undefined;
      ratio = fillPercent === undefined ? null : fillPercent / 100;
    }

    const tone =
      limitReached && (name === "limit_reached" || def.type === "percent")
        ? "critical"
        : def.type === "percent"
          ? fieldTone(def.valueKind, value)
          : undefined;
    const errorText =
      field?.status === FieldStatus.ERROR || result.status === ReaderStatus.ERROR
        ? (field?.error ?? result.lastError ?? "Provider error")
        : undefined;
    const labelText = tr(def.label);
    const valueText = hasValue ? formatField({ type: def.type, value, zone, locale, t: tr }) : "—";

    views.push({
      name,
      type: def.type,
      category: def.category,
      label: def.label,
      labelText,
      valueText,
      accessibleText: `${labelText}: ${valueText}`,
      hasValue,
      status: field?.status ?? FieldStatus.UNAVAILABLE,
      ...(tone ? { tone } : {}),
      ...(errorText ? { errorText } : {}),
      ratio,
      usageRatio,
      ...(fillPercent !== undefined ? { fillPercent } : {}),
      resetName: def.resetField ?? null,
    });
  }

  return views;
}

/** Project one derived view set into a zone's configured order. */
export function selectViews(
  views: readonly FieldView[],
  fieldNames: readonly string[],
): FieldView[] {
  const byName = new Map(views.map((view) => [view.name, view]));
  const selected: FieldView[] = [];
  const seen = new Set<string>();
  for (const name of fieldNames) {
    if (seen.has(name)) continue;
    seen.add(name);
    const view = byName.get(name);
    if (view) selected.push(view);
  }
  return selected;
}

export interface UsageViewSelection {
  readonly limitOnly?: boolean;
  readonly requireFiniteValue?: boolean;
}

export function selectUsageView(
  views: readonly FieldView[],
  preferredNames: readonly string[],
  options: UsageViewSelection = {},
): FieldView | undefined {
  const candidates = views.filter(
    (view) => view.type === "percent" && (!options.limitOnly || view.category === "limit"),
  );
  const isUsable = (view: FieldView): boolean => !options.requireFiniteValue || view.hasValue;
  for (const name of preferredNames) {
    const view = candidates.find((candidate) => candidate.name === name);
    if (view && isUsable(view)) return view;
  }
  return candidates.find(isUsable);
}

/** Builds the compact gauge spec from views that have already been derived. */
export function meterFromViews(views: readonly FieldView[]): GaugeSpec {
  const primary = views.find((view) => view.type === "percent" && view.hasValue);
  if (!primary) {
    // An explicit limit_reached flag is a full critical meter even when the
    // percentage windows are unavailable.
    if (views.some((view) => view.name === "limit_reached" && view.tone === "critical")) {
      return gaugeArc(1, "critical");
    }
    return emptyMeter("neutral", false);
  }
  return gaugeArc(primary.usageRatio ?? 0, primary.tone ?? "ok");
}

export interface UsageFacts {
  readonly valueText: string;
  readonly fillRatio: number | null;
  readonly tone: FieldTone | "error" | undefined;
  readonly resetText: string | null;
  readonly summaryText: string;
}

export interface UsageProjectionOptions extends UsageViewSelection {
  readonly t: (s: string) => string;
  readonly status: DisplayStatus;
  readonly resetTextFor?: (view: FieldView) => string | null;
}

export function projectUsageFacts(
  views: readonly FieldView[],
  preferredFieldNames: readonly string[],
  options: UsageProjectionOptions,
): UsageFacts {
  const tr = options.t;
  if (isHardStatus(options.status)) {
    return {
      valueText: "—",
      fillRatio: null,
      tone: "error",
      resetText: null,
      summaryText: options.status === ReaderStatus.ERROR ? tr("Error") : tr(UNAVAILABLE_TAG),
    };
  }

  const primary = selectUsageView(views, preferredFieldNames, options);
  const tokens: string[] = [];
  for (const name of preferredFieldNames) {
    const view = views.find((candidate) => candidate.name === name);
    if (view?.hasValue) tokens.push(view.valueText);
  }
  if (tokens.length === 0) {
    if (primary?.hasValue) tokens.push(primary.valueText);
    const resetView = views.find(
      (candidate) =>
        candidate.type === "timestamp" && candidate.category === "limit" && candidate.hasValue,
    );
    if (resetView) tokens.push(resetView.valueText);
  }

  return {
    valueText: primary ? primary.valueText : "—",
    fillRatio: primary?.usageRatio ?? null,
    tone: primary?.tone,
    resetText: primary ? (options.resetTextFor?.(primary) ?? null) : null,
    summaryText: tokens.length > 0 ? tokens.join(" · ") : "—",
  };
}
