import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { load } from "./node-harness.mjs";

test("imports resolve from the real module graph without injected globals", () => {
  const { ScopedReader } = load("src/readers/scoped.ts", "({ ScopedReader })");
  assert.equal(typeof ScopedReader, "function");

  const { PROVIDER_FIELDS } = load("src/readers/fields.ts", "({ PROVIDER_FIELDS })");
  assert.ok(PROVIDER_FIELDS.codex.length > 0);
});

test("per-test stubs override imported bindings while the rest of the graph stays real", () => {
  const BaseReader = class {
    constructor(monitor) {
      this.monitor = monitor;
    }
    destroy() {}
  };
  const { ScopedReader } = load("src/readers/scoped.ts", "({ ScopedReader })", {
    BaseReader,
  });
  assert.equal(Object.getPrototypeOf(ScopedReader), BaseReader);
});

test("the harness no longer executes transpiled sources in a vm", () => {
  const source = readFileSync(new URL("./node-harness.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /runInNewContext/);
  assert.doesNotMatch(source, /replace\(\/\^import/);
  assert.match(source, /transpileModule/);
});
