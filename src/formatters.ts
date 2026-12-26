import type { FieldType, FieldZone } from "./readers/fieldTypes.js";
import type { FieldValue } from "./readers/fieldValues.js";

const UNAVAILABLE = "—";

export interface FormatFieldOptions {
  type: FieldType;
  value: FieldValue | null;
  zone: FieldZone;
  locale: string;
  now?: number;
  t?: (s: string) => string;
}

export function formatField(options: FormatFieldOptions): string {
  const { type, value, zone, t } = options;
  const tr = t ?? ((s: string) => s);
  if (value === null) return UNAVAILABLE;

  switch (type) {
    case "percent":
      return formatPercent(value, zone);
    case "timestamp":
      return formatTimestamp(Number(value), zone, options.locale, tr, options.now ?? Date.now());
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
      return UNAVAILABLE;
  }
}

function formatPercent(value: FieldValue, _zone: FieldZone): string {
  return `${Math.round(Number(value))}%`;
}

function formatTimestamp(
  ms: number,
  zone: FieldZone,
  locale: string,
  tr: (s: string) => string,
  now: number,
): string {
  const diffSec = Math.round((ms - now) / 1000);
  if (diffSec > -60 && diffSec < 60) return tr("now");
  if (diffSec < 0) return formatAbsoluteTimestamp(ms, locale);

  const relative = formatRelative(diffSec, zone, tr);
  if (zone === "panel") {
    try {
      const date = new Date(ms);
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
  // Only future values >= 60 reach this renderer.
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

function formatTokens(value: FieldValue, zone: FieldZone, locale: string): string {
  const num = Number(value);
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

function formatCost(value: FieldValue, locale: string): string {
  const num = Number(value);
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

function formatCount(value: FieldValue, locale: string): string {
  const num = Number(value);
  try {
    return new Intl.NumberFormat(locale).format(Math.round(num));
  } catch {
    return String(Math.round(num));
  }
}

function formatBool(value: FieldValue, zone: FieldZone, tr: (s: string) => string): string {
  if (zone === "status") {
    return value ? "✓" : "✗";
  }
  return value ? tr("yes") : tr("no");
}

function formatText(value: FieldValue, zone: FieldZone): string {
  const str = String(value);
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
  if (!Number.isFinite(ms)) return UNAVAILABLE;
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
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day} ${hh}:${mm}`;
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
