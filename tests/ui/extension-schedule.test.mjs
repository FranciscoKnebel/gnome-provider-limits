import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { enableExtension } from "../helpers/extension-harness.mjs";
import { assert, load, timers } from "../helpers/node-harness.mjs";

const { defaultValuesFor } = load("src/readers/fields.ts");

async function scheduledDelays(t, results, overrides = {}) {
  const values = {
    "refresh-short-interval-seconds": 10,
    "refresh-long-interval-seconds": 120,
    "refresh-stable-reads-threshold": 3,
    ...overrides,
  };
  const glib = timers();
  const schedule = t.mock.method(glib, "timeout_add_seconds");
  let reading = { status: "error", fields: [] };
  await enableExtension(t, {
    glib,
    settings: {
      get_string: () => "",
      get_int: (key) => values[key],
      connect: () => 1,
      disconnect() {},
    },
    MonitorStore: class {
      migrate() {}
      list() {
        return [{ ...defaultValuesFor("codex"), id: "codex" }];
      }
      onChange() {}
      watch() {}
      destroy() {}
    },
    CodexReader: class {
      async read() {
        return reading;
      }
      destroy() {}
    },
  });
  for (const result of results) {
    reading = result;
    glib.fire(schedule.mock.calls.at(-1).result);
    await setImmediate();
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
