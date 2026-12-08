import Gio from "gi://Gio";
import GLib from "gi://GLib";

import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { expandHomePath } from "../helpers/paths.js";
import { BaseReader, type ReadOptions, type ReaderResult } from "./base.js";
import { CLI_PATHS_TRIED, cliNotFoundMessage, GoogleQuotaSource } from "./googleQuota.js";

interface SharedQuotaSource {
  readonly source: GoogleQuotaSource;
  readerCount: number;
  draining: Promise<void> | null;
}

interface QuotaSourceLease {
  readonly executable: string;
  readonly home: string;
  readonly source: GoogleQuotaSource;
  release(): void;
}

function executableIdentity(executable: string): string {
  try {
    const info = Gio.File.new_for_path(executable).query_info(
      "id::file",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    const identity = info.get_attribute_string("id::file");
    if (identity) return identity;
  } catch {
    // The executable can disappear after path lookup.
  }
  return GLib.canonicalize_filename(executable, null);
}

export class GoogleQuotaSources {
  private readonly _sources = new Map<string, SharedQuotaSource>();

  acquire(monitor: MonitorConfig<"google">, executable: string, home: string): QuotaSourceLease {
    const key = JSON.stringify([executableIdentity(executable), home]);
    const previous = this._sources.get(key);
    const entry =
      previous && previous.readerCount > 0
        ? previous
        : {
            source: new GoogleQuotaSource(monitor, executable, home, previous?.draining),
            readerCount: 0,
            draining: null,
          };
    entry.readerCount++;
    this._sources.set(key, entry);
    return {
      executable,
      home,
      source: entry.source,
      release: () => {
        entry.readerCount--;
        if (entry.readerCount > 0) return;
        entry.draining = entry.source.close();
        if (!entry.draining) {
          this._sources.delete(key);
          return;
        }
        void entry.draining.then(() => {
          if (this._sources.get(key) === entry) this._sources.delete(key);
        });
      },
    };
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
    const executable = customPath
      ? GLib.find_program_in_path(customPath)
      : (GLib.find_program_in_path("agy") ?? GLib.find_program_in_path(`${home}/.local/bin/agy`));
    if (this._lease?.executable !== executable || this._lease?.home !== home) {
      this._lease?.release();
      this._lease = executable ? this.sources.acquire(this.monitor, executable, home) : null;
    }

    const lease = this._lease;
    if (!lease) return this._errorResult(cliNotFoundMessage(), CLI_PATHS_TRIED);
    const result = await lease.source.read(options);
    if (this._lease !== lease) throw new Error("Google Reader source changed");
    return result;
  }
}
