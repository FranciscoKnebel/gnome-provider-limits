import { coercePercent, coerceTimestamp } from "./fieldValues.js";

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function parseWindow(raw: unknown, now: number) {
  if (!isRecord(raw)) return null;
  const used = coercePercent(raw.used_percentage);
  const reset = typeof raw.resets_at === "number" ? coerceTimestamp(raw.resets_at * 1000) : null;
  if (used === null || (raw.resets_at != null && (!reset || reset <= now))) return null;
  return { used_percent: used, reset_at: reset };
}

export function parseClaudeStatusLine(raw: unknown, now: number) {
  if (!isRecord(raw) || !isRecord(raw.rate_limits)) return null;
  const session = parseWindow(raw.rate_limits.five_hour, now);
  const weekly = parseWindow(raw.rate_limits.seven_day, now);
  return session || weekly ? { session, weekly } : null;
}
