import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { collectorProfile } from "../../dist/helpers/collector-profile.js";
import { MonitorStore } from "../../dist/helpers/monitor-store.js";
import { assertEqual } from "../helpers/assert.js";

if (
  !ARGV[0] ||
  GLib.get_user_config_dir() !== ARGV[0] ||
  GLib.getenv("GSETTINGS_BACKEND") !== "memory"
)
  throw new Error("An isolated configuration directory and in-memory settings are required");
const root = GLib.filename_from_uri(
  GLib.Uri.resolve_relative(import.meta.url, "../../src", GLib.UriFlags.NONE),
)[0];
const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
const store = new MonitorStore(settings, root);
const id = store.add("grok");
const monitor = store.settingsFor(id);
const profile = GLib.uuid_string_random();
const { directory, path } = collectorProfile(id, "sdk", profile);
const parent = GLib.path_get_dirname(directory);
try {
  monitor.set_string("usage-mode", "sdk");
  monitor.set_string("collector-sdk", profile);
  GLib.mkdir_with_parents(parent, 0o700);
  // A file in place of the directory forces NOT_DIRECTORY even when running as root.
  GLib.file_set_contents(directory, "blocked");
  assertEqual(store.remove(id), false);
  assertEqual(store.get(id)?.enabled, false);
  assertEqual(store.get(id)?.collector, profile);

  GLib.unlink(directory);
  GLib.mkdir_with_parents(directory, 0o700);
  GLib.file_set_contents(path, "synthetic");
  monitor.set_string("collector-enterprise", GLib.uuid_string_random());
  assertEqual(store.remove(id), true);
  assertEqual(store.get(id), null);
  assertEqual(GLib.file_test(path, GLib.FileTest.EXISTS), false);
} finally {
  store.destroy();
  GLib.unlink(path);
  GLib.unlink(directory);
  GLib.rmdir(directory);
  GLib.rmdir(parent);
}
