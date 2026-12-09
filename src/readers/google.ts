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
import { resolveGoogleExecutable } from "./googleExecutable.js";
import { GOOGLE_WINDOW_IDS, type GoogleUsage, type GoogleWindowId } from "./googleParser.js";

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
import {
  cliNotFoundMessage,
  GoogleQuotaQueue,
  type GoogleQuotaReading,
  GoogleQuotaSource,
} from "./googleQuota.js";

interface SharedQuotaSource {
  readonly source: GoogleQuotaSource;
  readerCount: number;
}

interface QuotaSourceLease {
  readonly identity: string;
  readonly home: string;
  readonly source: GoogleQuotaSource;
  release(): void;
}

export class GoogleQuotaSources {
  private readonly _sources = new Map<string, SharedQuotaSource>();
  private readonly _queue = new GoogleQuotaQueue();

  acquire(identity: string, home: string): QuotaSourceLease {
    const key = JSON.stringify([identity, home]);
    const entry = this._sources.get(key) ?? {
      source: new GoogleQuotaSource(home, this._queue),
      readerCount: 0,
    };
    entry.readerCount++;
    this._sources.set(key, entry);
    return {
      identity,
      home,
      source: entry.source,
      release: () => {
        entry.readerCount--;
        if (entry.readerCount > 0) return;
        // An indicator remount can attach the replacement in the same turn.
        void Promise.resolve().then(() => {
          if (entry.readerCount > 0 || this._sources.get(key) !== entry) return;
          this._sources.delete(key);
          entry.source.destroy();
        });
      },
    };
  }

  clear(): void {
    for (const { source } of this._sources.values()) source.destroy();
    this._sources.clear();
  }
}

export class GoogleReader extends BaseReader<"google"> {
  private _lease: QuotaSourceLease | null = null;
  private _destroyed = false;

  constructor(
    monitor: MonitorConfig<"google">,
    private readonly sources: GoogleQuotaSources,
  ) {
    super(monitor);
  }

  override destroy(): void {
    this._destroyed = true;
    this._lease?.release();
    this._lease = null;
  }

  async read(options?: ReadOptions): Promise<ReaderResult> {
    if (this._destroyed) throw new Error("Google Reader destroyed");

    const home = GLib.get_home_dir();
    const customPath = expandHomePath(this.monitor.cliPath.trim(), home);
    const path = customPath
      ? GLib.find_program_in_path(customPath)
      : (GLib.find_program_in_path("agy") ?? GLib.find_program_in_path(`${home}/.local/bin/agy`));

    if (!path) {
      this._lease?.release();
      this._lease = null;
      return this._errorResult(cliNotFoundMessage(), CLI_PATHS_TRIED);
    }

    const executable = resolveGoogleExecutable(path);
    let lease = this._lease;
    if (lease?.identity !== executable.identity || lease.home !== home) {
      lease?.release();
      lease = this.sources.acquire(executable.identity, home);
      this._lease = lease;
    }

    const reading = await lease.source.probe(executable, options?.force ?? false);
    if (this._lease !== lease) throw new Error("Google Reader source changed");
    return this._resultFromReading(reading);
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
