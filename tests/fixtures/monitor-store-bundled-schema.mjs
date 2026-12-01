import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { MONITOR_SCHEMA_ID } from "../../dist/helpers/monitor-identity.js";
import { MonitorStore } from "../../dist/helpers/monitor-store.js";

const root = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);
const defaultSource = Gio.SettingsSchemaSource.get_default();
if (defaultSource?.lookup(MONITOR_SCHEMA_ID, true)) {
  throw new Error("Monitor schema must be absent from the default source");
}
const source = Gio.SettingsSchemaSource.new_from_directory(
  `${root}/src/schemas`,
  defaultSource,
  false,
);
const schema = source.lookup(SCHEMA_ID, false);
if (!schema) throw new Error("Bundled main schema missing");
const settings = new Gio.Settings({ settings_schema: schema });
settings.set_boolean("codex-enabled", true);
const store = new MonitorStore(settings, `${root}/src`);
store.migrate();
const migrated = store.list();
if (!migrated.some((monitor) => monitor.provider === "codex")) {
  throw new Error("Migration failed with a bundled schema source");
}
const id = store.add("google");
if (store.get(id)?.provider !== "google") throw new Error("Monitor creation failed");
store.remove(id);
store.destroy();
