import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assertDeepEqual, assertEqual, assertNotNull } from "./assert.js";

const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);

const url = (relative) => GLib.Uri.resolve_relative(import.meta.url, relative, GLib.UriFlags.NONE);

function resetMain(settings) {
  for (const key of settings.list_keys()) settings.reset(key);
}

export async function run() {
  const results = [];
  const test = async (name, body) => {
    try {
      await body();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    }
  };

  GLib.setenv("GSETTINGS_BACKEND", "memory", true);
  GLib.setenv("GSETTINGS_SCHEMA_DIR", `${ROOT}/src/schemas`, true);

  const { SCHEMA_ID } = await import(url("../../dist/constants.js"));
  const { MONITOR_SCHEMA_ID, MONITOR_BASE_PATH } = await import(
    url("../../dist/helpers/monitor-identity.js")
  );
  const { MonitorStore } = await import(url("../../dist/helpers/monitor-store.js"));

  const resetMonitors = () => {
    for (const provider of ["codex", "claude", "opencode", "grok", "cursor", "google"]) {
      const monitor = new Gio.Settings({
        schema_id: MONITOR_SCHEMA_ID,
        path: `${MONITOR_BASE_PATH}legacy-${provider}/`,
      });
      for (const key of monitor.list_keys()) monitor.reset(key);
    }
  };

  await test("bundled schemas work without the default schema source", () => {
    const launcher = Gio.SubprocessLauncher.new(
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    launcher.unsetenv("GSETTINGS_SCHEMA_DIR");
    launcher.setenv("GSETTINGS_BACKEND", "memory", true);
    launcher.setenv("XDG_DATA_DIRS", "/dev/null", true);
    launcher.setenv("XDG_DATA_HOME", "/dev/null", true);
    const child = launcher.spawnv([
      "gjs",
      "-m",
      `${ROOT}/tests/fixtures/monitor-store-bundled-schema.mjs`,
    ]);
    const [, stdout, stderr] = child.communicate_utf8(null, null);
    if (!child.get_successful()) throw new Error(`isolated GJS failed: ${stdout} ${stderr}`);
  });

  await test("migration creates one monitor per enabled provider", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    resetMonitors();
    settings.set_boolean("codex-enabled", true);
    settings.set_boolean("claude-enabled", false);
    settings.set_boolean("opencode-enabled", false);
    settings.set_boolean("grok-enabled", false);
    settings.set_boolean("cursor-enabled", false);
    settings.set_boolean("google-enabled", true);
    settings.set_string("google-cli-path", "/tmp/google-auth.json");
    settings.set_strv("providers-order", ["google", "codex"]);

    const store = new MonitorStore(settings, `${ROOT}/src`);
    store.migrate();

    assertEqual(settings.get_int("settings-version"), 1, "version should be bumped");
    const monitors = store.list();
    assertEqual(monitors.length, 2, "two monitors should be created");
    assertEqual(monitors[0].id, "legacy-google", "first monitor follows legacy order");
    assertEqual(monitors[0].provider, "google", "provider should be google");
    assertEqual(monitors[0].authPath, "/tmp/google-auth.json", "auth path should be migrated");
    assertEqual(monitors[1].id, "legacy-codex", "second monitor is codex");

    const google = store.settingsFor(monitors[0].id);
    assertEqual(
      google.settings_schema.get_id(),
      MONITOR_SCHEMA_ID,
      "relocatable schema should be used",
    );
    assertEqual(
      google.path,
      `${MONITOR_BASE_PATH}legacy-google/`,
      "path should include the monitor id",
    );
    store.destroy();
  });

  await test("migration is idempotent", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    resetMonitors();
    settings.set_boolean("codex-enabled", true);
    const first = new MonitorStore(settings, `${ROOT}/src`);
    first.migrate();
    const before = first.list().map((monitor) => monitor.id);
    first.destroy();

    const second = new MonitorStore(settings, `${ROOT}/src`);
    second.migrate();
    assertDeepEqual(
      second.list().map((monitor) => monitor.id),
      before,
      "ids should be unchanged",
    );
    second.destroy();
  });

  await test("migration writes only the final order and later repairs it once", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    resetMonitors();
    settings.set_boolean("codex-enabled", true);
    settings.set_strv("monitor-order", ["stale", "stale", "bad/id"]);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const changes = [];
    const signal = settings.connect("changed::monitor-order", () =>
      changes.push(settings.get_strv("monitor-order")),
    );
    try {
      store.migrate();
      const migrated = store.list().map(({ id }) => id);
      assertDeepEqual(changes, [migrated], "no intermediate repair before seeding");
      settings.set_strv("monitor-order", ["overview", ...migrated, "bad/id", ...migrated]);
      changes.length = 0;
      store.migrate();
      store.migrate();
      assertDeepEqual(changes, [migrated], "repair the existing order without reseeding");
    } finally {
      settings.disconnect(signal);
      store.destroy();
    }
  });

  await test("migration retries rejected Monitor values, order, and version writes", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    resetMonitors();
    settings.set_boolean("codex-enabled", true);
    settings.set_string("codex-display-name", "Work");
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const legacy = store.settingsFor("legacy-codex");
    const expectFailure = () => {
      let message;
      try {
        store.migrate();
      } catch (error) {
        message = error.message;
      }
      assertEqual(message, "Failed to migrate Monitor settings");
      assertEqual(settings.get_int("settings-version"), 0);
    };
    const original = Gio.Settings.prototype.set_strv;
    try {
      Gio.Settings.prototype.set_strv = function (key, values) {
        return key !== "panel-fields" && original.call(this, key, values);
      };
      expectFailure();
      assertEqual(legacy.get_string("display-name"), "", "no partial record");
      assertDeepEqual(settings.get_strv("monitor-order"), []);
      Gio.Settings.prototype.set_strv = original;

      settings.set_strv = () => false;
      expectFailure();
      assertDeepEqual(settings.get_strv("monitor-order"), []);
      delete settings.set_strv;

      settings.set_int = () => false;
      expectFailure();
      const order = settings.get_strv("monitor-order");
      assertEqual(order.includes("legacy-codex"), true);
      delete settings.set_int;

      settings.set_strv = () => false;
      store.migrate();
      assertEqual(settings.get_int("settings-version"), 1);
      assertDeepEqual(settings.get_strv("monitor-order"), order);
      assertEqual(legacy.get_string("display-name"), "Work");
    } finally {
      Gio.Settings.prototype.set_strv = original;
      store.destroy();
    }
  });

  await test("rejected order changes preserve stored values and watches, and roll back new records", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    try {
      const id = store.add("google");
      const monitor = store.settingsFor(id);
      monitor.set_string("display-name", "Work");
      const changes = [];
      store.onChange((changedId, key) => changes.push([changedId, key]));
      store.watch(id);
      let attempted;
      settings.set_strv = (_key, values) => {
        attempted = values;
        return false;
      };

      store.remove(id);
      assertDeepEqual(attempted, []);
      assertEqual(store.get(id).displayName, "Work");
      assertEqual(store.get(id).provider, "google");
      monitor.set_string("display-name", "Personal");
      assertDeepEqual(changes, [[id, "display-name"]]);
      assertEqual(store.add("claude"), null);
      assertDeepEqual(settings.get_strv("monitor-order"), [id]);
      assertEqual(store.settingsFor(attempted[1]).get_user_value("provider"), null);
    } finally {
      store.destroy();
    }
  });

  await test("adding and removing a monitor updates monitor-order", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);

    const id = store.add("google");
    assertNotNull(id, "new monitor id should exist");
    assertDeepEqual(settings.get_strv("monitor-order"), [id], "monitor order should include id");
    assertEqual(store.list()[0].provider, "google", "new monitor keeps the chosen provider");

    store.remove(id);
    assertDeepEqual(settings.get_strv("monitor-order"), [], "monitor order should be empty");
    store.destroy();
  });

  await test("moves use the current normalized Monitor IDs and only write a real move", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const first = store.add("codex");
    const second = store.add("codex");
    const third = store.add("codex");
    const raw = [first, first, "overview", second, "bad/id", third];
    settings.set_strv("monitor-order", raw);
    const changes = [];
    const signal = settings.connect("changed::monitor-order", () =>
      changes.push(settings.get_strv("monitor-order")),
    );
    try {
      assertDeepEqual(
        store.list().map(({ id }) => id),
        [first, second, third],
      );
      assertEqual(store.get(second).id, second);
      assertEqual(store.move(first, first), false);
      assertEqual(store.move("bad/id", first), false);
      assertEqual(store.move("overview", second), false);
      assertEqual(store.move("missing", second), false);
      assertEqual(store.move(second, "missing"), false);
      assertDeepEqual(settings.get_strv("monitor-order"), raw, "reads and no-ops are pure");
      assertEqual(store.move(first, third), true);
      assertDeepEqual(changes, [[second, third, first]], "normalize before moving once");
      store.remove(third);
      assertEqual(store.move(first, third), false, "a removed target stays removed");
      assertEqual(store.move(third, first), false, "a removed source stays removed");
      assertDeepEqual(settings.get_strv("monitor-order"), [second, first]);
    } finally {
      settings.disconnect(signal);
      store.destroy();
    }
  });

  await test("removing a monitor resets dconf keys even when unopened on that store", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const writer = new MonitorStore(settings, `${ROOT}/src`);
    const id = writer.add("google");
    writer.settingsFor(id).set_string("display-name", "Custom Google");
    writer.destroy();

    const remover = new MonitorStore(settings, `${ROOT}/src`);
    remover.remove(id);
    remover.destroy();

    const verifier = new MonitorStore(settings, `${ROOT}/src`);
    assertEqual(
      verifier.settingsFor(id).get_string("display-name"),
      "",
      "removed monitor display-name should be reset to default",
    );
    verifier.destroy();
  });

  await test("schema rejects invalid provider and visibility values", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const id = store.add("google");
    const monitor = store.settingsFor(id);

    monitor.set_string("provider", "unknown-provider");
    assertEqual(monitor.get_string("provider"), "google", "invalid provider is ignored");
    monitor.set_string("visibility", "hidden");
    assertEqual(
      monitor.get_string("visibility"),
      "both",
      "invalid visibility falls back to default",
    );
    store.destroy();
  });

  await test("visibility persists on a monitor instance", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const id = store.add("google");

    store.settingsFor(id).set_string("visibility", "panel-only");
    assertEqual(store.list()[0].visibility, "panel-only", "visibility should round-trip");
    store.destroy();
  });

  await test("watch dispatches changes by monitor id and key", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const id = store.add("codex");
    const seen = [];
    store.onChange((changedId, key) => seen.push([changedId, key]));
    store.watch(id);

    store.settingsFor(id).set_string("display-name", "Work");
    assertDeepEqual(seen, [[id, "display-name"]], "change should carry id and key");
    store.destroy();
  });

  await test("release disconnects the watch and discards the instance without resetting values", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    settings.set_int("settings-version", 1);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const id = store.add("codex");
    const monitor = store.settingsFor(id);
    const seen = [];
    store.onChange((changedId, key) => seen.push([changedId, key]));
    store.watch(id);
    monitor.set_string("display-name", "Before");
    store.release(id);
    monitor.set_string("display-name", "After");
    assertDeepEqual(seen, [[id, "display-name"]], "released watch should not dispatch");
    const reopened = store.settingsFor(id);
    assertEqual(reopened === monitor, false, "release should discard the cached instance");
    assertEqual(reopened.get_string("display-name"), "After", "release must preserve settings");
    store.remove(id);
    store.destroy();
  });

  return results;
}
