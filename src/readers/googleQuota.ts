import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { runSubprocess, SubprocessError } from "../helpers/subprocess.js";
import { type GoogleExecutable, resolveGoogleExecutable } from "./googleExecutable.js";
import { parseGoogleUsage, type GoogleUsage } from "./googleParser.js";

const CLI_REFRESH_INTERVAL_US = 5 * 60 * 1_000_000;
const CLI_TIMEOUT_SECONDS = 30;
// The log override is a startup flag and must precede the subcommand.
const CLI_USAGE_ARGS = ["--log-file", "/dev/null", "usage", "--json"];

export function cliNotFoundMessage(): string {
  return _("Google: Antigravity CLI not found. Install version 1.5.22 or newer.");
}

function quotaUnavailableMessage(): string {
  return _("Google: subscription quota unavailable. Try again later.");
}

function cliErrorMessage(error: unknown): string {
  if (error instanceof SubprocessError) {
    if (error.exitCode === 127) return cliNotFoundMessage();
    if (
      /(?:unexpected argument|unknown command|unrecognized command).*\busage\b/i.test(error.stderr)
    ) {
      return _("Google: update Antigravity CLI to version 1.5.22 or newer.");
    }
    if (/please sign in|api key/i.test(error.stderr)) {
      return _("Google: sign in with a Google account in Antigravity CLI.");
    }
  }
  return quotaUnavailableMessage();
}

class GoogleQuotaQueue {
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

export type GoogleQuotaReading =
  | { readonly kind: "usage"; readonly usage: GoogleUsage; readonly readAt: number }
  | { readonly kind: "error"; readonly message: string; readonly readAt: number };

function failedReading(message: string): GoogleQuotaReading {
  return { kind: "error", message, readAt: Date.now() };
}

class GoogleQuotaSource {
  private _pending: {
    result: Promise<GoogleQuotaReading>;
    cancellable: Gio.Cancellable;
    forced: boolean;
  } | null = null;
  private _recent: { reading: GoogleQuotaReading; refreshAt: number } | null = null;
  private _destroyed = false;

  constructor(
    private readonly executable: GoogleExecutable,
    private readonly home: string,
    private readonly queue: GoogleQuotaQueue,
  ) {}

  destroy(): void {
    this._destroyed = true;
    this._recent = null;
    this._pending?.cancellable.cancel();
    this._pending = null;
  }

  async probe(forced: boolean): Promise<GoogleQuotaReading> {
    if (this._destroyed) throw new Error("Google quota source destroyed");
    if (this._pending && (!forced || this._pending.forced)) return this._pending.result;
    const recent = this._recent;
    if (!forced && recent && GLib.get_monotonic_time() < recent.refreshAt) return recent.reading;

    this._recent = null;
    this._pending?.cancellable.cancel();
    const cancellable = new Gio.Cancellable();
    const result = this._readQueued(cancellable);
    this._pending = { result, cancellable, forced };
    try {
      return await result;
    } finally {
      if (this._pending?.result === result) this._pending = null;
    }
  }

  private async _readQueued(cancellable: Gio.Cancellable): Promise<GoogleQuotaReading> {
    const executable = this.executable;
    const queuedReading = await this.queue.run(this.home, async (deadline) => {
      if (cancellable.is_cancelled()) return null;
      const path = executable.path;
      const found = GLib.find_program_in_path(path);
      if (found === null || resolveGoogleExecutable(found).identity !== executable.identity) {
        return failedReading(cliNotFoundMessage());
      }
      const timeoutMs = Math.floor((deadline - GLib.get_monotonic_time()) / 1000);
      if (timeoutMs <= 0) return null;
      const reading = await this._runUsage(path, cancellable, timeoutMs / 1000);
      if (
        cancellable.is_cancelled() ||
        resolveGoogleExecutable(path).identity !== executable.identity
      )
        return null;
      this._recent = {
        reading,
        refreshAt: GLib.get_monotonic_time() + CLI_REFRESH_INTERVAL_US,
      };
      return reading;
    });
    if (this._destroyed) throw new Error("Google quota source destroyed");
    return queuedReading ?? failedReading(quotaUnavailableMessage());
  }

  private async _runUsage(
    path: string,
    cancellable: Gio.Cancellable,
    timeoutSeconds: number,
  ): Promise<GoogleQuotaReading> {
    try {
      const { stdout } = await runSubprocess([path, ...CLI_USAGE_ARGS], {
        cwd: this.home,
        env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true", LC_ALL: "C" },
        timeoutSeconds,
        cancellable,
      });
      const usage = parseGoogleUsage(stdout);
      return usage
        ? { kind: "usage", usage, readAt: Date.now() }
        : failedReading(quotaUnavailableMessage());
    } catch (error) {
      return failedReading(cliErrorMessage(error));
    }
  }
}

interface SharedQuotaSource {
  readonly source: GoogleQuotaSource;
  readerCount: number;
}

export interface QuotaSourceLease {
  readonly identity: string;
  readonly home: string;
  probe(forced: boolean): Promise<GoogleQuotaReading>;
  release(): void;
}

export class GoogleQuotaSources {
  private readonly _sources = new Map<string, SharedQuotaSource>();
  private readonly _queue = new GoogleQuotaQueue();

  acquire(executable: GoogleExecutable, home: string): QuotaSourceLease {
    const { identity } = executable;
    const key = JSON.stringify([identity, home]);
    const entry = this._sources.get(key) ?? {
      source: new GoogleQuotaSource(executable, home, this._queue),
      readerCount: 0,
    };
    entry.readerCount++;
    this._sources.set(key, entry);
    return {
      identity,
      home,
      probe: (forced) => entry.source.probe(forced),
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
