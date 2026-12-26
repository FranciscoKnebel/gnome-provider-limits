import { test } from "node:test";

import { assert, load, timers } from "../helpers/node-harness.mjs";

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
  const { MonitorSession } = load("src/extension.ts", {
    GLib: glib,
    MonitorStore: class {
      onChange(fn) {
        onChangeCapture?.(fn);
      }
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
  const settings = { get_strv: () => ["codex"], get_int: () => 10, get_string: () => "" };
  const i = new MonitorSession({ path: "/tmp/ext" }, settings);
  i._monitors.set("codex", { id: "codex", provider: "codex", enabled: true });
  i._indicator = {
    destroy() {
      disposed = true;
    },
    statusBar: {
      render: (r) => {
        assert.ok(!disposed);
        calls.push(["status", r]);
      },
    },
    panel: {
      render: (r, at) => {
        assert.ok(!disposed);
        calls.push(["panel", r, at]);
      },
      setRunning: (v) => {
        assert.ok(!disposed);
        calls.push(["running", v]);
      },
    },
  };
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

for (const trigger of ["Force Refresh", "Reader replacement"]) {
  test(`${trigger} shortens a long timer without postponing earlier reads`, async (t) => {
    const { i, glib } = indicator();
    const schedule = t.mock.method(glib, "timeout_add_seconds");
    const settings = {
      "refresh-short-interval-seconds": 10,
      "refresh-long-interval-seconds": 120,
      "refresh-stable-reads-threshold": 1,
    };
    i._settings.get_int = (key) => settings[key];
    let value = 1;
    const reader = () => ({
      read: async () => ({ status: "ok", fields: [{ value }] }),
      destroy() {},
    });
    i._readers.set("codex", reader());
    await i.refresh();
    await i.refresh();
    i._restartRefreshTimer();
    const long = i._refreshSourceId;
    assert.equal(schedule.mock.calls.at(-1).arguments[1], 120);
    if (trigger === "Force Refresh") value++;
    else i._readers.set("codex", reader());
    await i.refresh({ force: trigger === "Force Refresh" });
    assert.equal(glib.sources.has(long), false);
    assert.equal(schedule.mock.calls.at(-1).arguments[1], 10);
    const short = i._refreshSourceId;
    await i.refresh({ force: true });
    assert.equal(i._refreshSourceId, short);
    i.destroy();
    assert.equal(glib.sources.size, 0);
  });
}

test("a failed Panel render leaves scheduled Refresh running", async (t) => {
  const { i, glib } = indicator();
  const errors = t.mock.method(console, "error", () => {});
  const render = t.mock.method(i._indicator.panel, "render");
  render.mock.mockImplementationOnce(() => {
    throw new Error("render failed");
  });
  i._restartRefreshTimer();
  glib.fire(i._refreshSourceId);
  await new Promise((resolve) => setImmediate(resolve));
  glib.fire(i._refreshSourceId);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(render.mock.callCount(), 2);
  assert.equal(errors.mock.callCount(), 1);
  i.destroy();
  assert.equal(glib.sources.size, 0);
});
