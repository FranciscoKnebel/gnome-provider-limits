import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";

export const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);

export function memorySettings(parent = null) {
  GLib.setenv("GSETTINGS_BACKEND", "memory", true);
  const source = Gio.SettingsSchemaSource.new_from_directory(`${ROOT}/src/schemas`, parent, false);
  const schema = source.lookup(SCHEMA_ID, false);
  return { source, schema, createSettings: () => new Gio.Settings({ settings_schema: schema }) };
}
