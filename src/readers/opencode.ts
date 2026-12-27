import type Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { RateLimitError, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { monitorDataDir, monitorStateDir } from "../helpers/monitor-source.js";
import { querySqlite } from "../helpers/sqlite.js";
import type { FieldResult, ReadOptions, ReaderResult } from "./base.js";
import { FieldStatus } from "./base.js";
import {
  type OpenCodeDbRow,
  type OpenCodeDiskTelemetry,
  type OpenCodeSourceFailure,
  type OpenCodeUsage,
  normalizeOpenCodeDbRow,
  normalizeOpenCodeUsagePayload,
  openCodePartialError,
} from "./opencodeParser.js";
import { ScopedReader } from "./scoped.js";

const OPENCODE_USAGE_URL = "https://opencode.ai/inference/go/v1/usage";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function firstRecord(value: unknown): Record<string, unknown> | null {
  if (!Array.isArray(value)) return null;
  const first: unknown = value[0];
  return isRecord(first) ? first : null;
}

function asDbRow(row: Record<string, unknown> | null): OpenCodeDbRow | null {
  if (!row) return null;
  return {
    sessions_count: typeof row.sessions_count === "number" ? row.sessions_count : null,
    total_cost: typeof row.total_cost === "number" ? row.total_cost : null,
  };
}

export interface GoApiPause {
  until: number;
  status: number;
}

function pauseMessage(status: number): string {
  if (status === 429)
    return _("OpenCode Go request limit reached (HTTP 429). Waiting before retrying.");
  return _("OpenCode Go rejected the API key (HTTP %s).").replace("%s", String(status));
}

export class OpenCodeReader extends ScopedReader<"opencode"> {
  private _recent: ReaderResult | null = null;
  private _nextRead = 0;

  constructor(
    monitor: MonitorConfig<"opencode">,
    private readonly pause: GoApiPause = { until: 0, status: 0 },
  ) {
    super(monitor, "OpenCode");
  }

  async read(options?: ReadOptions): Promise<ReaderResult> {
    const pathsTried = ["usage-api", "disk"];
    const unavailable = _(
      "OpenCode Go limits require a Go API key in PROVIDER_LIMITS_GO_API_KEY and the default state directory.",
    );

    return this._runRead(pathsTried, async (cancellable) => {
      const now = GLib.get_monotonic_time();
      const localOnly = !!monitorStateDir(this.monitor, GLib.get_home_dir());
      const paused = !localOnly && now < this.pause.until;
      if (!paused && this._recent && !options?.force && now < this._nextRead) return this._recent;
      const [usageOutcome, telemetryOutcome] = await Promise.allSettled([
        paused ? Promise.resolve(null) : this._readUsage(cancellable),
        this._readDiskTelemetry(cancellable),
      ]);
      this._assertActive(cancellable);

      const failures: OpenCodeSourceFailure[] = [];
      let usage: OpenCodeUsage | null = null;
      let telemetry: OpenCodeDiskTelemetry | null = null;

      if (usageOutcome.status === "fulfilled") {
        usage = usageOutcome.value;
      } else {
        const error: unknown = usageOutcome.reason;
        failures.push({ source: "usage-api", reason: error });
        logWarn("opencode usage-api failed", usageOutcome.reason);
      }

      if (telemetryOutcome.status === "fulfilled") {
        telemetry = telemetryOutcome.value;
      } else {
        failures.push({ source: "disk", reason: telemetryOutcome.reason });
        logWarn("opencode disk read failed", telemetryOutcome.reason);
      }

      const finished = GLib.get_monotonic_time();
      const blocked = !localOnly && finished < this.pause.until && !usage;
      const lastError = blocked
        ? pauseMessage(this.pause.status)
        : !usage && !failures.length
          ? unavailable
          : openCodePartialError(usage !== null, telemetry !== null, failures);
      this._nextRead = blocked ? this.pause.until : finished + 300 * 1_000_000;
      this._recent =
        usage || telemetry
          ? this._finalizeResult(
              this._parseResult(usage, telemetry, pathsTried, lastError ?? undefined),
              pathsTried,
              unavailable,
            )
          : blocked
            ? this._errorResult(lastError ?? unavailable, pathsTried)
            : this._lastGoodOrError(lastError ?? unavailable, pathsTried);
      return this._recent;
    });
  }

  private _dataDir(): string {
    return monitorDataDir(
      this.monitor,
      { XDG_DATA_HOME: GLib.getenv("XDG_DATA_HOME") },
      GLib.get_home_dir(),
    );
  }

  private async _readUsage(cancellable: Gio.Cancellable): Promise<OpenCodeUsage | null> {
    if (monitorStateDir(this.monitor, GLib.get_home_dir())) return null;
    const key = GLib.getenv("PROVIDER_LIMITS_GO_API_KEY")?.trim();
    if (!key || /\s/.test(key)) return null;
    this._assertActive(cancellable);
    try {
      const payload = await this._getHttp().getJson(OPENCODE_USAGE_URL, {
        headers: { Authorization: `Bearer ${key}` },
        cancellable,
        noRedirect: true,
        retries: 0,
      });
      return normalizeOpenCodeUsagePayload(payload);
    } catch (error) {
      // Another Refresh may start while this read is still waiting for SQLite.
      if (error instanceof TokenError || error instanceof RateLimitError) {
        const until =
          error instanceof TokenError
            ? Infinity
            : GLib.get_monotonic_time() + Math.max(300, error.retryAfterSeconds ?? 0) * 1_000_000;
        if (until > this.pause.until) {
          this.pause.status = error.statusCode;
          this.pause.until = until;
        }
      }
      throw error;
    }
  }

  private async _readDiskTelemetry(
    cancellable: Gio.Cancellable,
  ): Promise<OpenCodeDiskTelemetry | null> {
    const dbPath = GLib.build_filenamev([this._dataDir(), "opencode.db"]);
    const queryOptions = { timeoutSeconds: 5, cancellable };
    const [sessions, costs] = await Promise.all([
      querySqlite(dbPath, "SELECT COUNT(*) AS sessions_count FROM session", queryOptions),
      querySqlite(
        dbPath,
        `
        SELECT COALESCE(SUM(CASE WHEN json_extract(data, '$.role') = 'assistant'
          AND json_type(data, '$.cost') IN ('integer', 'real')
          AND json_extract(data, '$.cost') >= 0
          THEN json_extract(data, '$.cost') END), 0) AS total_cost
        FROM message WHERE json_valid(data)
      `,
        queryOptions,
      ),
    ]);
    const sessionRow = asDbRow(firstRecord(sessions));
    const costRow = asDbRow(firstRecord(costs));
    if (!sessionRow && !costRow) return null;
    return normalizeOpenCodeDbRow({
      sessions_count: sessionRow?.sessions_count ?? null,
      total_cost: costRow?.total_cost ?? null,
    });
  }

  private _parseResult(
    usage: OpenCodeUsage | null,
    telemetry: OpenCodeDiskTelemetry | null,
    pathsTried: readonly string[],
    lastError?: string,
  ): ReaderResult {
    const fields: FieldResult[] = [];

    const windows = [
      {
        names: {
          used: "used_percent_rolling",
          remaining: "remaining_percent_rolling",
          reset: "reset_at_rolling",
        },
        data: usage?.rolling,
      },
      {
        names: {
          used: "used_percent_weekly",
          remaining: "remaining_percent_weekly",
          reset: "reset_at_weekly",
        },
        data: usage?.weekly,
      },
      {
        names: {
          used: "used_percent_monthly",
          remaining: "remaining_percent_monthly",
          reset: "reset_at_monthly",
        },
        data: usage?.monthly,
      },
    ] as const;

    for (const { names, data } of windows) {
      fields.push(
        ...this._makeWindowFields(
          names,
          data ? { used_percent: data.percent, reset_at: data.reset_at } : null,
        ),
      );
    }

    const limitReached = usage ? windows.some(({ data }) => data?.status === "rate-limited") : null;
    fields.push(this._makeField("limit_reached", limitReached, FieldStatus.OK));
    fields.push(this._makeField("total_cost", telemetry?.totalCost ?? null, FieldStatus.OK));
    fields.push(
      this._makeField("sessions_count", telemetry?.sessionsCount ?? null, FieldStatus.OK),
    );
    fields.push(
      this._makeField(
        "usage_source",
        usage ? "opencode.ai usage API" : telemetry ? "local disk" : null,
        FieldStatus.OK,
      ),
    );

    return this._classifyResult(fields, pathsTried, "OpenCode", lastError);
  }
}
