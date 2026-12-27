import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { collectorProfile } from "./collector-profile.js";
import { gettext as _ } from "./gettext.js";
import type { MonitorConfig } from "./monitor-identity.js";

Gio._promisify(Gio.DataInputStream.prototype, "read_line_async", "read_line_finish");

function command(monitor: MonitorConfig, extensionPath: string): string[] {
  const { id, provider, collector, usageMode } = monitor;
  const program = [
    "/usr/bin/python3",
    "-I",
    GLib.build_filenamev([extensionPath, "provider-telemetry.py"]),
    "--managed",
  ];
  if (usageMode === "export" && GLib.path_is_absolute(collector))
    return [...program, provider, usageMode, collector];
  if (usageMode !== "sdk" && usageMode !== "enterprise") throw new Error("Invalid collector mode");
  const profile = collectorProfile(id, usageMode, collector);
  return [
    "/usr/bin/systemd-run",
    "--user",
    "--quiet",
    "--collect",
    "--pipe",
    "--wait",
    "--expand-environment=no",
    "--unit=provider-limits-" + GLib.uuid_string_random() + ".service",
    "--property=LoadCredentialEncrypted=" + profile.name + ":" + profile.path,
    "--property=LimitCORE=0",
    "--property=TimeoutStopSec=3s",
    "--",
    ...program,
    "--credential",
    profile.name,
    provider,
    usageMode,
  ];
}

export class ManagedCollector {
  private process: Gio.Subprocess | null = null;
  private readonly cancel = new Gio.Cancellable();
  private reading: unknown = null;
  private failed = false;
  private rejection: 401 | 403 | 429 | null = null;
  private started = false;
  private ready: (() => void) | null = null;
  private readonly first = new Promise<void>((resolve) => {
    this.ready = resolve;
  });
  private timer: number | null = null;

  constructor(
    private readonly monitor: MonitorConfig,
    extensionPath: string | undefined,
  ) {
    this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
      this.timer = null;
      this.resolveFirst();
      return GLib.SOURCE_REMOVE;
    });
    void this.watch(extensionPath).catch(() => {
      this.failed = true;
      this.destroy();
    });
  }

  private resolveFirst(): void {
    this.ready?.();
    this.ready = null;
    if (this.timer !== null) GLib.Source.remove(this.timer);
    this.timer = null;
  }

  private async watch(extensionPath: string | undefined): Promise<void> {
    if (!extensionPath) throw new Error("Missing collector path");
    const launcher = Gio.SubprocessLauncher.new(
      Gio.SubprocessFlags.STDOUT_PIPE |
        Gio.SubprocessFlags.STDIN_PIPE |
        Gio.SubprocessFlags.STDERR_SILENCE,
    );
    launcher.set_environ(["PATH=/usr/bin:/bin", "XDG_RUNTIME_DIR=" + GLib.get_user_runtime_dir()]);
    this.process = launcher.spawnv(command(this.monitor, extensionPath));
    const output = this.process.get_stdout_pipe();
    if (!output) throw new Error("Missing collector pipe");
    const stream = new Gio.DataInputStream({ base_stream: output });
    try {
      while (!this.cancel.is_cancelled()) {
        const [line] = await stream.read_line_async(GLib.PRIORITY_DEFAULT, this.cancel);
        if (this.cancel.is_cancelled()) return;
        if (!line || line.length > 8192) throw new Error("Invalid collector response");
        const message: unknown = JSON.parse(new TextDecoder().decode(line));
        if (message === 401 || message === 403 || message === 429) {
          this.rejection = message;
          this.destroy();
          return;
        }
        this.reading = message;
        this.started = true;
        this.resolveFirst();
      }
    } finally {
      stream.close(null);
    }
  }

  async read(): Promise<unknown> {
    await this.first;
    return this.reading;
  }

  diagnostic(): string {
    if (this.rejection === 429)
      return _("Enterprise API rate limit reached. Wait before restarting collection.");
    if (this.rejection)
      return _("Enterprise API access denied. Check the Admin API key and permissions.");
    if (this.failed)
      return _("Automatic collection stopped. Check the configuration and re-enable the Monitor.");
    if (!this.started) return _("Starting automatic collection…");
    if (this.monitor.usageMode === "export") return _("Waiting for a valid, recent export.");
    return _("No recent reading from the automatic collector.");
  }

  destroy(): void {
    if (this.cancel.is_cancelled()) return;
    this.cancel.cancel();
    this.resolveFirst();
    this.reading = null;
    // Closing the only writer also stops the transient service if Shell exits.
    this.process?.get_stdin_pipe()?.close(null);
    this.process = null;
  }
}
