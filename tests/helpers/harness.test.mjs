import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "./node-harness.mjs";

test("imports resolve from the real module graph without injected globals", () => {
  const { ScopedReader } = load("src/readers/scoped.ts");
  assert.equal(typeof ScopedReader, "function");

  const { PROVIDER_FIELDS } = load("src/readers/fields.ts");
  assert.ok(PROVIDER_FIELDS.codex.length > 0);
});

test("per-test stubs override imported bindings while the rest of the graph stays real", () => {
  const BaseReader = class {
    constructor(monitor) {
      this.monitor = monitor;
    }
    destroy() {}
  };
  const { ScopedReader } = load("src/readers/scoped.ts", { BaseReader });
  assert.equal(Object.getPrototypeOf(ScopedReader), BaseReader);
});

test("load does not mutate process globals", () => {
  const before = {
    log: globalThis.log,
    logError: globalThis.logError,
    console: globalThis.console,
  };
  load("src/helpers/log.ts", { console: { warn() {} }, log() {} });
  assert.equal(globalThis.log, before.log);
  assert.equal(globalThis.logError, before.logError);
  assert.equal(globalThis.console, before.console);
});
