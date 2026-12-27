import { coercePercent, coerceText, coerceTimestamp } from "./fieldValues.js";

interface CodexWindow {
  usedPercent: number | null;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface CodexLimits {
  primary: CodexWindow | null;
  secondary: CodexWindow | null | undefined;
  planType: string | null;
  limitReached: boolean | null;
  available: number | null;
  expiresAt: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function millis(seconds: unknown): number | null {
  return typeof seconds === "number" ? coerceTimestamp(seconds * 1000) : null;
}

function parseWindow(raw: unknown): CodexWindow | null {
  if (!isRecord(raw)) return null;
  const minutes = raw.windowDurationMins;
  return {
    usedPercent: coercePercent(raw.usedPercent),
    windowDurationMins:
      typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null,
    resetsAt: millis(raw.resetsAt),
  };
}

export function parseCodexLimits(result: unknown): CodexLimits | null {
  if (!isRecord(result)) return null;
  const buckets = result.rateLimitsByLimitId;
  const limits = isRecord(buckets) && "codex" in buckets ? buckets.codex : result.rateLimits;
  if (!isRecord(limits) || (limits.limitId != null && limits.limitId !== "codex")) return null;
  const credits = result.rateLimitResetCredits;
  const count = isRecord(credits) ? credits.availableCount : null;
  const available =
    typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
  let expiresAt: number | null = null;
  if (available && isRecord(credits) && Array.isArray(credits.credits)) {
    for (const credit of credits.credits) {
      if (!isRecord(credit) || credit.status !== "available") continue;
      const expiry = millis(credit.expiresAt);
      if (expiry && (!expiresAt || expiry < expiresAt)) expiresAt = expiry;
    }
  }
  const reached = limits.rateLimitReachedType;
  return {
    primary: parseWindow(limits.primary),
    secondary: limits.secondary === null ? null : (parseWindow(limits.secondary) ?? undefined),
    planType: coerceText(limits.planType),
    limitReached: reached === null ? false : coerceText(reached) ? true : null,
    available,
    expiresAt,
  };
}
