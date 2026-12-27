import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { isValidMonitorId, type MonitorId } from "./monitor-identity.js";

type Source = "sdk" | "enterprise";

export function collectorProfile(id: MonitorId, source: Source, uuid: string) {
  if (!isValidMonitorId(id) || !GLib.uuid_string_is_valid(uuid)) throw new Error("Invalid profile");
  const directory = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    "gnome-provider-limits",
    "collectors",
  ]);
  const name = id + "-" + source + "-" + uuid + ".cred";
  return { directory, name, path: GLib.build_filenamev([directory, name]) };
}

export function removeProfile(id: MonitorId, source: Source, uuid: string): boolean {
  if (!uuid || !GLib.uuid_string_is_valid(uuid)) return true;
  const { path } = collectorProfile(id, source, uuid);
  try {
    return Gio.File.new_for_path(path).delete(null);
  } catch (error) {
    return (
      error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)
    );
  }
}

Gio._promisify(Gio.Subprocess.prototype, "communicate_utf8_async", "communicate_utf8_finish");

export async function saveProfile(
  id: MonitorId,
  source: Source,
  config: Record<string, string>,
  cancellable: Gio.Cancellable,
): Promise<string> {
  const uuid = GLib.uuid_string_random();
  const profile = collectorProfile(id, source, uuid);
  if (GLib.mkdir_with_parents(profile.directory, 0o700) !== 0)
    throw new Error("Profile directory unavailable");
  const input = JSON.stringify({ ...config, source });
  if (new TextEncoder().encode(input).length > 16384) throw new Error("Profile too large");
  const process = Gio.Subprocess.new(
    ["/usr/bin/systemd-creds", "--user", "--name=" + profile.name, "encrypt", "-", "-"],
    Gio.SubprocessFlags.STDIN_PIPE |
      Gio.SubprocessFlags.STDOUT_PIPE |
      Gio.SubprocessFlags.STDERR_SILENCE,
  );
  let timeout: number | null = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
    timeout = null;
    process.force_exit();
    return GLib.SOURCE_REMOVE;
  });
  try {
    const [encrypted] = await process.communicate_utf8_async(input, cancellable);
    cancellable.set_error_if_cancelled();
    if (!encrypted || !process.get_successful()) throw new Error("Credential encryption failed");
    Gio.File.new_for_path(profile.path).replace_contents(
      new TextEncoder().encode(encrypted),
      null,
      false,
      Gio.FileCreateFlags.PRIVATE,
      null,
    );
    return uuid;
  } finally {
    if (timeout !== null) GLib.Source.remove(timeout);
    if (cancellable.is_cancelled()) process.force_exit();
  }
}
