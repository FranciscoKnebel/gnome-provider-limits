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

const WINDOW_BY_BUCKET: ReadonlyMap<string, GoogleWindowId> = new Map([
  ["gemini-5h", "session"],
  ["gemini-weekly", "weekly"],
  ["3p-5h", "thirdPartySession"],
  ["3p-weekly", "thirdPartyWeekly"],
]);

function parseReset(value: unknown, remaining: number): GoogleWindowReset {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (at > 0) return { state: "present", at };
  if (remaining === 1 && (value === undefined || at === 0)) return { state: "idle" };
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

function preferWindow(current: GoogleWindow, next: ReportedWindow): ReportedWindow {
  if (current.state !== "present") return next;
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

  const unavailable = { state: "unavailable" } as const;
  const windows: Record<GoogleWindowId, GoogleWindow> = {
    session: unavailable,
    weekly: unavailable,
    thirdPartySession: unavailable,
    thirdPartyWeekly: unavailable,
  };
  for (const group of data.groups) {
    if (!isRecord(group) || !Array.isArray(group.buckets)) continue;
    for (const bucket of group.buckets) {
      if (!isRecord(bucket) || typeof bucket.id !== "string") continue;
      const id = WINDOW_BY_BUCKET.get(bucket.id);
      if (!id) continue;
      const parsed = parseBucket(bucket);
      if (parsed) windows[id] = preferWindow(windows[id], parsed);
    }
  }
  if (GOOGLE_WINDOW_IDS.every((id) => windows[id].state === "unavailable")) return null;

  let limitReached: boolean | null = null;
  for (const window of Object.values(windows)) {
    if (window.state === "present") {
      limitReached = limitReached === true || window.usedPercent === 100;
    }
  }
  return { ...windows, limitReached };
}
