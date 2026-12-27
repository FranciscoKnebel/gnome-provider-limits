import type { ProviderName } from "../constants.js";
import { formatField } from "../formatters.js";
import type { MonitorConfig, MonitorId } from "../helpers/monitor-identity.js";
import {
  FieldStatus,
  isHardStatus,
  isLimitReached,
  ReaderStatus,
  type FieldResult,
  type ReaderResult,
} from "../readers/base.js";
import type { FieldDef } from "../readers/fieldTypes.js";
import { coerceFieldValue, coercePercent, coerceTimestamp } from "../readers/fieldValues.js";
import { usedPercentOf } from "../ui/fieldViews.js";
import { deriveHealthFacts, fieldHealth } from "../ui/providerHealth.js";
import { deriveResetPairings, type ResetPairing } from "../ui/resetModel.js";
import type {
  InfoResponse,
  MonitorResponse,
  MonitorSummary,
  MonitorsResponse,
  PrimaryField,
  SnapshotField,
  SnapshotMetadata,
} from "./api-contract.js";
import { isRemoteMonitorId } from "./router.js";
import { redactSnapshotText } from "./snapshot-redaction.js";

export interface SnapshotSource {
  readonly monitors: ReadonlyMap<MonitorId, MonitorConfig>;
  readonly results: ReadonlyMap<MonitorId, ReaderResult>;
  readonly fieldDefs: Readonly<Record<ProviderName, readonly FieldDef[]>>;
  readonly serverTime: number;
  readonly lastRefreshAt: number | null;
  readonly locale: string;
  readonly t: (text: string) => string;
}

interface SnapshotValues {
  readonly fields: readonly FieldDef[];
  readonly results: ReadonlyMap<string, FieldResult>;
  readonly resets: ReadonlyMap<string, ResetPairing>;
}

interface MonitorProjection {
  readonly summary: MonitorSummary;
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
  readonly values: SnapshotValues | null;
}

function metadata({
  serverTime,
  lastRefreshAt,
}: Pick<SnapshotSource, "serverTime" | "lastRefreshAt">): SnapshotMetadata {
  return { apiVersion: 1, serverTime, lastRefreshAt };
}

export function snapshotInfo(
  source: Pick<SnapshotSource, "serverTime" | "lastRefreshAt">,
  extensionVersion: string,
  startedAt: number,
): InfoResponse {
  return { ...metadata(source), extensionVersion, startedAt };
}

export function snapshotMonitors(source: SnapshotSource): MonitorsResponse {
  const monitors: MonitorSummary[] = [];
  for (const monitor of source.monitors.values()) {
    if (monitor.mobileVisible && isRemoteMonitorId(monitor.id))
      monitors.push(projectMonitor(source, monitor).summary);
  }
  return { ...metadata(source), monitors };
}

export function snapshotMonitor(source: SnapshotSource, id: MonitorId): MonitorResponse | null {
  const monitor = source.monitors.get(id);
  if (!monitor?.mobileVisible || !isRemoteMonitorId(id)) return null;
  const { summary, statusFields, panelFields, values } = projectMonitor(source, monitor);
  return {
    ...metadata(source),
    monitor: {
      ...summary,
      statusFields,
      panelFields,
      fields: values ? values.fields.map((field) => snapshotField(source, field, values)) : [],
    },
  };
}

function projectMonitor(source: SnapshotSource, monitor: MonitorConfig): MonitorProjection {
  const result = source.results.get(monitor.id);
  const fieldDefs = source.fieldDefs[monitor.provider];
  const catalog = new Map(fieldDefs.map((def) => [def.name, def]));
  const statusFields = monitor.statusFields.filter((name) => catalog.has(name));
  const panelFields = monitor.panelFields.filter((name) => catalog.has(name));
  const enabled = monitor.enabled && result?.status !== ReaderStatus.DISABLED;
  const status: MonitorSummary["status"] = enabled
    ? (result?.status ?? "pending")
    : ReaderStatus.DISABLED;
  const displayName = redactSnapshotText(monitor.displayName) ?? monitor.provider;
  const shortDisplayName = redactSnapshotText(monitor.shortDisplayName) ?? monitor.provider;
  const identity = {
    id: monitor.id,
    provider: monitor.provider,
    displayName,
    shortDisplayName,
    enabled,
    visibility: monitor.visibility,
    status,
  };
  if (!enabled || !result) {
    return {
      summary: {
        ...identity,
        health: null,
        lastUpdated: null,
        fromCache: false,
        lastError: null,
        primary: null,
      },
      statusFields,
      panelFields,
      values: null,
    };
  }

  const selected = new Set([...statusFields, ...panelFields]);
  const order = new Set([...selected, ...result.fields.map((field) => field.name)]);
  const allFields: FieldDef[] = [];
  for (const name of order) {
    const def = catalog.get(name);
    if (def) allFields.push(def);
  }
  const values: SnapshotValues = {
    fields: allFields,
    results: new Map(result.fields.map((field) => [field.name, field])),
    resets: deriveResetPairings(
      fieldDefs,
      result,
      allFields.map(({ name, type, resetField }) => ({
        name,
        type,
        resetName: resetField ?? null,
      })),
      [...selected],
      panelFields,
    ),
  };
  const limitReached = isLimitReached(result.fields);
  const { severity, displayStatus, state } = deriveHealthFacts({
    fields: result.fields,
    status: result.status,
    fromCache: result.fromCache,
    fieldDefs,
    views: isHardStatus(result.status)
      ? []
      : allFields
          .filter((def) => selected.has(def.name))
          .map((def) => fieldHealth(def, values.results.get(def.name), limitReached)),
  });
  return {
    summary: {
      ...identity,
      health: { severity, displayStatus, state },
      lastUpdated:
        Number.isSafeInteger(result.lastUpdated) && result.lastUpdated >= 0
          ? result.lastUpdated
          : null,
      fromCache: result.fromCache,
      lastError: reviewedText("diagnostic", result.lastError),
      primary: primaryField(values, selected, source.t),
    },
    statusFields,
    panelFields,
    values,
  };
}

function primaryField(
  values: SnapshotValues,
  selected: ReadonlySet<string>,
  t: SnapshotSource["t"],
): PrimaryField | null {
  for (const def of values.fields) {
    if (def.type !== "percent" || (def.category !== "limit" && !selected.has(def.name))) continue;
    const result = values.results.get(def.name);
    if (result?.status !== FieldStatus.OK) continue;
    const percent = coercePercent(result.value);
    if (percent === null) continue;
    const usedPercent = usedPercentOf(def.valueKind, percent);
    return {
      field: def.name,
      label: t(def.label),
      usedPercent,
      remainingPercent: def.valueKind === "remaining" ? percent : 100 - usedPercent,
      resetAt: pairedReset(def.name, values.resets),
      status: FieldStatus.OK,
    };
  }
  return null;
}

function timestamp(value: unknown): number | null {
  const milliseconds = coerceTimestamp(value);
  return milliseconds === null ? null : Math.round(milliseconds);
}

function pairedReset(name: string, resets: SnapshotValues["resets"]): number | null {
  const pairing = resets.get(name);
  return pairing?.hasValue ? timestamp(pairing.value) : null;
}

const allowedText = new Map<string, ReadonlySet<string>>([
  ["diagnostic", new Set(["Some fields are unavailable.", "Usage is unavailable."])],
  [
    "usage_source",
    new Set([
      "opencode.ai usage API",
      "local disk",
      "Agent SDK",
      "Enterprise API",
      "CSV / JSON",
      "cli-chat-proxy.grok.com",
      "api2.cursor.sh",
      "agy usage",
    ]),
  ],
  [
    "plan_type",
    new Set([
      "free",
      "Free",
      "plus",
      "Plus",
      "pro",
      "Pro",
      "team",
      "Team",
      "business",
      "Business",
      "enterprise",
      "Enterprise",
      "SuperGrok",
      "SuperGrok Heavy",
    ]),
  ],
]);

function reviewedText(name: string, value: string | null | undefined): string | null {
  if (!value) return null;
  return allowedText.get(name)?.has(value) ? value : "<redacted>";
}

function fieldValue({ type, name }: FieldDef, value: unknown): SnapshotField["value"] {
  if (type === "timestamp") return timestamp(value);
  const normalized = coerceFieldValue(type, value);
  return typeof normalized === "string" ? reviewedText(name, normalized) : normalized;
}

function snapshotField(
  source: SnapshotSource,
  def: FieldDef,
  values: SnapshotValues,
): SnapshotField {
  const result = values.results.get(def.name);
  const status = result?.status ?? FieldStatus.UNAVAILABLE;
  const value = status === FieldStatus.OK ? fieldValue(def, result?.value) : null;
  return {
    name: def.name,
    label: source.t(def.label),
    type: def.type,
    category: def.category,
    valueKind: def.valueKind ?? (def.type === "percent" ? "used" : null),
    resetField: def.resetField ?? null,
    value,
    status,
    error: reviewedText("diagnostic", result?.error),
    displayValue:
      value === null
        ? null
        : formatField({
            type: def.type,
            value,
            zone: "panel",
            locale: source.locale,
            t: source.t,
            now: source.serverTime,
          }),
    resetAt: pairedReset(def.name, values.resets),
  };
}
