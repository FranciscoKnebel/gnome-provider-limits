export const GOOGLE_WINDOW_IDS = [
  "session",
  "weekly",
  "thirdPartySession",
  "thirdPartyWeekly",
] as const;

export type GoogleWindowId = (typeof GOOGLE_WINDOW_IDS)[number];

export type GoogleWindow =
  | { readonly state: "present"; readonly usedPercent: number; readonly reset: GoogleWindowReset }
  | { readonly state: "disabled" }
  | { readonly state: "unavailable" };

type GoogleWindowReset =
  | { readonly state: "present"; readonly at: number }
  | { readonly state: "idle" }
  | { readonly state: "missing" };

export type GoogleUsage = Readonly<Record<GoogleWindowId, GoogleWindow>> & {
  readonly limitReached: boolean | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const AGGREGATE_BUCKETS: ReadonlyMap<string, GoogleWindowId> = new Map([
  ["gemini-5h", "session"],
  ["gemini-weekly", "weekly"],
  ["3p-5h", "thirdPartySession"],
  ["3p-weekly", "thirdPartyWeekly"],
]);

function splitBucketWindow(id: string): GoogleWindowId | undefined {
  const match = /^(gemini|3p|claude|gpt)-.+-(5h|weekly)$/.exec(id);
  if (!match) return undefined;
  const family = match[1] === "gemini" ? "gemini" : "3p";
  return AGGREGATE_BUCKETS.get(`${family}-${match[2]}`);
}

function parseReset(value: unknown, remaining: number): GoogleWindowReset {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (at > 0) return { state: "present", at };
  if (remaining === 1 && at === 0) return { state: "idle" };
  return { state: "missing" };
}

type ReportedWindow = Exclude<GoogleWindow, { state: "unavailable" }>;

function parseBucket(bucket: Record<string, unknown>): ReportedWindow | null {
  if (bucket.disabled === true) return { state: "disabled" };
  const remaining = bucket.remaining_fraction;
  if (
    typeof remaining !== "number" ||
    !Number.isFinite(remaining) ||
    remaining < 0 ||
    remaining > 1
  )
    return null;
  return {
    state: "present",
    usedPercent: (1 - remaining) * 100,
    reset: parseReset(bucket.reset_time, remaining),
  };
}

function preferWindow(current: ReportedWindow | undefined, next: ReportedWindow): ReportedWindow {
  if (!current || current.state === "disabled") return next;
  if (next.state === "disabled") return current;
  if (current.usedPercent !== next.usedPercent) {
    return current.usedPercent > next.usedPercent ? current : next;
  }
  if (current.reset.state === "present" && next.reset.state === "present") {
    return current.reset.at <= next.reset.at ? current : next;
  }
  if (current.reset.state === "missing") return next;
  return next.reset.state === "present" ? next : current;
}

export function parseGoogleUsage(stdout: string): GoogleUsage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.status !== "SUCCESS" || !isRecord(raw.command)) return null;
  const { name, data } = raw.command;
  if (name !== "usage" || !isRecord(data) || !Array.isArray(data.groups)) return null;

  const aggregates = new Map<GoogleWindowId, ReportedWindow>();
  const splits = new Map<GoogleWindowId, ReportedWindow>();
  for (const group of data.groups) {
    if (!isRecord(group) || !Array.isArray(group.buckets)) continue;
    for (const bucket of group.buckets) {
      if (!isRecord(bucket) || typeof bucket.id !== "string") continue;
      const aggregate = AGGREGATE_BUCKETS.get(bucket.id);
      const window = aggregate ?? splitBucketWindow(bucket.id);
      if (!window) continue;
      const parsed = parseBucket(bucket);
      if (!parsed) continue;
      const target = aggregate ? aggregates : splits;
      target.set(window, preferWindow(target.get(window), parsed));
    }
  }
  if (aggregates.size === 0 && splits.size === 0) return null;

  const unavailable = { state: "unavailable" } as const;
  const windows: Record<GoogleWindowId, GoogleWindow> = {
    session: unavailable,
    weekly: unavailable,
    thirdPartySession: unavailable,
    thirdPartyWeekly: unavailable,
  };
  let limitReached: boolean | null = null;
  for (const id of GOOGLE_WINDOW_IDS) {
    const window = aggregates.get(id) ?? splits.get(id) ?? unavailable;
    windows[id] = window;
    if (window.state === "present") {
      limitReached = limitReached === true || window.usedPercent === 100;
    }
  }
  return { ...windows, limitReached };
}
