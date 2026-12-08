import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { evaluateCoverage } from "../../scripts/coverage-thresholds.mjs";

const counts = (covered) =>
  Object.fromEntries(
    ["lines", "statements", "branches", "functions"].map((metric) => [
      metric,
      { total: 100, covered },
    ]),
  );
const config = {
  global: { lines: 90 },
  directories: { "src/readers": { lines: 95 }, "src/helpers": { lines: 95 } },
};

test("core directory coverage can fail while global coverage still passes", () => {
  const summary = {
    [fileURLToPath(new URL("../../src/readers/codexParser.ts", import.meta.url))]: counts(94),
    [fileURLToPath(new URL("../../src/helpers/retry.ts", import.meta.url))]: counts(100),
  };
  assert.deepEqual(evaluateCoverage(summary, config).failures, [
    "src/readers: lines 94.00% is below 95%",
  ]);
});

test("an empty report or a missing required directory fails the check", () => {
  assert.deepEqual(evaluateCoverage({}, config).failures, [
    "global: no coverage data",
    "src/readers: no coverage data",
    "src/helpers: no coverage data",
  ]);
});
