import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const output = new URL("../dist-test/", import.meta.url);
const tsc = new URL("../node_modules/typescript/bin/tsc", import.meta.url);
rmSync(output, { recursive: true, force: true });

// Type checking uses the GJS-aware bundler configuration. Both Node suites
// execute the same CommonJS output so c8 can merge their V8 function ranges.
const build = spawnSync(
  process.execPath,
  [
    fileURLToPath(tsc),
    "-p",
    "tsconfig.test.json",
    "--noCheck",
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--verbatimModuleSyntax",
    "false",
  ],
  { stdio: "inherit" },
);
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);
writeFileSync(new URL("package.json", output), '{"type":"commonjs"}\n');
