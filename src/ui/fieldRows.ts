import type { FieldValueKind } from "../readers/fieldTypes.js";
import type { FieldValue } from "../readers/fieldValues.js";

export type FieldTone = "ok" | "warning" | "critical";

export function clampPercent(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) return undefined;
  return Math.min(100, Math.max(0, value));
}

export function clampFillRatio(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function percentTone(value: number | null | undefined): FieldTone | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) return undefined;
  if (value >= 80) return "critical";
  if (value >= 50) return "warning";
  return "ok";
}

export function fieldTone(
  valueKind: FieldValueKind | undefined,
  value: FieldValue | null,
): FieldTone | undefined {
  if (value === null) return undefined;
  const num = Number(value);
  return valueKind === "remaining" ? percentTone(100 - num) : percentTone(num);
}
