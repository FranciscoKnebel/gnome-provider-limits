import {
  coerceBool,
  coerceNumeric,
  coercePercent,
  coerceText,
  coerceTimestamp,
} from "./fieldValues.js";

function cost(value: unknown): number | null {
  const n = coerceNumeric(value);
  return n !== null && n >= 0 ? n : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseManualUsage(data: unknown, now: number) {
  if (!isRecord(data)) return null;
  const usedPercent = coercePercent(data.usedPercent);
  const resetAt = coerceTimestamp(data.resetAt);
  if (usedPercent === null || (data.resetAt != null && (!resetAt || resetAt <= now))) return null;
  return {
    usedPercent,
    resetAt,
    plan: coerceText(data.plan),
    prepaidBalance: cost(data.prepaidBalance),
    unifiedBilling: coerceBool(data.unifiedBilling),
    usedPercentAuto: coercePercent(data.usedPercentAuto),
    usedPercentApi: coercePercent(data.usedPercentApi),
    remainingCredits: cost(data.remainingCredits),
    spendLimitUsed: cost(data.spendLimitUsed),
    limitReached: coerceBool(data.limitReached),
  };
}
