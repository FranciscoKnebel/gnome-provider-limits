import GLib from "gi://GLib";

export function fixturePath(name) {
  return GLib.filename_from_uri(
    GLib.Uri.resolve_relative(import.meta.url, `../fixtures/${name}`, GLib.UriFlags.NONE),
  )[0];
}

export function jsonFixture(name) {
  const [loaded, contents] = GLib.file_get_contents(fixturePath(name));
  if (!loaded) throw new Error(`Cannot read fixture ${name}`);
  return JSON.parse(new TextDecoder().decode(contents));
}
