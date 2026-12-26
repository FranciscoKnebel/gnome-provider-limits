import { test } from "node:test";

import { assert, load } from "./node-harness.mjs";

test("setScrollViewChild uses add_actor when set_child is unavailable", () => {
  const { setScrollViewChild } = load("src/helpers/scroll.ts");
  const actor = {};

  const modernCalls = [];
  setScrollViewChild({ set_child: (child) => modernCalls.push(child) }, actor);
  assert.deepEqual(modernCalls, [actor]);
  assert.strictEqual(modernCalls[0], actor);

  const legacyCalls = [];
  setScrollViewChild({ add_actor: (child) => legacyCalls.push(child) }, actor);
  assert.deepEqual(legacyCalls, [actor]);
  assert.strictEqual(legacyCalls[0], actor);
});
