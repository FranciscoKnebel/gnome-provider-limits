import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { assert, load, timers } from "../helpers/node-harness.mjs";

const { snapshotMonitors } = load("src/server/snapshot.ts");

class Settings {
  handlers = new Map();
  position = "right";
  order = ["work", "personal"];
  constructor(provider) {
    this.provider = provider;
  }
  get_string(key) {
    if (key === "status-bar-position") return this.position;
    if (key === "provider") return this.provider;
    if (key === "visibility") return "both";
    return "";
  }
  get_boolean() {
    return true;
  }
  get_strv(key) {
    if (key === "monitor-order") return this.order;
    if (key === "status-fields")
      return [this.provider === "google" ? "used_percent_session" : "used_percent_primary"];
    return [];
  }
  get_int() {
    return 10;
  }
  connect(name, fn) {
    assert.ok(!this.handlers.has(name), name);
    this.handlers.set(name, fn);
    return fn;
  }
  disconnect(fn) {
    for (const [name, handler] of this.handlers) {
      if (handler === fn) this.handlers.delete(name);
    }
  }
  move(position) {
    this.position = position;
    this.handlers.get("changed::status-bar-position")();
  }
}

function setup(t, { provider = "codex", runSubprocess } = {}) {
  const clock = { now: Date.now() };
  t.mock.method(Date, "now", () => clock.now);
  const settings = new Settings(provider);
  const monitors = [];
  const readers = [];
  const reads = [];
  const buttons = [];
  const glib = timers();
  let listener;
  let sqliteClears = 0;
  const { default: ExtensionClass } = load("src/extension.ts", {
    Extension: class {
      path = "/tmp/ext";
      metadata = { "version-name": "0.4.5" };
      getSettings() {
        return settings;
      }
    },
    GLib: {
      ...glib,
      getenv: () => null,
      get_home_dir: () => "/home/test",
      get_monotonic_time: () => clock.now * 1000,
      build_filenamev: (parts) => parts.join("/"),
    },
    Gio: {
      icon_new_for_string: (path) => path,
      SettingsSchemaSource: {
        new_from_directory: () => ({ lookup: () => ({}) }),
        get_default: () => null,
      },
      Settings: class extends Settings {
        constructor() {
          super(provider);
          monitors.push(this);
        }
      },
    },
    St: {
      BoxLayout: class {
        add_child(widget) {
          this.children.push(widget);
        }
        children = [];
      },
      Icon: Object,
    },
    PanelMenu: {
      Button: class {
        menu = { addMenuItem: (panel) => (this.panel = panel) };
        add_child(box) {
          this.statusBar = box.children.at(-1);
        }
        destroy() {
          assert.ok(!this.destroyed);
          this.destroyed = true;
          this.onDestroy?.();
        }
      },
    },
    Main: {
      panel: {
        addToStatusArea(_uuid, button, _index, box) {
          assert.ok(!buttons.length || buttons.at(-1).destroyed);
          button.box = box;
          buttons.push(button);
        },
      },
    },
    StatusBarWidget: class {
      frames = [];
      render(view) {
        this.frames.push(view);
      }
    },
    PanelWidget: class {
      frames = [];
      constructor(_settings, _openPreferences, forceRefresh) {
        this.forceRefresh = forceRefresh;
      }
      render(view, at) {
        this.frames.push({ view, at });
      }
      setRunning(running) {
        this.running = running;
      }
    },
    CodexReader: class {
      constructor(monitor) {
        this.id = monitor.id;
        readers.push(this);
      }
      read({ force }) {
        const { promise, resolve } = Promise.withResolvers();
        reads.push({
          id: this.id,
          force,
          finish: (value) =>
            resolve({
              provider: "codex",
              status: "ok",
              lastUpdated: Date.now(),
              fromCache: false,
              fields: [{ name: "used_percent_primary", status: "ok", value }],
            }),
        });
        return promise;
      }
      destroy() {
        assert.ok(!this.destroyed);
        this.destroyed = true;
      }
    },
    RemoteApiController: class {
      constructor(_settings, _path, snapshots) {
        assert.equal(snapshots.extensionVersion, "0.4.5");
        this.read = snapshots.readSnapshot;
      }
      start() {
        assert.ok(!buttons.at(-1).destroyed);
        assert.ok(!listener || listener.stopped);
        listener = this;
      }
      destroy() {
        this.stopped = true;
      }
    },
    resolveGoogleExecutable: async () => ({ path: "/test/agy", identity: "test" }),
    runSubprocess,
    configureTranslations: async () => {},
    clearSqliteCache: () => sqliteClears++,
    logError: (_message, error) => {
      throw error;
    },
  });
  return {
    ext: new ExtensionClass(),
    clock,
    settings,
    monitors,
    readers,
    reads,
    buttons,
    glib,
    listener: () => listener,
    sqliteClears: () => sqliteClears,
  };
}

test("moving the Status Bar keeps the published Remote API snapshot and the scheduled Refresh", async (t) => {
  const { ext, settings, readers, monitors, reads, buttons, glib, listener } = setup(t);
  ext.enable();
  await setImmediate();
  assert.equal(buttons[0].box, "right");
  assert.deepEqual(
    reads.map(({ id }) => id),
    ["work", "personal"],
  );
  for (const read of reads) read.finish(42);
  await setImmediate();
  const mobile = listener();
  const before = snapshotMonitors(mobile.read(123));
  assert.deepEqual(
    before.monitors.map((m) => m.primary.usedPercent),
    [42, 42],
  );
  assert.ok(before.lastRefreshAt);
  const watches = monitors.map((monitor) => new Map(monitor.handlers));
  const sources = [...glib.sources.keys()];
  buttons[0].onDestroy = () => assert.deepEqual(snapshotMonitors(mobile.read(123)), before);
  settings.move("right");
  assert.equal(buttons.length, 1);
  settings.move("left");
  assert.equal(buttons[1].box, "left");
  assert.equal(listener(), mobile);
  assert.deepEqual(snapshotMonitors(mobile.read(123)), before);
  assert.equal(reads.length, 2);
  assert.equal(readers.length, 2);
  assert.equal(monitors.length, 2);
  assert.deepEqual(
    monitors.map((monitor) => monitor.handlers),
    watches,
  );
  assert.ok(readers.every((reader) => !reader.destroyed));
  assert.deepEqual([...glib.sources.keys()], sources);
  assert.equal(buttons[1].panel.frames.at(-1).at, before.lastRefreshAt);
  assert.equal(buttons[1].panel.running, true, "preserve the minimum indicator duration");
  glib.fire(sources.at(-1));
  assert.equal(buttons[1].panel.running, false);
  assert.equal(buttons[0].panel.running, true, "stop only the current Panel");
  ext.disable();
});

test("a move during Force Refresh publishes the outstanding read once on the new display", async (t) => {
  const { ext, clock, settings, reads, buttons, glib, listener } = setup(t);
  ext.enable();
  await setImmediate();
  clock.now += 3000;
  for (const read of reads) read.finish(42);
  await setImmediate();
  const original = buttons[0];
  const initialFrames = original.panel.frames.length;
  const snapshot = () => snapshotMonitors(listener().read(123));
  const previous = snapshot();
  assert.equal(original.panel.running, false);
  original.panel.forceRefresh();
  assert.equal(original.panel.running, true);
  assert.deepEqual(
    reads.map(({ force }) => force),
    [false, false, true, true],
  );
  reads[2].finish(51);
  await setImmediate();

  settings.move("left");
  const current = buttons[1];
  assert.equal(current.panel.running, true);
  assert.deepEqual(snapshot(), previous);
  assert.equal(reads.length, 4);
  assert.equal(current.panel.frames.length, 1);
  assert.equal(current.panel.frames[0].at, previous.lastRefreshAt);
  assert.equal(current.statusBar.frames[0], current.panel.frames[0].view);
  assert.deepEqual(
    current.statusBar.frames[0].models.map((m) => m.statusViews[0].valueText),
    ["42%", "42%"],
  );

  clock.now += 3000;
  reads[3].finish(57);
  await setImmediate();
  assert.equal(reads.length, 4);
  assert.equal(current.panel.running, false);
  assert.equal(current.panel.frames.length, 2);
  assert.equal(current.panel.frames[1].at, clock.now);
  assert.equal(current.statusBar.frames.length, 2);
  assert.deepEqual(
    current.statusBar.frames[1].models.map((m) => m.statusViews[0].valueText),
    ["51%", "57%"],
  );
  assert.equal(snapshot().lastRefreshAt, clock.now);
  assert.deepEqual(
    snapshot().monitors.map((m) => m.primary.usedPercent),
    [51, 57],
  );
  assert.equal(original.panel.frames.length, initialFrames);
  assert.equal(original.panel.running, true);
  assert.equal(glib.sources.size, 1);
  ext.disable();
});

test("disable after a move cleans up and old scheduled reads cannot publish after re-enable", async (t) => {
  const { ext, clock, settings, monitors, reads, readers, buttons, glib, listener, sqliteClears } =
    setup(t);
  ext.enable();
  await setImmediate();
  clock.now += 3000;
  for (const read of reads) read.finish(42);
  await setImmediate();

  const [timer] = glib.sources.keys();
  glib.fire(timer);
  settings.move("left");
  assert.equal(reads.length, 4);
  assert.equal(buttons[1].panel.running, true);
  settings.handlers.get("changed::panel-style")();
  const first = listener();
  ext.disable();
  assert.equal(first.stopped, true);
  assert.equal(first.read(123), null);
  assert.ok(buttons.every((button) => button.destroyed));
  assert.ok(readers.every((reader) => reader.destroyed));
  assert.ok(monitors.every((monitor) => monitor.handlers.size === 0));
  assert.equal(settings.handlers.size, 0);
  assert.equal(glib.sources.size, 0);
  assert.equal(sqliteClears(), 1);

  ext.enable();
  await setImmediate();
  assert.notEqual(listener(), first);
  assert.equal(readers.length, 4);
  assert.equal(reads.length, 6);
  assert.equal(buttons[2].box, "left");
  reads[2].finish(66);
  reads[3].finish(66);
  await setImmediate();
  assert.equal(listener().read(124).lastRefreshAt, null);
  assert.equal(listener().read(124).results.size, 0);
  assert.equal(buttons[2].panel.running, true);
  assert.equal(glib.sources.size, 1);
  reads[4].finish(15);
  reads[5].finish(19);
  await setImmediate();
  assert.deepEqual(
    snapshotMonitors(listener().read(125)).monitors.map((m) => m.primary.usedPercent),
    [15, 19],
  );
  ext.disable();
  assert.equal(glib.sources.size, 0);
  assert.equal(settings.handlers.size, 0);
  assert.equal(sqliteClears(), 2);
});

test("moving preserves a shared Google quota probe until the last Monitor is removed", async (t) => {
  const probes = [];
  const { ext, settings, glib, monitors } = setup(t, {
    provider: "google",
    runSubprocess(_args, { cancellable }) {
      const { promise, resolve } = Promise.withResolvers();
      probes.push({ cancellable, resolve });
      return promise;
    },
  });
  ext.enable();
  await setImmediate();
  assert.equal(probes.length, 1);
  settings.move("left");
  await setImmediate();
  assert.equal(probes.length, 1);
  assert.equal(probes[0].cancellable.is_cancelled(), false);

  settings.order = ["personal"];
  settings.handlers.get("changed::monitor-order")();
  await setImmediate();
  assert.equal(monitors[0].handlers.size, 0);
  assert.equal(probes[0].cancellable.is_cancelled(), false);
  settings.order = [];
  settings.handlers.get("changed::monitor-order")();
  assert.equal(probes[0].cancellable.is_cancelled(), true);
  probes[0].resolve({ stdout: "" });
  await setImmediate();
  assert.equal(probes.length, 1);
  ext.disable();
  assert.equal(glib.sources.size, 0);
});
