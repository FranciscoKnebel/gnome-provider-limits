import Gio from "gi://Gio";
import GLib from "gi://GLib";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");

const MAX_SYMBOLIC_LINKS = 40;
const IDENTITY_ATTRIBUTES = ["id::file", "time::changed", "time::changed-nsec", "etag::value"];
const EXECUTABLE_ATTRIBUTES = [
  "standard::type",
  "standard::symlink-target",
  "access::can-execute",
  ...IDENTITY_ATTRIBUTES,
].join(",");

export interface GoogleExecutable {
  readonly path: string;
  readonly identity: string;
}

export function remainingMilliseconds(deadline: number): number {
  return Math.max(0, Math.floor((deadline - GLib.get_monotonic_time()) / 1000));
}

async function inspectPath(
  path: string,
  cancellable: Gio.Cancellable,
): Promise<Gio.FileInfo | null> {
  try {
    return await Gio.File.new_for_path(path).query_info_async(
      EXECUTABLE_ATTRIBUTES,
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      GLib.PRIORITY_DEFAULT,
      cancellable,
    );
  } catch (error) {
    if (
      error instanceof GLib.Error &&
      [
        Gio.IOErrorEnum.NOT_FOUND,
        Gio.IOErrorEnum.NOT_DIRECTORY,
        Gio.IOErrorEnum.PERMISSION_DENIED,
      ].some((code) => error.matches(Gio.io_error_quark(), code))
    ) {
      return null;
    }
    throw error;
  }
}

async function inspectExecutable(
  path: string,
  cancellable: Gio.Cancellable,
): Promise<GoogleExecutable | null> {
  const absolute = path.startsWith("/") ? path : `${GLib.get_current_dir()}/${path}`;
  const pending = absolute.split("/").toReversed();
  const resolved: string[] = [];
  let followedLinks = 0;

  // GFile normalizes ".." before looking up links. Walk components in filesystem order.
  while (pending.length) {
    const part = pending.pop();
    if (!part || part === ".") continue;
    if (part === "..") {
      resolved.pop();
      continue;
    }

    cancellable.set_error_if_cancelled();
    const candidate = `/${[...resolved, part].join("/")}`;
    const info = await inspectPath(candidate, cancellable);
    if (!info) return null;
    const fileType = info.get_file_type();

    if (fileType === Gio.FileType.SYMBOLIC_LINK) {
      const target = info.get_symlink_target();
      if (!target || ++followedLinks > MAX_SYMBOLIC_LINKS) return null;
      if (target.startsWith("/")) resolved.length = 0;
      pending.push(...target.split("/").toReversed());
    } else if (pending.length) {
      if (
        fileType !== Gio.FileType.DIRECTORY ||
        !info.get_attribute_boolean("access::can-execute")
      ) {
        return null;
      }
      resolved.push(part);
    } else {
      return executableFromInfo(candidate, info);
    }
  }
  return null;
}

function executableFromInfo(path: string, info: Gio.FileInfo): GoogleExecutable | null {
  if (
    info.get_file_type() !== Gio.FileType.REGULAR ||
    !info.get_attribute_boolean("access::can-execute")
  ) {
    return null;
  }
  if (!IDENTITY_ATTRIBUTES.every((attribute) => info.has_attribute(attribute))) {
    throw new Error("Google executable metadata unavailable");
  }
  return {
    path,
    identity: JSON.stringify([
      path,
      info.get_attribute_string("id::file"),
      info.get_attribute_uint64("time::changed"),
      info.get_attribute_uint32("time::changed-nsec"),
      info.get_etag(),
    ]),
  };
}

function searchPaths(program: string, fallback: string): string[] {
  if (program.includes("/")) return [program];
  const directories = (GLib.getenv("PATH") ?? "/bin:/usr/bin").split(":");
  const candidates = directories.map((dir) => (dir ? `${dir}/${program}` : program));
  if (fallback) candidates.push(fallback);
  return candidates;
}

export async function resolveGoogleExecutable(
  program: string,
  fallback: string,
  deadline: number,
  cancellable: Gio.Cancellable,
): Promise<GoogleExecutable | null> {
  const timeoutMs = remainingMilliseconds(deadline);
  if (!timeoutMs || cancellable.is_cancelled()) return null;
  const lookup = new Gio.Cancellable();
  let timeoutId: number | null = null;
  let cancelId: number | null = null;
  const interrupted = new Promise<never>((_resolve, reject) => {
    const interrupt = () => {
      lookup.cancel();
      reject(new Error("Google executable lookup interrupted"));
    };
    cancelId = cancellable.connect(interrupt);
    timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
      timeoutId = null;
      interrupt();
      return GLib.SOURCE_REMOVE;
    });
  });
  const find = async () => {
    for (const candidate of searchPaths(program, fallback)) {
      lookup.set_error_if_cancelled();
      const executable = await inspectExecutable(candidate, lookup);
      if (executable) return executable;
    }
    return null;
  };

  try {
    return await Promise.race([find(), interrupted]);
  } finally {
    if (timeoutId !== null) GLib.Source.remove(timeoutId);
    if (cancelId !== null) cancellable.disconnect(cancelId);
  }
}
