import type { FieldType, FieldValueByType, FieldValueFor } from "./fieldTypes.js";

const MAX_TIMESTAMP_MS = 8.64e15;

export type FieldValue = FieldValueByType[FieldType];

export function coerceNumeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function coercePercent(value: unknown): number | null {
  const num = coerceNumeric(value);
  return num !== null && num >= 0 && num <= 100 ? num : null;
}

/** A timestamp is a positive millisecond epoch representable by Date. */
export function coerceTimestamp(value: unknown): number | null {
  const num = coerceNumeric(value);
  return num !== null && num >= 1 && num <= MAX_TIMESTAMP_MS ? num : null;
}

export function coerceBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function coerceText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

const COERCERS: { [T in FieldType]: (value: unknown) => FieldValueFor<T> | null } = {
  percent: coercePercent,
  timestamp: coerceTimestamp,
  count: coerceNumeric,
  tokens: coerceNumeric,
  cost: coerceNumeric,
  bool: coerceBool,
  text: coerceText,
};

export function coerceFieldValue<T extends FieldType>(
  type: T,
  value: unknown,
): FieldValueFor<T> | null {
  return COERCERS[type](value);
}
