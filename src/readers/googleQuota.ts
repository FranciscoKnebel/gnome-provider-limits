import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { runSubprocess, SubprocessError } from "../helpers/subprocess.js";
import {
  type GoogleExecutable,
  remainingMilliseconds,
  resolveGoogleExecutable,
} from "./googleExecutable.js";
import { parseGoogleUsage, type GoogleUsage } from "./googleParser.js";

const CLI_REFRESH_INTERVAL_US = 5 * 60 * 1_000_000;
export const GOOGLE_CLI_TIMEOUT_US = 30 * 1_000_000;
// The log override is a startup flag and must precede the subcommand.
const CLI_USAGE_ARGS = ["--log-file", "/dev/null", "usage", "--json"];

export function cliNotFoundMessage(): string {
  return _("Google: Antigravity CLI not found. Install version 1.5.22 or newer.");
}

export function quotaUnavailableMessage(): string {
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
  private _tail: Promise<void> | null = null;

  async run<T>(deadline: number, probe: () => Promise<T>): Promise<T | null> {
    const remainingMs = remainingMilliseconds(deadline);
    if (!remainingMs) return null;
    const previous = this._tail;
    let timer: number | null = null;
    let expired = false;
    const start = async () => {
      if (timer !== null) {
        GLib.Source.remove(timer);
        timer = null;
      }
      return expired || !remainingMilliseconds(deadline) ? null : probe();
    };
    const result = previous ? previous.then(start) : start();
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this._tail = settled;
    void settled.then(() => {
      if (this._tail === settled) this._tail = null;
    });

    if (!previous) return result;
    const waitExpiry = new Promise<null>((resolve) => {
      timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, remainingMs, () => {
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
  private _recent: { reading: GoogleQuotaReading; completedAt: number; forced: boolean } | null =
    null;

  constructor(
    private readonly executable: GoogleExecutable,
    private readonly queue: GoogleQuotaQueue,
  ) {}

  cancelPending(): void {
    this._pending?.cancellable.cancel();
    this._pending = null;
  }

  cooldownMilliseconds(): number {
    if (!this._recent) return 0;
    const refreshAt = this._recent.completedAt + CLI_REFRESH_INTERVAL_US;
    return Math.max(0, Math.ceil((refreshAt - GLib.get_monotonic_time()) / 1000));
  }

  async probe(forced: boolean, deadline: number): Promise<GoogleQuotaReading> {
    if (this._pending && (!forced || this._pending.forced)) return this._pending.result;
    const recent = this._recent;
    const requestedAt = deadline - GOOGLE_CLI_TIMEOUT_US;
    if (
      recent &&
      this.cooldownMilliseconds() > 0 &&
      (!forced || (recent.forced && recent.completedAt > requestedAt))
    ) {
      return recent.reading;
    }

    this._recent = null;
    this.cancelPending();
    const cancellable = new Gio.Cancellable();
    const result = this._readQueued(forced, deadline, cancellable);
    this._pending = { result, cancellable, forced };
    try {
      return await result;
    } finally {
      if (this._pending?.result === result) this._pending = null;
    }
  }

  private async _readQueued(
    forced: boolean,
    deadline: number,
    cancellable: Gio.Cancellable,
  ): Promise<GoogleQuotaReading> {
    const { path, identity } = this.executable;
    const matchesExecutable = async () => {
      if (cancellable.is_cancelled()) return false;
      try {
        const executable = await resolveGoogleExecutable(path, "", deadline, cancellable);
        return executable?.identity === identity;
      } catch {
        return false;
      }
    };
    const queuedReading = await this.queue.run(deadline, async () => {
      if (!(await matchesExecutable())) return null;
      const timeoutMs = remainingMilliseconds(deadline);
      if (!timeoutMs) return null;
      const reading = await this._runUsage(path, cancellable, timeoutMs / 1000);
      if (!(await matchesExecutable()) || cancellable.is_cancelled()) return null;
      this._recent = {
        reading,
        completedAt: GLib.get_monotonic_time(),
        forced,
      };
      return reading;
    });
    return queuedReading ?? failedReading(quotaUnavailableMessage());
  }

  private async _runUsage(
    path: string,
    cancellable: Gio.Cancellable,
    timeoutSeconds: number,
  ): Promise<GoogleQuotaReading> {
    try {
      const { stdout } = await runSubprocess([path, ...CLI_USAGE_ARGS], {
        cwd: GLib.get_home_dir(),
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
  expiryId: number | null;
}

export interface QuotaSourceLease {
  readonly identity: string;
  probe(forced: boolean, deadline: number): Promise<GoogleQuotaReading>;
  release(): void;
}

export class GoogleQuotaSources {
  private readonly _sources = new Map<string, SharedQuotaSource>();
  private readonly _queue = new GoogleQuotaQueue();

  acquire(executable: GoogleExecutable): QuotaSourceLease {
    const { identity } = executable;
    const entry = this._sources.get(identity) ?? {
      source: new GoogleQuotaSource(executable, this._queue),
      readerCount: 0,
      expiryId: null,
    };
    if (entry.expiryId !== null) {
      GLib.Source.remove(entry.expiryId);
      entry.expiryId = null;
    }
    entry.readerCount++;
    this._sources.set(identity, entry);
    return {
      identity,
      probe: (forced, deadline) => entry.source.probe(forced, deadline),
      release: () => {
        entry.readerCount--;
        if (entry.readerCount > 0 || this._sources.get(identity) !== entry) return;
        entry.source.cancelPending();
        const cooldownMs = entry.source.cooldownMilliseconds();
        if (!cooldownMs) {
          this._sources.delete(identity);
          return;
        }
        // A replacement indicator needs time to resolve its executable.
        entry.expiryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, cooldownMs, () => {
          this._sources.delete(identity);
          return GLib.SOURCE_REMOVE;
        });
      },
    };
  }

  clear(): void {
    for (const { source, expiryId } of this._sources.values()) {
      if (expiryId !== null) GLib.Source.remove(expiryId);
      source.cancelPending();
    }
    this._sources.clear();
  }
}
