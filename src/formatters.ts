import type { FieldType, FieldZone } from "./readers/base.js";

export interface FormatFieldOptions {
  type: FieldType;
  value: unknown;
  zone: FieldZone;
  locale: string;
  t?: (s: string) => string;
}

export function formatField(options: FormatFieldOptions): string {
  const { type, value, zone, t } = options;
  const tr = t ?? ((s: string) => s);

  if (value === null || value === undefined) {
    return "—";
  }

  switch (type) {
    case "percent":
      return formatPercent(value, zone);
    case "timestamp":
      return formatTimestamp(value, zone, options.locale, tr);
    case "tokens":
      return formatTokens(value, zone, options.locale);
    case "cost":
      return formatCost(value, options.locale);
    case "count":
      return formatCount(value, options.locale);
    case "bool":
      return formatBool(value, zone, tr);
    case "text":
      return formatText(value, zone);
    default:
      return typeof value === "string" ? value : (JSON.stringify(value) ?? "—");
  }
}

function formatPercent(value: unknown, _zone: FieldZone): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  const rounded = Math.round(num);
  return `${rounded}%`;
}

function formatTimestamp(
  value: unknown,
  zone: FieldZone,
  locale: string,
  tr: (s: string) => string,
): string {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return "—";

  // APIs return Unix seconds; Date.now() uses ms. Normalize to ms.
  const num = raw < 1e12 ? raw * 1000 : raw;
  const now = Date.now();
  const diffSec = Math.round((num - now) / 1000);

  if (diffSec > -60 && diffSec < 60) return tr("now");
  if (diffSec < 0) return formatAbsoluteTimestamp(num, locale);

  const relative = formatRelative(diffSec, zone, tr);
  if (zone === "panel") {
    try {
      const date = new Date(num);
      const abs = date.toLocaleString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      });
      return `${relative} (${abs})`;
    } catch {
      return relative;
    }
  }
  return relative;
}

function formatRelative(seconds: number, zone: FieldZone, tr: (s: string) => string): string {
  // The caller handles "now" and past values; this only runs for future values >= 60.
  const sep = zone === "status" ? "" : " ";
  const mins = Math.floor(seconds / 60);
  const hours = Math.floor(seconds / 3600);
  const days = Math.floor(seconds / 86400);
  const weeks = Math.floor(seconds / 604800);

  const hourSuffix = tr("h");
  const minuteSuffix = tr("m");
  const daySuffix = tr("d");
  const weekSuffix = tr("w");

  if (seconds < 3600) return `${mins}${minuteSuffix}`;
  if (seconds < 86400) {
    const m = mins % 60;
    return m > 0 ? `${hours}${hourSuffix}${sep}${m}${minuteSuffix}` : `${hours}${hourSuffix}`;
  }
  if (seconds < 604800) {
    const h = hours % 24;
    return h > 0 ? `${days}${daySuffix}${sep}${h}${hourSuffix}` : `${days}${daySuffix}`;
  }
  const d = days % 7;
  return d > 0 ? `${weeks}${weekSuffix}${sep}${d}${daySuffix}` : `${weeks}${weekSuffix}`;
}

function formatTokens(value: unknown, zone: FieldZone, locale: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";

  const abs = Math.abs(num);
  const suffix = abs >= 1e9 ? "G" : abs >= 1e6 ? "M" : abs >= 1e3 ? "K" : "";
  const divisor = abs >= 1e9 ? 1e9 : abs >= 1e6 ? 1e6 : abs >= 1e3 ? 1e3 : 1;

  if (suffix === "") {
    return String(Math.round(num));
  }

  const scaled = num / divisor;
  const formatted = abs >= 100 * divisor ? Math.round(scaled).toString() : scaled.toFixed(1);

  if (zone === "panel") {
    try {
      return `${num.toLocaleString(locale)} (${formatted}${suffix})`;
    } catch {
      return `${Math.round(num)} (${formatted}${suffix})`;
    }
  }
  return `${formatted}${suffix}`;
}

function formatCost(value: unknown, locale: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `$${num.toFixed(2)}`;
  }
}

function formatCount(value: unknown, locale: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";

  try {
    return new Intl.NumberFormat(locale).format(Math.round(num));
  } catch {
    return String(Math.round(num));
  }
}

function formatBool(value: unknown, zone: FieldZone, tr: (s: string) => string): string {
  if (zone === "status") {
    return value ? "✓" : "✗";
  }
  return value ? tr("yes") : tr("no");
}

function formatText(value: unknown, zone: FieldZone): string {
  const str = typeof value === "string" ? value : (JSON.stringify(value) ?? "—");
  if (zone !== "status") return str;

  const chars =
    typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter().segment(str), (part) => part.segment)
      : Array.from(str);
  return chars.length > 10 ? `${chars.slice(0, 8).join("")}…` : str;
}

/**
 * Absolute (non-relative) timestamp for `Last Refresh At` and per-provider
 * `Last Updated` labels in the panel. Shows time only when on the same day,
 * otherwise date + time.
 */
export function formatAbsoluteTimestamp(ms: number, locale: string): string {
  if (!Number.isFinite(ms)) return "—";
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  try {
    if (sameDay) {
      return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    }
    return date.toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return `${date.toISOString().slice(0, 10)} ${hh}:${mm}`;
  }
}

export function formatTimestampTemplate(
  template: string,
  timestamp: number | null,
  locale: string,
): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return "";
  return template.replace("%s", formatAbsoluteTimestamp(timestamp, locale));
}
