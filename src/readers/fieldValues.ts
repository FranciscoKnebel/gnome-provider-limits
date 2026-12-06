import type { FieldType } from "./fieldTypes.js";

export type FieldValue = number | boolean | string;

export function coerceNumeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function coercePercent(value: unknown): number | null {
  const num = coerceNumeric(value);
  return num !== null && num >= 0 && num <= 100 ? num : null;
}

export function coerceTimestamp(value: unknown): number | null {
  const num = coerceNumeric(value);
  return num !== null && num > 0 ? num : null;
}

export function coerceBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function coerceText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

const COERCERS: Record<FieldType, (value: unknown) => FieldValue | null> = {
  percent: coercePercent,
  timestamp: coerceTimestamp,
  count: coerceNumeric,
  tokens: coerceNumeric,
  cost: coerceNumeric,
  bool: coerceBool,
  text: coerceText,
};

export function coerceFieldValue(type: FieldType, value: unknown): FieldValue | null {
  return COERCERS[type](value);
}
