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
  const K = load("src/extension.ts", "ProviderLimitsIndicator", {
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
      unwatch() {}
      destroy() {}
    },
    readerResultsEqual: (a, b) => JSON.stringify(a.fields) === JSON.stringify(b.fields),
    currentRefreshInterval: () => 10,
    ReaderStatus: { ERROR: "ERROR" },
    DEFAULT_REFRESH_SHORT_INTERVAL_SECONDS: 10,
    PROVIDER_FIELDS: {},
    resolveLocale: () => "en",
    viewContextFor: () => ({ marker: "view" }),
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
    _refreshGeneration: 0,
    _pendingRefreshes: 0,
    _monitors: new Map([["codex", { id: "codex", provider: "codex", enabled: true }]]),
    _readers: new Map(),
    _results: new Map(),
    _store: {
      onChange() {},
      destroy() {},
    },
    _stableReads: 0,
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
  return { i, glib, calls };
}

test("stable Refresh updates visible timestamps/countdowns while Panel is open", async () => {
  const { i, calls } = indicator();
  let at = 100;
  i._readers.set("codex", { read: async () => ({ fields: [{ value: 42 }], lastUpdated: at }) });
  await i.refresh();
  at = 200;
  await i.refresh();
  assert.equal(i._stableReads, 1);
  assert.equal(calls.filter(([name]) => name === "panel").length, 2);
  assert.equal(calls.filter(([name]) => name === "status").length, 2);
  assert.equal(i._results.get("codex").lastUpdated, 200);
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
    assert.equal(i._pendingRefreshes, 0);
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
    unwatch: (id) => watched.delete(id),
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
