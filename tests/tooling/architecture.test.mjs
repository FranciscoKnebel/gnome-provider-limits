import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { projectFixture } from "./project-fixture.mjs";

const config = fileURLToPath(new URL("../../.dependency-cruiser.mjs", import.meta.url));
const cli = fileURLToPath(
  new URL("../../node_modules/dependency-cruiser/bin/dependency-cruiser.mjs", import.meta.url),
);

test("dependency-cruiser rejects Reader and helper imports of UI", (t) => {
  const { cwd: project, write } = projectFixture(t, "provider-boundaries-");
  const cruise = () =>
    spawnSync(process.execPath, [cli, "src", "--config", config, "--output-type", "err"], {
      cwd: project,
      encoding: "utf8",
    });

  write("tsconfig.json", '{"compilerOptions":{"moduleResolution":"bundler","module":"esnext"}}');
  write("src/readers/types.ts", "export type Reading = number;");
  write(
    "src/ui/index.ts",
    'import type { Reading } from "../readers/types.js"; export const n: Reading = 1;',
  );
  const allowed = cruise();
  assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);

  const importUi = 'export { n } from "../ui/index.js";';
  write("src/readers/invalid.ts", importUi);
  write("src/helpers/invalid.ts", importUi);
  const forbidden = cruise();
  assert.notEqual(forbidden.status, 0);
  assert.match(forbidden.stderr + forbidden.stdout, /readers-no-ui/);
  assert.match(forbidden.stderr + forbidden.stdout, /helpers-no-ui/);
});
