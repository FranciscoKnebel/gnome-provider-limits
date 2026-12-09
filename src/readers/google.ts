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
  failedQuotaReading,
  GOOGLE_CLI_TIMEOUT_US,
  type GoogleQuotaFailure,
  type GoogleQuotaReading,
  GoogleQuotaSources,
  type QuotaSourceLease,
} from "./googleQuota.js";

const CLI_PATHS_TRIED = ["antigravity-cli"];

const QUOTA_FAILURE_MESSAGES: Record<GoogleQuotaFailure, () => string> = {
  "cli-not-found": () => _("Google: Antigravity CLI not found. Install version 1.5.22 or newer."),
  "cli-outdated": () => _("Google: update Antigravity CLI to version 1.5.22 or newer."),
  "sign-in-required": () => _("Google: sign in with a Google account in Antigravity CLI."),
  unavailable: () => _("Google: subscription quota unavailable. Try again later."),
};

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
  private _lease: QuotaSourceLease | null;
  private _lookup: Promise<GoogleExecutable | null> | null = null;
  private readonly _lookupCancellable = new Gio.Cancellable();
  private _readGeneration = 0;
  private _destroyed = false;

  constructor(
    monitor: MonitorConfig<"google">,
    private readonly sources: GoogleQuotaSources,
  ) {
    super(monitor);
    this._lease = sources.takeLease(monitor.id);
  }

  override destroy(): void {
    this._destroyed = true;
    this._lookupCancellable.cancel();
    if (this._lease) this.sources.releaseReader(this.monitor.id, this._lease);
    this._lease = null;
  }

  async read(options?: ReadOptions): Promise<ReaderResult> {
    if (this._destroyed) throw new Error("Google Reader destroyed");

    const generation = ++this._readGeneration;
    const deadline = GLib.get_monotonic_time() + GOOGLE_CLI_TIMEOUT_US;
    const lookup = this._lookup ?? this._findExecutable(deadline);
    this._lookup = lookup;
    const executable = await lookup.catch(() => undefined);
    if (this._lookup === lookup) this._lookup = null;
    if (this._destroyed) throw new Error("Google Reader destroyed");

    if (!executable) {
      this._lease?.release();
      this._lease = null;
      return this._resultFromReading(
        failedQuotaReading(executable === null ? "cli-not-found" : "unavailable"),
        generation,
      );
    }

    let lease = this._lease;
    if (lease?.identity !== executable.identity) {
      lease?.release();
      lease = this.sources.acquire(executable);
      this._lease = lease;
    }

    const reading = await lease.probe(options?.force ?? false, deadline, options?.refreshCycle);
    if (this._destroyed) throw new Error("Google Reader destroyed");
    if (this._lease !== lease) throw new Error("Google Reader source changed");
    return this._resultFromReading(reading, generation);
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

  private _resultFromReading(reading: GoogleQuotaReading, generation: number): ReaderResult {
    if (reading.kind === "error") {
      if (generation === this._readGeneration) {
        this.sources.recordFailure(this.monitor.id, reading);
      }
      const result = this._errorResult(QUOTA_FAILURE_MESSAGES[reading.reason](), CLI_PATHS_TRIED);
      return { ...result, lastUpdated: reading.readAt };
    }
    if (!this.sources.canPublishUsage(this.monitor.id, reading.startedAt)) {
      return this._errorResult(QUOTA_FAILURE_MESSAGES.unavailable(), CLI_PATHS_TRIED);
    }
    if (generation === this._readGeneration) this.sources.recordUsage(this.monitor.id);
    const result = this._classifyResult(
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
