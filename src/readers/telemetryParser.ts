import type { UsageMode } from "../helpers/monitor-identity.js";
import { coerceNumeric, coercePercent } from "./fieldValues.js";
import { parseManualUsage } from "./manualParser.js";

function amount(value: unknown): number | null {
  const number = coerceNumeric(value);
  return number !== null && number >= 0 ? number : null;
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw);
}

export function parseUsageReading(
  raw: unknown,
  mode: UsageMode,
  now: number,
  provider: "grok" | "cursor",
) {
  if (!isRecord(raw)) return null;
  if (mode === "manual") {
    if ("source" in raw && raw.source !== "manual") return null;
    const manual = parseManualUsage(raw, now);
    return (
      manual && {
        ...manual,
        source: "local disk",
        totalTokens: null,
        reportedCost: null,
        includedSpend: null,
        overallSpend: null,
      }
    );
  }

  if (raw.source !== mode) return null;
  const common = {
    resetAt: null,
    plan: null,
    prepaidBalance: null,
    unifiedBilling: null,
    remainingCredits: null,
    limitReached: null,
  };
  if (mode === "enterprise") {
    const usage = {
      usedPercent: coercePercent(raw.includedPercentUsed),
      usedPercentAuto: provider === "cursor" ? coercePercent(raw.autoPercentUsed) : null,
      usedPercentApi: provider === "cursor" ? coercePercent(raw.apiPercentUsed) : null,
      spendLimitUsed: amount(raw.onDemandSpend),
      includedSpend: amount(raw.includedSpend),
      overallSpend: amount(raw.overallSpend),
    };
    if (!Object.values(usage).some((value) => value !== null)) return null;
    return { ...common, ...usage, source: "Enterprise API", totalTokens: null, reportedCost: null };
  }

  const totalTokens = amount(raw.totalTokens);
  if (totalTokens === null || !Number.isSafeInteger(totalTokens)) return null;
  return {
    ...common,
    totalTokens,
    reportedCost: amount(raw.reportedCost),
    source: mode === "sdk" ? "Agent SDK" : "CSV / JSON",
    usedPercent: null,
    usedPercentAuto: null,
    usedPercentApi: null,
    spendLimitUsed: null,
    includedSpend: null,
    overallSpend: null,
  };
}
