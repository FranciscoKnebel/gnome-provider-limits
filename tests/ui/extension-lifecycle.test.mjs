import { test } from "node:test";

import { assert, load, timers } from "../helpers/node-harness.mjs";

function StubExtension() {}

class StubMonitorReader {
  read() {
    return Promise.resolve({ fields: [], status: "ok" });
  }
  destroy() {}
}

function indicator(onChangeCapture) {
  const glib = timers();
  glib.getenv = () => null;
  let disposed = false;
  const calls = [];
  const { ProviderLimitsIndicator: K } = load("src/extension.ts", {
    GObject: { registerClass: (k) => k },
    PanelMenu: {
      Button: class {
        destroy() {
          disposed = true;
        }
      },
    },
    Extension: StubExtension,
    GLib: glib,
    READER_REBUILD_KEYS: new Set(["provider", "auth-path", "cli-path", "state-dir", "enabled"]),
    MonitorStore: class {
      migrate() {}
      normalizeOrder() {}
      onChange(fn) {
        onChangeCapture?.(fn);
      }
      list() {
        return [];
      }
      get() {
        return null;
      }
      settingsFor() {
        return null;
      }
      watch() {}
      release() {}
      destroy() {}
    },
    PROVIDER_FIELDS: {},
    resolveLocale: () => "en",
    viewContextFor: (monitors) => ({
      ids: [...monitors.values()].filter((m) => m.enabled).map((m) => m.id),
    }),
    CodexReader: class {
      constructor(monitor) {
        this.monitor = monitor;
      }
      read() {
        return Promise.resolve({ fields: [], status: "ok" });
      }
      destroy() {}
    },
    ClaudeReader: StubMonitorReader,
    OpenCodeReader: StubMonitorReader,
    GrokReader: StubMonitorReader,
    CursorReader: StubMonitorReader,
    GoogleReader: StubMonitorReader,
    _: (message) => message,
  });
  const i = new K();
  Object.assign(i, {
    _destroyed: false,
    _monitors: new Map([["codex", { id: "codex", provider: "codex", enabled: true }]]),
    _readers: new Map(),
    _store: {
      onChange() {},
      destroy() {},
    },
    _refreshSourceId: null,
    _refreshStopSourceId: null,
    _renderDebounceId: null,
    _settingsChangedIds: [],
    _menuStateChangedId: 0,
    _settings: { get_strv: () => ["codex"], get_int: () => 10, get_string: () => "" },
    menu: { isOpen: true },
    _statusBar: {
      render: (r) => {
        assert.ok(!disposed);
        calls.push(["status", r]);
      },
    },
    _panel: {
      render: (r, at) => {
        assert.ok(!disposed);
        calls.push(["panel", r, at]);
      },
      setRunning: (v) => {
        assert.ok(!disposed);
        calls.push(["running", v]);
      },
    },
  });
  i._refresh = i._createRefreshCoordinator();
  return { i, glib, calls };
}

test("stable Refresh updates visible timestamps/countdowns while Panel is open", async () => {
  const { i, calls } = indicator();
  let at = 100;
  let reads = 0;
  i._readers.set("codex", {
    read: async () => {
      reads++;
      return { fields: [{ value: 42 }], lastUpdated: at };
    },
  });
  await i.refresh();
  at = 200;
  await i.refresh();
  assert.equal(calls.filter(([name]) => name === "panel").length, 2);
  assert.equal(calls.filter(([name]) => name === "status").length, 2);
  assert.equal(i._refresh.results.get("codex").lastUpdated, 200);
  const snapshot = i.snapshotSource(300);
  assert.equal(snapshot.results, i._refresh.results);
  assert.equal(snapshot.monitors, i._monitors);
  assert.equal(snapshot.lastRefreshAt, i._refresh.lastRefreshAt);
  assert.equal(snapshot.serverTime, 300);
  assert.equal(reads, 2, "reading the Mobile snapshot does not start a Refresh");
});

test("scheduled timer releases its ID before dispatch, including overlapping Refresh", async () => {
  const { i, glib } = indicator();
  i._restartRefreshTimer();
  glib.fire(i._refreshSourceId);
  assert.equal(i._refreshSourceId, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.notEqual(i._refreshSourceId, null);
  i.destroy();
  assert.equal(glib.sources.size, 0);
});

async function scheduledDelays(t, results, overrides = {}) {
  const { i, glib } = indicator();
  t.after(() => i.destroy());
  const settings = {
    "refresh-short-interval-seconds": 10,
    "refresh-long-interval-seconds": 120,
    "refresh-stable-reads-threshold": 3,
    ...overrides,
  };
  i._settings.get_int = (key) => settings[key];
  const schedule = t.mock.method(glib, "timeout_add_seconds");
  let reading;
  i._readers.set("codex", {
    read: async () => reading,
    destroy() {},
  });
  i._restartRefreshTimer();
  for (const result of results) {
    reading = result;
    glib.fire(i._refreshSourceId);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return schedule.mock.calls.slice(1).map((call) => call.arguments[1]);
}

test("identical Reader errors keep scheduling short Refresh cycles", async (t) => {
  const error = { status: "error", fields: [], lastError: "failure" };
  assert.deepEqual(await scheduledDelays(t, [error, error, error, error]), [10, 10, 10, 10]);
});

test("recovery needs three unchanged reads before going long and a change goes short", async (t) => {
  const error = { status: "error", fields: [], lastError: "failure" };
  const readings = [50, 50, 50, 50, 50, 51].map((value, lastUpdated) => ({
    status: "ok",
    fields: [{ name: "used", value, status: "ok" }],
    lastUpdated,
  }));
  const delays = await scheduledDelays(t, [error, ...readings]);
  assert.deepEqual(delays, [10, 10, 10, 10, 120, 120, 10]);
});

test("Reader UNAVAILABLE goes long immediately while PARTIAL waits for stability", async (t) => {
  const unavailable = { status: "unavailable", fields: [] };
  const partial = {
    status: "partial",
    fields: [
      { name: "used", value: 50, status: "ok" },
      { name: "reset", value: null, status: "unavailable" },
    ],
  };
  const delays = await scheduledDelays(t, [unavailable, partial, partial, partial, partial]);
  assert.deepEqual(delays, [120, 10, 10, 10, 120]);
});

test("the Refresh timer respects the configured threshold and the ten-second floor", async (t) => {
  const ok = { status: "ok", fields: [] };
  const delays = await scheduledDelays(t, [ok, ok, ok], {
    "refresh-short-interval-seconds": 1,
    "refresh-long-interval-seconds": 240,
    "refresh-stable-reads-threshold": 2,
  });
  assert.deepEqual(delays, [10, 10, 240]);
});

for (const elapsed of [0, 3000])
  test(`pending completion after destroy creates no timers/UI (${elapsed}ms)`, async () => {
    const { i, glib, calls } = indicator();
    let complete;
    i._readers.set("codex", {
      read: () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
      destroy() {},
    });
    const pending = i.refresh();
    i.destroy();
    const before = calls.length;
    const now = Date.now;
    Date.now = () => now() + elapsed;
    try {
      complete({ fields: [], lastUpdated: 100 });
      await pending;
    } finally {
      Date.now = now;
    }
    assert.equal(calls.length, before);
    assert.equal(glib.sources.size, 0);
    await i.refresh();
    assert.equal(calls.length, before);
  });

test("disabled monitors stay watched and are recreated when re-enabled", async () => {
  let handler;
  const { i } = indicator((fn) => {
    handler = fn;
  });
  const configs = new Map([["codex", { id: "codex", provider: "codex", enabled: true }]]);
  const watched = new Set();
  let destroyed = 0;

  i._monitors = new Map();
  i._store = {
    onChange(fn) {
      handler = fn;
    },
    list: () => [...configs.values()],
    get: (id) => configs.get(id) ?? null,
    watch: (id) => watched.add(id),
    release: (id) => watched.delete(id),
    destroy() {},
  };
  i._settings = {
    get_strv: () => ["codex"],
    get_int: () => 10,
    get_string: () => "",
    connect: () => 1,
    disconnect() {},
  };
  i._connectSettingsSignals();
  i._reconcileMonitors();
  assert.equal(i._readers.size, 1, "enabled monitor gets a reader");
  assert.ok(watched.has("codex"), "enabled monitor is watched");

  configs.set("codex", { ...configs.get("codex"), enabled: false });
  i._readers.get("codex").destroy = () => {
    destroyed++;
  };
  handler("codex", "enabled");
  assert.equal(i._readers.size, 0, "disabling drops the reader");
  assert.equal(destroyed, 1, "the old reader is destroyed");
  assert.ok(watched.has("codex"), "disabled monitor remains watched");

  configs.set("codex", { ...configs.get("codex"), enabled: true });
  handler("codex", "enabled");
  assert.equal(i._readers.size, 1, "re-enabling recreates the reader");
  assert.ok(watched.has("codex"), "monitor is still watched");
  i.destroy();
});

for (const action of ["disable", "remove"]) {
  test(`${action} renders immediately while another Reader is pending`, async () => {
    const { i, calls } = indicator();
    const configs = new Map([
      ["codex", { id: "codex", provider: "codex", enabled: true }],
      ["claude", { id: "claude", provider: "claude", enabled: true }],
    ]);
    const watched = new Set();
    let changed;
    let orderChanged;
    let complete;
    i._monitors = new Map();
    i._store = {
      onChange: (handler) => {
        changed = handler;
      },
      list: () => [...configs.values()],
      get: (id) => configs.get(id) ?? null,
      watch: (id) => watched.add(id),
      release: (id) => watched.delete(id),
      destroy() {},
    };
    i._settings = {
      get_int: () => 10,
      get_string: () => "",
      connect: (signal, handler) => {
        if (signal === "changed::monitor-order") orderChanged = handler;
        return 1;
      },
      disconnect() {},
    };
    i._connectSettingsSignals();
    i._reconcileMonitors();
    i._readers.set("claude", {
      read: () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
      destroy() {},
    });
    if (action === "disable") {
      configs.set("codex", { ...configs.get("codex"), enabled: false });
      changed("codex", "enabled");
    } else {
      configs.delete("codex");
      orderChanged();
      assert.equal(watched.has("codex"), false);
    }
    const rendered = calls.filter(([name]) => name === "panel");
    assert.equal(rendered.length, 1);
    assert.deepEqual(Array.from(rendered[0][1].ids), ["claude"]);
    complete({ fields: [], status: "ok", lastUpdated: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    i.destroy();
  });
}

test("removing a disabled Monitor releases its watch", () => {
  const { i } = indicator();
  const configs = new Map([["codex", { id: "codex", provider: "codex", enabled: false }]]);
  const watched = new Set();
  i._monitors = new Map();
  i._store = {
    list: () => [...configs.values()],
    watch: (id) => watched.add(id),
    release: (id) => watched.delete(id),
    destroy() {},
  };
  i._reconcileMonitors();
  assert.ok(watched.has("codex"));
  configs.clear();
  i._reconcileMonitors();
  assert.equal(watched.has("codex"), false);
  i.destroy();
});

test("refresh interval settings changes reschedule the active timer", () => {
  const { i, glib } = indicator();
  const handlers = new Map();
  let interval = 300;
  i._settings = {
    get_int: () => interval,
    get_string: () => "",
    connect: (signal, fn) => {
      handlers.set(signal, fn);
      return handlers.size;
    },
    disconnect() {},
  };
  i._connectSettingsSignals();
  i._restartRefreshTimer();
  const initialSourceId = i._refreshSourceId;
  assert.ok(initialSourceId !== null);

  for (const key of [
    "changed::refresh-short-interval-seconds",
    "changed::refresh-long-interval-seconds",
    "changed::refresh-stable-reads-threshold",
  ]) {
    assert.ok(handlers.has(key), `must listen to ${key}`);
    const prevId = i._refreshSourceId;
    interval = 15;
    handlers.get(key)();
    assert.notEqual(i._refreshSourceId, prevId, `${key} replaces the scheduled timer`);
    assert.equal(glib.sources.size, 1, "previous timer source is removed");
  }
  i.destroy();
});

test("status-bar-position change destroys and recreates indicator cleanly", async () => {
  const handlers = new Map();
  let position = "right";
  const settings = {
    get_string: (key) => (key === "status-bar-position" ? position : ""),
    connect: (signal, fn) => {
      handlers.set(signal, fn);
      return handlers.size;
    },
    disconnect() {},
  };
  const statusArea = {};
  const added = [];
  const destroyed = [];
  let sqliteCacheCleared = 0;
  let readMobileSnapshot;
  let mobileStarts = 0;
  let mobileStops = 0;
  let created = 0;
  const IndicatorStub = class {
    constructor(_extension, googleQuotaSources) {
      this.id = ++created;
      this.uuid = null;
      this.googleQuotaSources = googleQuotaSources;
    }
    snapshotSource(serverTime) {
      return { serverTime, indicatorId: this.id };
    }
    destroy() {
      destroyed.push(this.id);
      if (this.uuid) delete statusArea[this.uuid];
    }
  };
  const { default: ExtensionClass } = load("src/extension.ts", {
    GObject: { registerClass: () => IndicatorStub },
    PanelMenu: { Button: StubExtension },
    RemoteApiController: class {
      constructor(extensionSettings, _extensionPath, snapshots) {
        assert.equal(extensionSettings, settings);
        assert.equal(snapshots.extensionVersion, "0.4.5");
        readMobileSnapshot = snapshots.readSnapshot;
      }
      start() {
        assert.equal(added.at(-1)?.ind.id, created, "Mobile starts after the indicator is mounted");
        mobileStarts++;
      }
      destroy() {
        mobileStops++;
      }
    },
    Extension: class {
      constructor() {
        this.path = "/tmp/ext";
        this.metadata = { "version-name": "0.4.5" };
      }
      getSettings() {
        return settings;
      }
    },
    GLib: {
      build_filenamev: (parts) => parts.join("/"),
      file_test: () => true,
    },
    Main: {
      panel: {
        statusArea,
        addToStatusArea(uuid, ind, _pos, box) {
          assert.equal(
            statusArea[uuid],
            undefined,
            "previous indicator must be unregistered first",
          );
          ind.uuid = uuid;
          statusArea[uuid] = ind;
          added.push({ ind, box });
        },
      },
    },
    PROVIDER_LIMITS_UUID: "provider-limits",
    GETTEXT_DOMAIN: "gnome-provider-limits",
    configureTranslations: async () => {},
    clearSqliteCache: () => {
      sqliteCacheCleared++;
    },
    logError: (msg, err) => {
      throw new Error(`${msg}: ${err}`);
    },
  });

  const ext = new ExtensionClass();
  ext.enable();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(added.length, 1);
  assert.equal(added[0].box, "right");
  assert.deepEqual(readMobileSnapshot(123), { serverTime: 123, indicatorId: 1 });

  position = "right";
  handlers.get("changed::status-bar-position")();
  assert.equal(added.length, 1, "unchanged effective box does not recreate indicator");

  position = "left";
  handlers.get("changed::status-bar-position")();
  assert.deepEqual(destroyed, [1]);
  assert.equal(added.length, 2);
  assert.equal(added[1].box, "left");
  assert.equal(added[1].ind.id, 2);
  assert.ok(added[0].ind.googleQuotaSources);
  assert.equal(added[1].ind.googleQuotaSources, added[0].ind.googleQuotaSources);
  assert.deepEqual(readMobileSnapshot(124), { serverTime: 124, indicatorId: 2 });
  assert.equal(mobileStarts, 1, "moving the indicator preserves the Mobile listener");
  assert.equal(mobileStops, 0);

  ext.disable();
  assert.equal(mobileStops, 1);
  assert.equal(readMobileSnapshot(125), null);
  assert.deepEqual(destroyed, [1, 2]);
  assert.equal(sqliteCacheCleared, 1, "disable clears the SQLite cache");

  ext.enable();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(added.length, 3);
  assert.equal(added[2].ind.googleQuotaSources, added[0].ind.googleQuotaSources);
  assert.equal(mobileStarts, 2);
  ext.disable();
  assert.equal(mobileStops, 2);
});
