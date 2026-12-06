import { maskSecrets } from "../helpers/log.js";
import { coerceNumeric } from "./fieldValues.js";
import { epochSeconds } from "./providerNumbers.js";

export interface OpenCodeDbRow {
  total_cost: number | null;
  sessions_count: number | null;
}

export interface OpenCodeDiskTelemetry {
  totalCost: number | null;
  sessionsCount: number | null;
}

export interface OpenCodeUsageWindow {
  status: string | null;
  percent: number | null;
  reset_at: number | null;
}

export interface OpenCodeUsage {
  rolling: OpenCodeUsageWindow | null;
  weekly: OpenCodeUsageWindow | null;
  monthly: OpenCodeUsageWindow | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** The OpenCode Go API may encode numbers as strings; blank strings are not numbers. */
function numericOrNumericString(value: unknown): number | null {
  const num = coerceNumeric(value);
  if (num !== null) return num;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function timestampSeconds(value: unknown): number | null {
  const seconds = numericOrNumericString(value);
  if (seconds !== null && seconds > 0) return Math.floor(epochSeconds(seconds));

  if (typeof value === "string" && value.trim() !== "") {
    const parsedMs = Date.parse(value);
    return Number.isFinite(parsedMs) && parsedMs > 0 ? Math.floor(parsedMs / 1000) : null;
  }
  return null;
}

export function normalizeOpenCodeDbRow(
  row: OpenCodeDbRow | null | undefined,
): OpenCodeDiskTelemetry {
  if (!row) return { totalCost: null, sessionsCount: null };
  return {
    totalCost: numericOrNumericString(row.total_cost),
    sessionsCount: numericOrNumericString(row.sessions_count),
  };
}

export interface OpenCodeSourceFailure {
  source: string;
  reason: unknown;
}

export function openCodePartialError(
  hasUsage: boolean,
  hasTelemetry: boolean,
  failures: readonly OpenCodeSourceFailure[],
): string | null {
  if (hasUsage && hasTelemetry) return null;
  if (failures.length > 0) {
    return failures
      .map(
        (failure) =>
          `${failure.source}: ${maskSecrets(
            failure.reason instanceof Error ? failure.reason.message : String(failure.reason),
          )}`,
      )
      .join("; ");
  }
  return hasUsage ? "disk: no data" : "usage-api: no data";
}

export function parseOpenCodeAuthKey(text: string): string | null {
  let auth: unknown;
  try {
    auth = JSON.parse(text) as unknown;
  } catch {
    return null;
  }

  if (!isRecord(auth) || !isRecord(auth["opencode-go"])) return null;

  const provider = auth["opencode-go"];
  const key = provider.key ?? provider.access;
  return typeof key === "string" && key.trim() ? key.trim() : null;
}

export function parseOpenCodeCredential(text: string): string | null {
  let credential: unknown;
  try {
    credential = JSON.parse(text) as unknown;
  } catch {
    return null;
  }

  if (!isRecord(credential)) return null;
  const token = credential.access ?? credential.key;
  return typeof token === "string" && token.trim() ? token.trim() : null;
}

function normalizeWindow(value: unknown): OpenCodeUsageWindow | null {
  if (!isRecord(value)) return null;

  const status =
    typeof value.status === "string" && value.status.trim() ? value.status.trim() : null;
  const percent = numericOrNumericString(value.percent);
  const resetAt = timestampSeconds(value.resetsAt);

  if (status === null && percent === null && resetAt === null) return null;

  return { status, percent, reset_at: resetAt };
}

export function normalizeOpenCodeUsagePayload(raw: unknown): OpenCodeUsage | null {
  if (!isRecord(raw)) return null;

  const usage = isRecord(raw.usage) ? raw.usage : raw;
  const rolling = normalizeWindow(usage.rolling);
  const weekly = normalizeWindow(usage.weekly);
  const monthly = normalizeWindow(usage.monthly);

  if (!rolling && !weekly && !monthly) return null;

  return { rolling, weekly, monthly };
}
