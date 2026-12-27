import GLib from "gi://GLib";

import { readCodexLimits } from "../helpers/codexAppServer.js";
import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { monitorEnv } from "../helpers/monitor-source.js";
import { expandHomePath, resolveCodexHome } from "../helpers/paths.js";
import { type FieldResult, FieldStatus, type ReadOptions, type ReaderResult } from "./base.js";
import { type CodexLimits, parseCodexLimits } from "./codexParser.js";
import { ScopedReader } from "./scoped.js";

export class CodexReader extends ScopedReader<"codex"> {
  private _recent: ReaderResult | null = null;
  private _nextRead = 0;

  constructor(
    monitor: MonitorConfig<"codex">,
    private readonly version = "dev",
  ) {
    super(monitor, "Codex");
  }

  read(options?: ReadOptions): Promise<ReaderResult> {
    const paths = ["app-server"];
    return this._runRead(paths, async (cancellable) => {
      if (!options?.force && this._recent && GLib.get_monotonic_time() < this._nextRead)
        return this._recent;
      const home = GLib.get_home_dir();
      const env = monitorEnv(this.monitor, { CODEX_HOME: GLib.getenv("CODEX_HOME") }, home);
      const executable = expandHomePath(this.monitor.cliPath.trim(), home) || "codex";
      const result = await readCodexLimits(
        executable,
        home,
        resolveCodexHome(env, home),
        this.version,
        cancellable,
      ).catch(() => null);
      this._assertActive(cancellable);
      const limits = parseCodexLimits(result);
      this._recent = limits
        ? this._parsePayload(limits, paths)
        : this._errorResult(
            _("Codex limits unavailable. Check the CLI and sign in with Codex."),
            paths,
          );
      this._nextRead = GLib.get_monotonic_time() + 5 * 60 * 1_000_000;
      return this._recent;
    });
  }

  private _parsePayload(limits: CodexLimits, paths: readonly string[]): ReaderResult {
    const fields: FieldResult[] = [];
    const weeklyOnly = !limits.secondary && limits.primary?.windowDurationMins === 7 * 24 * 60;
    for (const id of ["primary", "secondary"] as const) {
      const window = weeklyOnly ? limits.primary : limits[id];
      const names = {
        used: `used_percent_${id}`,
        remaining: `remaining_percent_${id}`,
        reset: `reset_at_${id}`,
      } as const;
      if (
        (weeklyOnly && id === "primary") ||
        (id === "secondary" && window === null && limits.primary?.usedPercent != null)
      ) {
        fields.push(
          ...this._makeAbsentWindowFields(names, FieldStatus.NOT_APPLICABLE),
          this._makeField(`window_minutes_${id}`, null, FieldStatus.NOT_APPLICABLE),
        );
        continue;
      }
      fields.push(
        ...this._makeWindowFields(names, {
          used_percent: window?.usedPercent,
          reset_at: window?.resetsAt,
        }),
        this._makeField(`window_minutes_${id}`, window?.windowDurationMins, FieldStatus.OK),
      );
    }
    fields.push(
      this._makeOptionalField("limit_reached", limits.limitReached),
      this._makeOptionalField("plan_type", limits.planType),
      this._makeOptionalField("reset_credits_available", limits.available),
      this._makeOptionalField("reset_credits_expire_at", limits.expiresAt),
    );
    return this._classifyResult(fields, paths, "Codex");
  }
}
