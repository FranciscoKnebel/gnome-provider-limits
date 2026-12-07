import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { HttpError, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { monitorEnv } from "../helpers/monitor-source.js";
import { resolveCodexHome } from "../helpers/paths.js";
import { querySqlite } from "../helpers/sqlite.js";
import type { FieldResult, ReadOptions, ReaderResult } from "./base.js";
import { FieldStatus } from "./base.js";
import {
  codexWindowMinutes,
  type CodexLogRow,
  type CodexRateLimitsPayload,
  type CodexResetCredits,
  mergeResetCredits,
  normalizeCodexOauthPayload,
  normalizeCodexResetCredits,
  parseCodexLogBody,
  summarizeCodexResetCredits,
} from "./codexParser.js";
import { ScopedReader } from "./scoped.js";

const CODEX_ALL_PATHS_FAILED = "Codex: all paths failed. Run `codex login`.";
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const CODEX_RESET_CREDITS_URL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";
const WEEKLY_WINDOW_MINUTES = 7 * 24 * 60;

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

function isCodexLogRow(value: unknown): value is CodexLogRow {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class CodexReader extends ScopedReader<"codex"> {
  constructor(monitor: MonitorConfig<"codex">) {
    super(monitor, "Codex");
  }

  async read(_options?: ReadOptions): Promise<ReaderResult> {
    const pathsTried: string[] = [];

    return this._runRead(pathsTried, async (cancellable) => {
      // Path 1: OAuth API
      try {
        pathsTried.push("oauth-api");
        const auth = await this._readAuth(cancellable);
        this._assertActive(cancellable);
        if (auth) {
          const [payload, details] = await Promise.all([
            this._fetchUsage(auth.token, cancellable),
            this._fetchResetCredits(auth.token, auth.accountId, cancellable),
          ]);
          this._assertActive(cancellable);
          if (payload) {
            return this._finalizeResult(
              this._parsePayload(mergeResetCredits(payload, details), pathsTried),
              pathsTried,
              CODEX_ALL_PATHS_FAILED,
            );
          }
        }
      } catch (error) {
        this._assertActive(cancellable);
        logWarn("codex oauth-api failed", error);
      }

      // Path 2: disk fallback
      try {
        pathsTried.push("disk");
        const payload = await this._readFromDisk(cancellable);
        this._assertActive(cancellable);
        if (payload) {
          return this._finalizeResult(
            this._parsePayload(payload, pathsTried),
            pathsTried,
            CODEX_ALL_PATHS_FAILED,
          );
        }
      } catch (error) {
        this._assertActive(cancellable);
        logWarn("codex disk fallback failed", error);
      }

      return this._lastGoodOrError(CODEX_ALL_PATHS_FAILED, pathsTried);
    });
  }

  private _codexHome(): string {
    const home = GLib.get_home_dir();
    const env = monitorEnv(this.monitor, { CODEX_HOME: GLib.getenv("CODEX_HOME") }, home);
    return resolveCodexHome(env, home);
  }

  private async _readAuth(
    cancellable: Gio.Cancellable,
  ): Promise<{ token: string; accountId: string | null } | null> {
    const file = Gio.File.new_for_path(GLib.build_filenamev([this._codexHome(), "auth.json"]));
    const [contents] = await file.load_contents_async(cancellable);
    const text = new TextDecoder().decode(contents);
    const auth = JSON.parse(text) as unknown;
    if (!auth || typeof auth !== "object" || !("tokens" in auth)) return null;
    const tokens = auth.tokens;
    if (!tokens || typeof tokens !== "object" || !("access_token" in tokens)) return null;
    const tokensRecord = tokens as Record<string, unknown>;
    const token = tokensRecord.access_token;
    if (typeof token !== "string" || !token.trim()) return null;
    const accountId = tokensRecord.account_id;
    return {
      token,
      accountId: typeof accountId === "string" && accountId.trim() ? accountId : null,
    };
  }

  private async _fetchUsage(
    token: string,
    cancellable: Gio.Cancellable,
  ): Promise<CodexRateLimitsPayload | null> {
    const http = this._getHttp();

    try {
      const payload = await http.getJson(CODEX_USAGE_URL, {
        headers: { Authorization: `Bearer ${token}` },
        cancellable,
        noRedirect: true,
      });
      return normalizeCodexOauthPayload(payload);
    } catch (error) {
      // 401 means stale token; let the upper fallback chain try disk.
      if (error instanceof TokenError) {
        logWarn("codex oauth token rejected", error);
        return null;
      }
      if (error instanceof HttpError) {
        logWarn(`codex oauth http ${error.statusCode}`, error);
        return null;
      }
      throw error;
    }
  }

  private async _fetchResetCredits(
    token: string,
    accountId: string | null,
    cancellable: Gio.Cancellable,
  ): Promise<CodexResetCredits | null> {
    const http = this._getHttp();

    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (accountId) headers["ChatGPT-Account-ID"] = accountId;
      const payload = await http.getJson(CODEX_RESET_CREDITS_URL, {
        headers,
        cancellable,
        noRedirect: true,
      });
      return normalizeCodexResetCredits(payload);
    } catch (error) {
      if (cancellable.is_cancelled()) return null;
      logWarn("codex reset-credits failed", error);
      return null;
    }
  }

  private async _readFromDisk(
    cancellable: Gio.Cancellable,
  ): Promise<CodexRateLimitsPayload | null> {
    const rows = await querySqlite(
      GLib.build_filenamev([this._codexHome(), "logs_2.sqlite"]),
      "SELECT feedback_log_body FROM logs WHERE feedback_log_body LIKE '%codex.rate_limits%' ORDER BY ts DESC LIMIT 1",
      { timeoutSeconds: 5, cancellable },
    );

    const firstRow: unknown = Array.isArray(rows) ? rows[0] : undefined;
    const body =
      isCodexLogRow(firstRow) && typeof firstRow.feedback_log_body === "string"
        ? firstRow.feedback_log_body
        : null;
    if (!body) return null;

    return parseCodexLogBody(body);
  }

  private _parsePayload(
    payload: CodexRateLimitsPayload,
    pathsTried: readonly string[],
  ): ReaderResult {
    const rl = payload.rate_limits;
    if (!rl) {
      return this._errorResult("Codex: no rate_limits in payload.", pathsTried);
    }

    const fields: FieldResult[] = [];
    const weeklyInPrimary =
      !rl.secondary && codexWindowMinutes(rl.primary) === WEEKLY_WINDOW_MINUTES;

    const windows = [
      {
        names: {
          used: "used_percent_primary",
          remaining: "remaining_percent_primary",
          reset: "reset_at_primary",
          minutes: "window_minutes_primary",
        },
        data: weeklyInPrimary ? null : rl.primary,
        absentStatus: weeklyInPrimary ? FieldStatus.NOT_APPLICABLE : FieldStatus.UNAVAILABLE,
      },
      {
        names: {
          used: "used_percent_secondary",
          remaining: "remaining_percent_secondary",
          reset: "reset_at_secondary",
          minutes: "window_minutes_secondary",
        },
        data: weeklyInPrimary ? rl.primary : rl.secondary,
        absentStatus: FieldStatus.UNAVAILABLE,
      },
    ] as const;

    for (const { names, data, absentStatus } of windows) {
      if (!data) {
        fields.push(
          ...this._makeAbsentWindowFields(names, absentStatus),
          this._makeField(names.minutes, null, absentStatus),
        );
        continue;
      }
      fields.push(
        ...this._makeWindowFields(names, data),
        this._makeField(names.minutes, codexWindowMinutes(data), FieldStatus.OK),
      );
    }

    fields.push(
      this._makeField(
        "limit_reached",
        rl.limit_reached ?? null,
        typeof rl.limit_reached === "boolean" ? FieldStatus.OK : FieldStatus.UNAVAILABLE,
      ),
    );
    fields.push(
      this._makeField(
        "plan_type",
        payload.plan_type ?? null,
        payload.plan_type ? FieldStatus.OK : FieldStatus.UNAVAILABLE,
      ),
    );
    fields.push(...this._makeResetCreditFields(payload.reset_credits));

    return this._classifyResult(fields, pathsTried, "Codex");
  }

  private _makeResetCreditFields(
    resetCredits: CodexResetCredits | null | undefined,
  ): FieldResult[] {
    const summary = summarizeCodexResetCredits(resetCredits);
    const expireStatus = summary.expiresAt !== null ? FieldStatus.OK : FieldStatus.UNAVAILABLE;
    return [
      this._makeField(
        "reset_credits_available",
        summary.available,
        summary.available !== null ? FieldStatus.OK : FieldStatus.UNAVAILABLE,
      ),
      this._makeField("reset_credits_expire_at", summary.expiresAt, expireStatus),
    ];
  }
}
