import GLib from "gi://GLib";

import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { expandHomePath } from "../helpers/paths.js";
import { BaseReader, type ReadOptions, type ReaderResult } from "./base.js";
import { resolveGoogleExecutable } from "./googleExecutable.js";
import {
  CLI_PATHS_TRIED,
  cliNotFoundMessage,
  GoogleQuotaQueue,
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

  acquire(monitor: MonitorConfig<"google">, identity: string, home: string): QuotaSourceLease {
    const key = JSON.stringify([identity, home]);
    const entry = this._sources.get(key) ?? {
      source: new GoogleQuotaSource(monitor, home, this._queue),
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
      lease = this.sources.acquire(this.monitor, executable.identity, home);
      this._lease = lease;
    }

    const result = await lease.source.read({ ...options, executable });
    if (this._lease !== lease) throw new Error("Google Reader source changed");
    return result;
  }
}
