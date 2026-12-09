import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { runSubprocess, SubprocessError } from "../helpers/subprocess.js";
import {
  FieldStatus,
  type FieldResult,
  type ReadOptions,
  type ReaderResult,
  type WindowFieldNames,
} from "./base.js";
import {
  GOOGLE_WINDOW_IDS,
  parseGoogleUsage,
  type GoogleUsage,
  type GoogleWindowId,
} from "./googleParser.js";
import { ScopedReader } from "./scoped.js";

const CLI_REFRESH_INTERVAL_US = 5 * 60 * 1_000_000;
const CLI_TIMEOUT_SECONDS = 30;
export const CLI_PATHS_TRIED = ["antigravity-cli"];
// The log override is a startup flag and must precede the subcommand.
const CLI_USAGE_ARGS = ["--log-file", "/dev/null", "usage", "--json"];

export interface GoogleExecutable {
  readonly path: string;
  readonly identity: string;
}

export function resolveGoogleExecutable(path: string): GoogleExecutable {
  try {
    const info = Gio.File.new_for_path(path).query_info(
      "id::file,etag::value",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    const identity = info.get_attribute_string("id::file");
    if (identity) return { path, identity: JSON.stringify([identity, info.get_etag()]) };
  } catch {
    // The executable can disappear after path lookup.
  }
  return { path, identity: GLib.canonicalize_filename(path, null) };
}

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

export function cliNotFoundMessage(): string {
  return _("Google: Antigravity CLI not found. Install version 1.5.22 or newer.");
}

function cliBlockingMessage(error: unknown): string | null {
  if (!(error instanceof SubprocessError)) return null;
  if (error.exitCode === 127) return cliNotFoundMessage();
  if (
    /(?:unexpected argument|unknown command|unrecognized command).*\busage\b/i.test(error.stderr)
  ) {
    return _("Google: update Antigravity CLI to version 1.5.22 or newer.");
  }
  if (/please sign in|api key/i.test(error.stderr)) {
    return _("Google: sign in with a Google account in Antigravity CLI.");
  }
  if (/\b(?:permission[ _]denied|unauthenticated|unauthorized|forbidden)\b/i.test(error.stderr)) {
    return _("Google: subscription quota unavailable. Try again later.");
  }
  return null;
}

export class GoogleQuotaQueue {
  private readonly _tails = new Map<string, Promise<void>>();

  async run<T>(home: string, probe: (deadline: number) => Promise<T>): Promise<T | null> {
    const deadline = GLib.get_monotonic_time() + CLI_TIMEOUT_SECONDS * 1_000_000;
    const previous = this._tails.get(home);
    let timer: number | null = null;
    let expired = false;
    const start = async () => {
      if (timer !== null) {
        GLib.Source.remove(timer);
        timer = null;
      }
      if (expired || GLib.get_monotonic_time() >= deadline) return null;
      return probe(deadline);
    };
    const result = previous ? previous.then(start) : start();
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this._tails.set(home, settled);
    void settled.then(() => {
      if (this._tails.get(home) === settled) this._tails.delete(home);
    });

    if (!previous) return result;
    const waitExpiry = new Promise<null>((resolve) => {
      timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLI_TIMEOUT_SECONDS * 1000, () => {
        timer = null;
        expired = true;
        resolve(null);
        return GLib.SOURCE_REMOVE;
      });
    });
    return Promise.race([result, waitExpiry]);
  }
}

export class GoogleQuotaSource extends ScopedReader<"google"> {
  private _pending: { result: Promise<ReaderResult>; paths: Set<string> } | null = null;
  private _recentProbe: { result: ReaderResult | null; refreshAt: number } | null = null;

  constructor(
    monitor: MonitorConfig<"google">,
    private readonly home: string,
    private readonly queue: GoogleQuotaQueue,
  ) {
    super(monitor, "Google");
  }

  override destroy(): void {
    this._recentProbe = null;
    this._lastGood = null;
    this._pending = null;
    super.destroy();
  }

  async read(options?: ReadOptions & { executable?: GoogleExecutable }): Promise<ReaderResult> {
    const executable = options?.executable;
    if (!executable) return this._errorResult(cliNotFoundMessage(), CLI_PATHS_TRIED);
    if (this._pending) {
      this._pending.paths.add(executable.path);
      return this._pending.result;
    }
    const recent = this._recentProbe;
    if (!options?.force && recent && GLib.get_monotonic_time() < recent.refreshAt) {
      return this._resolveProbeResult(recent.result);
    }

    const paths = new Set([executable.path]);
    const pending = this._runRead(CLI_PATHS_TRIED, async (cancellable) => {
      const queued = await this.queue.run(this.home, async (deadline) => {
        this._assertActive(cancellable);
        const path = Array.from(paths).find((candidate) => {
          const resolved = GLib.find_program_in_path(candidate);
          return (
            resolved !== null && resolveGoogleExecutable(resolved).identity === executable.identity
          );
        });
        if (!path) return this._errorResult(cliNotFoundMessage(), CLI_PATHS_TRIED);
        const timeoutMs = Math.floor((deadline - GLib.get_monotonic_time()) / 1000);
        if (timeoutMs <= 0) return null;
        const result = await this._probeUsage(path, cancellable, timeoutMs / 1000);
        this._assertActive(cancellable);
        this._recentProbe = {
          result,
          refreshAt: GLib.get_monotonic_time() + CLI_REFRESH_INTERVAL_US,
        };
        return this._resolveProbeResult(result);
      });
      this._assertActive(cancellable);
      return this._resolveProbeResult(queued);
    });
    this._pending = { result: pending, paths };
    try {
      return await pending;
    } finally {
      this._pending = null;
    }
  }

  private _resolveProbeResult(result: ReaderResult | null): ReaderResult {
    return (
      result ??
      this._lastGoodOrError(
        _("Google: subscription quota unavailable. Try again later."),
        CLI_PATHS_TRIED,
      )
    );
  }

  private async _probeUsage(
    path: string,
    cancellable: Gio.Cancellable,
    timeoutSeconds: number,
  ): Promise<ReaderResult | null> {
    let stdout: string;
    try {
      ({ stdout } = await runSubprocess([path, ...CLI_USAGE_ARGS], {
        cwd: this.home,
        env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true", LC_ALL: "C" },
        timeoutSeconds,
        cancellable,
      }));
    } catch (error) {
      this._assertActive(cancellable);
      const message = cliBlockingMessage(error);
      if (!message) return null;
      this._lastGood = null;
      return this._errorResult(message, CLI_PATHS_TRIED);
    }
    this._assertActive(cancellable);

    const usage = parseGoogleUsage(stdout);
    if (!usage) return null;
    return this._rememberResult(
      this._classifyResult(
        this._fieldsFromUsage(usage),
        CLI_PATHS_TRIED,
        "Google",
        _("Google: some quota fields are unavailable."),
      ),
    );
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
