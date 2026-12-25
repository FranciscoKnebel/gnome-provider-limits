import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { assert, load, timers } from "../helpers/node-harness.mjs";

const { defaultValuesFor } = load("src/readers/fields.ts");
const { statusBarView } = load("src/ui/viewContext.ts");
const { snapshotMonitors } = load("src/server/snapshot.ts");

function monitor(id, overrides = {}) {
  return { ...defaultValuesFor("codex"), id, displayName: id, ...overrides };
}

class Actor {
  add_child() {}
}

async function startIndicator(t, monitors) {
  const handlers = new Map();
  const settings = {
    get_int: () => 10,
    get_string: () => "",
    connect(signal, handler) {
      handlers.set(signal, handler);
      return signal;
    },
    disconnect: (signal) => handlers.delete(signal),
  };
  const watched = new Set();
  const reads = [];
  const destroyed = [];
  const panel = [];
  const bar = [];
  let changed;
  let pending;

  const { ProviderLimitsIndicator } = load("src/extension.ts", {
    GObject: { registerClass: (klass) => klass },
    Gio: { icon_new_for_string: () => null },
    GLib: { ...timers(), getenv: () => null, build_filenamev: (parts) => parts.join("/") },
    St: { Icon: Actor, BoxLayout: Actor },
    PanelMenu: {
      Button: class extends Actor {
        menu = { addMenuItem() {} };
        _init() {}
        destroy() {}
      },
    },
    PanelWidget: class {
      setRunning() {}
      render(view) {
        panel.push(view.models.map((model) => model.monitorId));
      }
    },
    StatusBarWidget: class {
      render(view) {
        bar.push(statusBarView(view).models.map((model) => model.monitorId));
      }
    },
    MonitorStore: class {
      migrate() {}
      list() {
        return monitors;
      }
      watch(id) {
        watched.add(id);
      }
      release(id) {
        watched.delete(id);
      }
      onChange(handler) {
        changed = handler;
      }
      destroy() {}
    },
    CodexReader: class {
      constructor(config) {
        this.id = config.id;
      }
      async read() {
        reads.push(this.id);
        const lastUpdated = reads.length;
        await pending;
        return { provider: "codex", fields: [], status: "ok", fromCache: false, lastUpdated };
      }
      destroy() {
        destroyed.push(this.id);
      }
    },
  });
  const indicator = new ProviderLimitsIndicator();
  indicator._init({ getSettings: () => settings, path: "/test" });
  t.after(() => indicator.destroy());
  await setImmediate();

  return {
    indicator,
    watched,
    reads,
    destroyed,
    panel,
    bar,
    setOrder(...next) {
      monitors = next;
      handlers.get("changed::monitor-order")();
    },
    enable(id) {
      monitors = monitors.map((config) =>
        config.id === id ? { ...config, enabled: true } : config,
      );
      if (watched.has(id)) changed(id, "enabled");
    },
    holdReads() {
      const { promise, resolve } = Promise.withResolvers();
      pending = promise;
      return resolve;
    },
  };
}

test("moving Monitors immediately reuses results by ID across the Panel, Status Bar and Mobile", async (t) => {
  const a = monitor("a");
  const b = monitor("b", { visibility: "panel-only" });
  const c = monitor("c", { mobileVisible: false });
  const off = monitor("off", { enabled: false });
  const h = await startIndicator(t, [a, b, c, off]);
  const before = h.indicator.snapshotSource(1);
  assert.deepEqual(h.reads, ["a", "b", "c"]);
  h.setOrder(c, off, b, a);
  assert.deepEqual(h.panel.at(-1), ["c", "b", "a"]);
  assert.deepEqual(h.bar.at(-1), ["c", "a"]);
  const after = h.indicator.snapshotSource(2);
  assert.deepEqual(
    snapshotMonitors(after).monitors.map(({ id, lastUpdated }) => [id, lastUpdated]),
    [
      ["off", null],
      ["b", 2],
      ["a", 1],
    ],
  );
  assert.equal(after.results, before.results);
  assert.equal(after.lastRefreshAt, before.lastRefreshAt);
  assert.deepEqual(h.reads, ["a", "b", "c"]);
  assert.deepEqual(h.destroyed, []);
  assert.ok(h.watched.has("off"));
});

test("moving Monitors during a Running Refresh keeps the winning results in the new order", async (t) => {
  const a = monitor("a");
  const b = monitor("b");
  const h = await startIndicator(t, [a, b]);
  const complete = h.holdReads();
  const refresh = h.indicator.refresh();
  const before = h.indicator.snapshotSource(1);
  h.setOrder(b, a);
  assert.deepEqual(h.panel.at(-1), ["b", "a"]);
  assert.deepEqual(h.bar.at(-1), ["b", "a"]);
  assert.equal(h.indicator.snapshotSource(2).results, before.results);
  assert.deepEqual(h.reads, ["a", "b", "a", "b"]);
  complete();
  await refresh;

  const after = h.indicator.snapshotSource(3);
  assert.deepEqual(
    snapshotMonitors(after).monitors.map(({ id, lastUpdated }) => [id, lastUpdated]),
    [
      ["b", 4],
      ["a", 3],
    ],
  );
  assert.deepEqual(h.panel.at(-1), ["b", "a"]);
  assert.deepEqual(h.bar.at(-1), ["b", "a"]);
  assert.deepEqual(h.reads, ["a", "b", "a", "b"]);
  assert.deepEqual(h.destroyed, []);
});

test("Monitor additions, replacements and removals reconcile Readers, results and watches", async (t) => {
  const a = monitor("a");
  const b = monitor("b");
  const c = monitor("c");
  const off = monitor("off", { enabled: false });
  const h = await startIndicator(t, [a, off]);
  h.setOrder(b, off, a);
  await setImmediate();
  assert.deepEqual(h.reads, ["a", "b", "a"]);
  assert.deepEqual(h.panel.at(-1), ["b", "a"]);
  assert.deepEqual(h.watched, new Set(["a", "off", "b"]));

  h.setOrder(c, off, a);
  assert.deepEqual(h.destroyed, ["b"]);
  assert.deepEqual(h.panel.at(-1), ["a"]);
  assert.equal(h.indicator.snapshotSource(1).results.has("b"), false);
  await setImmediate();
  assert.deepEqual(h.panel.at(-1), ["c", "a"]);
  assert.deepEqual(h.watched, new Set(["a", "off", "c"]));

  h.setOrder(off, a, c);
  h.enable("off");
  await setImmediate();
  assert.deepEqual(h.panel.at(-1), ["off", "a", "c"]);
  h.setOrder(a);
  assert.deepEqual(h.panel.at(-1), ["a"]);
  assert.deepEqual(h.destroyed, ["b", "off", "c"]);
  assert.deepEqual(h.watched, new Set(["a"]));
  await setImmediate();
  assert.deepEqual([...h.indicator.snapshotSource(2).results.keys()], ["a"]);
});
