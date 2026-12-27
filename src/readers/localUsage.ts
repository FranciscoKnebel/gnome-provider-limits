import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { ManagedCollector } from "../helpers/managed-collector.js";
import { type MonitorConfig, usageMode } from "../helpers/monitor-identity.js";
import { monitorStateDir } from "../helpers/monitor-source.js";
import { type FieldResult, LAST_GOOD_MAX_AGE_MS, type ReaderResult, ReaderStatus } from "./base.js";
import { ScopedReader } from "./scoped.js";

Gio._promisify(Gio.File.prototype, "read_async", "read_finish");
Gio._promisify(Gio.InputStream.prototype, "read_bytes_async", "read_bytes_finish");
Gio._promisify(Gio.InputStream.prototype, "close_async", "close_finish");

const MAX_BYTES = 8192;
type LocalProvider = "claude" | "grok" | "cursor";

async function readFile(path: string, cancellable: Gio.Cancellable): Promise<unknown> {
  const stream = await Gio.File.new_for_path(path).read_async(GLib.PRIORITY_DEFAULT, cancellable);
  try {
    const buffer = new Uint8Array(MAX_BYTES);
    let offset = 0;
    while (offset <= MAX_BYTES) {
      const bytes = await stream.read_bytes_async(
        MAX_BYTES + 1 - offset,
        GLib.PRIORITY_DEFAULT,
        cancellable,
      );
      const chunk = bytes.get_data();
      if (!chunk?.length) break;
      if (offset + chunk.length > MAX_BYTES) return null;
      buffer.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(buffer.subarray(0, offset))) as unknown;
  } finally {
    await stream.close_async(GLib.PRIORITY_DEFAULT, null);
  }
}

export abstract class LocalUsageReader<P extends LocalProvider> extends ScopedReader<P> {
  private readonly collector: ManagedCollector | null;

  constructor(monitor: MonitorConfig<P>, label: string, extensionPath?: string) {
    super(monitor, label);
    this.collector =
      monitor.enabled &&
      monitor.collector &&
      monitor.provider !== "claude" &&
      monitor.usageMode !== "manual"
        ? new ManagedCollector(monitor, extensionPath)
        : null;
  }

  override destroy(): void {
    this.collector?.destroy();
    super.destroy();
  }

  protected abstract unavailable(): string;
  protected abstract fields(raw: unknown, now: number): FieldResult[] | null;

  read(): Promise<ReaderResult> {
    const provider = this.providerName;
    const mode = provider === "claude" ? "status-line" : usageMode(this.monitor.usageMode);
    const paths = [mode];
    const suffix = mode === "status-line" || mode === "manual" ? "usage" : mode;
    return this._runRead(paths, async (cancellable) => {
      const dir =
        monitorStateDir(this.monitor, GLib.get_home_dir()) ||
        GLib.build_filenamev([GLib.get_user_runtime_dir(), "gnome-provider-limits"]);
      const path = GLib.build_filenamev([dir, provider + "-" + suffix + ".json"]);
      const raw = this.collector
        ? await this.collector.read()
        : await readFile(path, cancellable).catch(() => null);
      this._assertActive(cancellable);
      const now = Date.now();
      const maxAge =
        mode === "manual" || mode === "export" ? 24 * 3600 * 1000 : LAST_GOOD_MAX_AGE_MS;
      if (
        typeof raw === "object" &&
        raw !== null &&
        "provider" in raw &&
        raw.provider === provider &&
        "recordedAt" in raw &&
        typeof raw.recordedAt === "number" &&
        Number.isSafeInteger(raw.recordedAt) &&
        raw.recordedAt <= now &&
        now - raw.recordedAt < maxAge
      ) {
        const fields = this.fields(raw, now);
        if (fields)
          return { ...this._classifyResult(fields, paths, provider), lastUpdated: raw.recordedAt };
      }
      return {
        ...this._errorResult(this.collector?.diagnostic() ?? this.unavailable(), paths),
        status: ReaderStatus.UNAVAILABLE,
      };
    });
  }
}
