import Gio from "gi://Gio";
import GLib from "gi://GLib";

// Linux stops resolving a path after following 40 symbolic links.
const MAX_SYMBOLIC_LINKS = 40;

function canonicalExecutablePath(path: string): string | null {
  // Resolve symlinks before applying ".." and use the same path for metadata and execution.
  const absolute = path.startsWith("/") ? path : `${GLib.get_current_dir()}/${path}`;
  const pending = absolute.split("/").toReversed();
  const resolved: string[] = [];
  let followedLinks = 0;

  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (!part || part === ".") continue;
    if (part === "..") {
      resolved.pop();
      continue;
    }

    const candidate = `/${[...resolved, part].join("/")}`;
    if (!GLib.file_test(candidate, GLib.FileTest.IS_SYMLINK)) {
      resolved.push(part);
      continue;
    }

    followedLinks++;
    if (followedLinks > MAX_SYMBOLIC_LINKS) return null;

    try {
      const target = GLib.file_read_link(candidate);
      if (target.startsWith("/")) resolved.length = 0;
      pending.push(...target.split("/").toReversed());
    } catch {
      return null;
    }
  }

  return `/${resolved.join("/")}`;
}

export interface GoogleExecutable {
  readonly path: string;
  readonly identity: string;
}

export function resolveGoogleExecutable(path: string): GoogleExecutable {
  const executable = canonicalExecutablePath(path) ?? path;
  try {
    const info = Gio.File.new_for_path(executable).query_info(
      "id::file,etag::value",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    const identity = info.get_attribute_string("id::file");
    if (identity) {
      return {
        path: executable,
        identity: JSON.stringify([executable, identity, info.get_etag()]),
      };
    }
  } catch {
    // The executable can disappear after path lookup.
  }
  return { path: executable, identity: executable };
}
