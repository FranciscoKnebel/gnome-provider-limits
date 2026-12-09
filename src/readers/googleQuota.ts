import Gio from "gi://Gio";
import GLib from "gi://GLib";

import type { MonitorId } from "../helpers/monitor-identity.js";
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

export type GoogleQuotaFailure =
  | "cli-not-found"
  | "cli-outdated"
  | "sign-in-required"
  | "unavailable";

function classifyCliFailure(error: unknown): GoogleQuotaFailure {
  if (error instanceof SubprocessError) {
    if (error.exitCode === 127) return "cli-not-found";
    if (
      /(?:unexpected argument|unknown command|unrecognized command).*\busage\b/i.test(error.stderr)
    ) {
      return "cli-outdated";
    }
    if (/please sign in|api key/i.test(error.stderr)) {
      return "sign-in-required";
    }
  }
  return "unavailable";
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

type GoogleQuotaError = {
  readonly kind: "error";
  readonly reason: GoogleQuotaFailure;
  readonly readAt: number;
};

export type GoogleQuotaReading =
  | {
      readonly kind: "usage";
      readonly usage: GoogleUsage;
      readonly readAt: number;
      readonly startedAt: number;
    }
  | GoogleQuotaError;

export function failedQuotaReading(reason: GoogleQuotaFailure): GoogleQuotaError {
  return { kind: "error", reason, readAt: Date.now() };
}

async function waitForQuotaReading(
  read: () => Promise<GoogleQuotaReading>,
  deadline: number,
): Promise<GoogleQuotaReading> {
  const timeoutMs = remainingMilliseconds(deadline);
  if (!timeoutMs) return failedQuotaReading("unavailable");
  let timer: number | null = null;
  const expired = new Promise<GoogleQuotaReading>((resolve) => {
    timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
      timer = null;
      resolve(failedQuotaReading("unavailable"));
      return GLib.SOURCE_REMOVE;
    });
  });
  try {
    const reading = await Promise.race([read(), expired]);
    return reading.kind === "usage" && !remainingMilliseconds(deadline)
      ? failedQuotaReading("unavailable")
      : reading;
  } finally {
    if (timer !== null) GLib.Source.remove(timer);
  }
}

class GoogleQuotaSource {
  private readonly _cycleReadings = new WeakMap<object, Promise<GoogleQuotaReading>>();
  private _pending: {
    result: Promise<GoogleQuotaReading>;
    cancellable: Gio.Cancellable;
    forced: boolean;
    deadline: number;
  } | null = null;
  private _recent: GoogleQuotaReading | null = null;
  private _refreshAt = 0;

  constructor(
    private readonly executable: GoogleExecutable,
    private readonly queue: GoogleQuotaQueue,
  ) {}

  cancelPending(): void {
    this._pending?.cancellable.cancel();
    this._pending = null;
  }

  cooldownMilliseconds(): number {
    return Math.max(0, Math.ceil((this._refreshAt - GLib.get_monotonic_time()) / 1000));
  }

  probe(forced: boolean, deadline: number, refreshCycle?: object): Promise<GoogleQuotaReading> {
    const selected = refreshCycle ? this._cycleReadings.get(refreshCycle) : undefined;
    if (selected) return selected;
    const result = this._chooseReading(forced, deadline);
    if (refreshCycle) this._cycleReadings.set(refreshCycle, result);
    return result;
  }

  private async _chooseReading(forced: boolean, deadline: number): Promise<GoogleQuotaReading> {
    const pending = this._pending;
    if (pending && (!forced || (pending.forced && remainingMilliseconds(pending.deadline)))) {
      return pending.result;
    }
    if (!forced && this.cooldownMilliseconds() > 0) {
      return this._recent ?? failedQuotaReading("unavailable");
    }

    this._recent = null;
    this.cancelPending();
    const cancellable = new Gio.Cancellable();
    const result = this._readQueued(deadline, cancellable);
    this._pending = { result, cancellable, forced, deadline };
    const clearPending = () => {
      if (this._pending?.result === result) this._pending = null;
    };
    void result.then(clearPending, clearPending);
    return result;
  }

  private async _readQueued(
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
      if (!timeoutMs || cancellable.is_cancelled()) return null;
      this._refreshAt = GLib.get_monotonic_time() + CLI_REFRESH_INTERVAL_US;
      let reading = await this._runUsage(path, cancellable, timeoutMs / 1000);
      if (
        reading.kind === "usage" &&
        (!(await matchesExecutable()) || !remainingMilliseconds(deadline))
      ) {
        reading = failedQuotaReading("unavailable");
      }
      if (cancellable.is_cancelled()) return null;
      this._recent = reading;
      return reading;
    });
    return queuedReading ?? failedQuotaReading("unavailable");
  }

  private async _runUsage(
    path: string,
    cancellable: Gio.Cancellable,
    timeoutSeconds: number,
  ): Promise<GoogleQuotaReading> {
    const startedAt = GLib.get_monotonic_time();
    try {
      const { stdout } = await runSubprocess([path, ...CLI_USAGE_ARGS], {
        cwd: GLib.get_home_dir(),
        env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true", LC_ALL: "C" },
        timeoutSeconds,
        cancellable,
      });
      const usage = parseGoogleUsage(stdout);
      return usage
        ? { kind: "usage", usage, readAt: Date.now(), startedAt }
        : failedQuotaReading("unavailable");
    } catch (error) {
      return failedQuotaReading(classifyCliFailure(error));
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
  probe(forced: boolean, deadline: number, refreshCycle?: object): Promise<GoogleQuotaReading>;
  release(): void;
}

export class GoogleQuotaSources {
  private readonly _sources = new Map<string, SharedQuotaSource>();
  private readonly _failures = new Map<
    MonitorId,
    { observedAt: number; reading: GoogleQuotaError | null }
  >();
  private readonly _queue = new GoogleQuotaQueue();
  private _handoff: Map<MonitorId, QuotaSourceLease> | null = null;

  handoffReaders(remount: () => void): void {
    const leases = new Map<MonitorId, QuotaSourceLease>();
    this._handoff = leases;
    try {
      remount();
    } finally {
      this._handoff = null;
      for (const lease of leases.values()) lease.release();
    }
  }

  takeLease(monitorId: MonitorId): QuotaSourceLease | null {
    const lease = this._handoff?.get(monitorId) ?? null;
    this._handoff?.delete(monitorId);
    return lease;
  }

  releaseReader(monitorId: MonitorId, lease: QuotaSourceLease): void {
    if (this._handoff) this._handoff.set(monitorId, lease);
    else lease.release();
  }

  recordFailure(monitorId: MonitorId, reading: GoogleQuotaError): void {
    const previous = this._failures.get(monitorId);
    if (previous?.reading === reading) return;
    const observedAt = GLib.get_monotonic_time();
    const oldestProbeStart = observedAt - CLI_REFRESH_INTERVAL_US - GOOGLE_CLI_TIMEOUT_US;
    for (const [id, previousFailure] of this._failures) {
      if (previousFailure.observedAt <= oldestProbeStart) this._failures.delete(id);
    }
    this._failures.set(monitorId, { observedAt, reading });
  }

  canPublishUsage(monitorId: MonitorId, startedAt: number): boolean {
    const failedAt = this._failures.get(monitorId)?.observedAt;
    return failedAt === undefined || startedAt > failedAt;
  }

  recordUsage(monitorId: MonitorId): void {
    const failure = this._failures.get(monitorId);
    if (failure) failure.reading = null;
  }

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
      probe: (forced, deadline, refreshCycle) =>
        waitForQuotaReading(() => entry.source.probe(forced, deadline, refreshCycle), deadline),
      release: () => {
        entry.readerCount--;
        if (entry.readerCount > 0 || this._sources.get(identity) !== entry) return;
        entry.source.cancelPending();
        const cooldownMs = entry.source.cooldownMilliseconds();
        if (!cooldownMs) {
          this._sources.delete(identity);
          return;
        }
        // Preserve the background cadence if a Monitor is recreated during the cooldown.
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
    this._failures.clear();
  }
}
