import Gio from "gi://Gio";
import GLib from "gi://GLib";

// Linux stops resolving a path after following 40 symbolic links.
const MAX_SYMBOLIC_LINKS = 40;

function metadataPath(path: string): string | null {
  if (!path.split("/").includes("..")) return GLib.canonicalize_filename(path, null);

  // GIO collapses ".." before following symlinks. Resolve them in filesystem order.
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
  const resolved = metadataPath(path);
  if (resolved !== null) {
    try {
      const info = Gio.File.new_for_path(resolved).query_info(
        "id::file,etag::value",
        Gio.FileQueryInfoFlags.NONE,
        null,
      );
      const identity = info.get_attribute_string("id::file");
      if (identity) return { path, identity: JSON.stringify([identity, info.get_etag()]) };
    } catch {
      // The executable can disappear after path lookup.
    }
  }
  return { path, identity: resolved ?? path };
}
