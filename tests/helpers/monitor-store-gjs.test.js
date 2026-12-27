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

  await test("a failed credential deletion keeps a disabled Monitor for retry", () => {
    const home = GLib.dir_make_tmp("monitor-credentials-XXXXXX");
    const launcher = Gio.SubprocessLauncher.new(
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    launcher.setenv("XDG_CONFIG_HOME", home, true);
    launcher.setenv("GSETTINGS_BACKEND", "memory", true);
    try {
      const child = launcher.spawnv([
        "gjs",
        "-m",
        ROOT + "/tests/fixtures/monitor-profile-removal.mjs",
        home,
      ]);
      const [, stdout, stderr] = child.communicate_utf8(null, null);
      if (!child.get_successful()) throw new Error(`isolated GJS failed: ${stdout} ${stderr}`);
    } finally {
      GLib.rmdir(home);
    }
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

  await test("usage mode is opt-in, isolated per Monitor and cleared on removal", () => {
    const settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    resetMain(settings);
    resetMonitors();
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const first = store.add("cursor");
    const second = store.add("cursor");
    const values = store.settingsFor(first);
    const changes = [];
    store.onChange((id, key) => changes.push([id, key]));
    store.watch(first);
    values.set_string("usage-mode", "enterprise");
    assertEqual(store.get(first).usageMode, "enterprise");
    assertEqual(store.get(second).usageMode, "manual");
    assertEqual(changes[0][1], "usage-mode");
    assertEqual(store.get(first).collector, "");
    values.set_string("collector-enterprise", "opaque");
    values.set_string("collector-export", "/tmp/example.csv");
    assertEqual(store.get(first).collector, "opaque");
    assertEqual(store.get(second).collector, "");
    assertEqual(changes[1][1], "collector-enterprise");
    values.set_string("usage-mode", "export");
    assertEqual(store.get(first).collector, "/tmp/example.csv");
    values.set_string("usage-mode", "manual");
    assertEqual(store.get(first).collector, "");
    store.remove(first);
    assertEqual(values.get_string("usage-mode"), "manual");
    assertEqual(values.get_string("collector-enterprise"), "");
    assertEqual(values.get_string("collector-export"), "");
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
