import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { expandHomePath } from "../helpers/paths.js";
import {
  BaseReader,
  FieldStatus,
  type FieldResult,
  type ReadOptions,
  type ReaderResult,
  type WindowFieldNames,
} from "./base.js";
import { type GoogleExecutable, resolveGoogleExecutable } from "./googleExecutable.js";
import { GOOGLE_WINDOW_IDS, type GoogleUsage, type GoogleWindowId } from "./googleParser.js";
import {
  cliNotFoundMessage,
  GOOGLE_CLI_TIMEOUT_US,
  type GoogleQuotaReading,
  GoogleQuotaSources,
  quotaUnavailableMessage,
  type QuotaSourceLease,
} from "./googleQuota.js";

const CLI_PATHS_TRIED = ["antigravity-cli"];

const GOOGLE_WINDOW_FIELDS: Record<GoogleWindowId, WindowFieldNames<"google">> = {
  session: {
    used: "used_percent_session",
    remaining: "remaining_percent_session",
    reset: "reset_at_session",
  },
  weekly: {
    used: "used_percent_weekly",
    remaining: "remaining_percent_weekly",
    reset: "reset_at_weekly",
  },
  thirdPartySession: {
    used: "used_percent_3p_session",
    remaining: "remaining_percent_3p_session",
    reset: "reset_at_3p_session",
  },
  thirdPartyWeekly: {
    used: "used_percent_3p_weekly",
    remaining: "remaining_percent_3p_weekly",
    reset: "reset_at_3p_weekly",
  },
};

export { GoogleQuotaSources };

export class GoogleReader extends BaseReader<"google"> {
  private _lease: QuotaSourceLease | null = null;
  private _lookup: Promise<GoogleExecutable | null> | null = null;
  private readonly _lookupCancellable = new Gio.Cancellable();
  private _destroyed = false;

  constructor(
    monitor: MonitorConfig<"google">,
    private readonly sources: GoogleQuotaSources,
  ) {
    super(monitor);
  }

  override destroy(): void {
    this._destroyed = true;
    this._lookupCancellable.cancel();
    this._lease?.release();
    this._lease = null;
  }

  async read(options?: ReadOptions): Promise<ReaderResult> {
    if (this._destroyed) throw new Error("Google Reader destroyed");

    const deadline = GLib.get_monotonic_time() + GOOGLE_CLI_TIMEOUT_US;
    const lookup = this._lookup ?? this._findExecutable(deadline);
    this._lookup = lookup;
    const executable = await lookup.catch(() => undefined);
    if (this._lookup === lookup) this._lookup = null;
    if (this._destroyed) throw new Error("Google Reader destroyed");

    if (!executable) {
      this._lease?.release();
      this._lease = null;
      const message = executable === null ? cliNotFoundMessage() : quotaUnavailableMessage();
      return this._errorResult(message, CLI_PATHS_TRIED);
    }

    let lease = this._lease;
    if (lease?.identity !== executable.identity) {
      lease?.release();
      lease = this.sources.acquire(executable);
      this._lease = lease;
    }

    const reading = await lease.probe(options?.force ?? false, deadline);
    if (this._destroyed) throw new Error("Google Reader destroyed");
    if (this._lease !== lease) throw new Error("Google Reader source changed");
    return this._resultFromReading(reading);
  }

  private _findExecutable(deadline: number): Promise<GoogleExecutable | null> {
    const home = GLib.get_home_dir();
    const customPath = expandHomePath(this.monitor.cliPath.trim(), home);
    return resolveGoogleExecutable(
      customPath || "agy",
      customPath ? "" : `${home}/.local/bin/agy`,
      deadline,
      this._lookupCancellable,
    );
  }

  private _resultFromReading(reading: GoogleQuotaReading): ReaderResult {
    const result =
      reading.kind === "error"
        ? this._errorResult(reading.message, CLI_PATHS_TRIED)
        : this._classifyResult(
            this._fieldsFromUsage(reading.usage),
            CLI_PATHS_TRIED,
            "Google",
            _("Google: some quota fields are unavailable."),
          );
    return { ...result, lastUpdated: reading.readAt };
  }

  private _fieldsFromUsage(usage: GoogleUsage): FieldResult[] {
    const fields = GOOGLE_WINDOW_IDS.flatMap((id) => {
      const names = GOOGLE_WINDOW_FIELDS[id];
      const window = usage[id];
      if (window.state === "present") {
        return this._makeWindowFields(
          names,
          {
            used_percent: window.usedPercent,
            reset_at: window.reset.state === "present" ? window.reset.at : null,
          },
          window.reset.state === "idle" ? FieldStatus.NOT_APPLICABLE : FieldStatus.UNAVAILABLE,
        );
      }
      return this._makeAbsentWindowFields(
        names,
        window.state === "disabled" ? FieldStatus.NOT_APPLICABLE : FieldStatus.UNAVAILABLE,
      );
    });
    fields.push(this._makeField("limit_reached", usage.limitReached, FieldStatus.OK));
    fields.push(this._makeField("plan_type", null, FieldStatus.NOT_APPLICABLE));
    fields.push(this._makeField("usage_source", "agy usage", FieldStatus.OK));
    return fields;
  }
}
