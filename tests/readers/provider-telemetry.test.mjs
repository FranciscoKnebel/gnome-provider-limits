import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { assert } from "../helpers/node-harness.mjs";

test("the standalone telemetry collector passes its offline SDK, Enterprise and file tests", () => {
  const result = spawnSync("python3", ["-I", "-B", "tests/readers/provider_telemetry_test.py"], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
});
