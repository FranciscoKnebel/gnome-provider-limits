import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

function readJson(relativePath) {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

function assertKnownKeys(config, schema, label) {
  const allowed = new Set(Object.keys(schema.properties ?? {}));
  for (const key of Object.keys(config)) {
    if (key === "$schema") continue;
    assert.ok(allowed.has(key), `${label}: unknown option "${key}"`);
  }
}

test("oxfmt configuration uses schema-backed options", () => {
  const schema = readJson("../node_modules/oxfmt/configuration_schema.json");
  const config = readJson("../.oxfmtrc.json");

  assertKnownKeys(config, schema, "oxfmt");
  assert.equal(config.singleQuote, false);
  assert.equal(config.tabWidth, 2);
  assert.equal(config.useTabs, false);
  assert.equal(config.endOfLine, "lf");
  assert.ok(config.ignorePatterns.includes("docs/"), "oxfmt must ignore the docs/ submodule");
});

test("oxlint configuration uses schema-backed options", () => {
  const schema = readJson("../node_modules/oxlint/configuration_schema.json");
  const config = readJson("../.oxlintrc.json");

  assertKnownKeys(config, schema, "oxlint");
  assert.ok(config.plugins.includes("import"), "oxlint import plugin must be enabled");
  assert.equal(config.rules["import/no-cycle"], "error");
  assert.equal(config.rules["typescript/no-unsafe-type-assertion"], "error");
  assert.ok(config.ignorePatterns.includes("docs/"), "oxlint must ignore the docs/ submodule");
});

test("quality scripts enforce the configured gates", () => {
  const pkg = readJson("../package.json");
  const lint = pkg.scripts.lint;

  for (const flag of [
    "--type-aware",
    "--import-plugin",
    "--deny-warnings",
    "--report-unused-disable-directives",
  ]) {
    assert.ok(lint.includes(flag), `lint script must include ${flag}`);
  }

  assert.match(pkg.scripts.typecheck, /typecheck:src/);
  assert.match(pkg.scripts.typecheck, /typecheck:tests/);
  assert.ok(pkg.engines?.node, "package.json must declare an engines.node range");
  assert.ok(pkg.packageManager, "package.json must pin the package manager");
  assert.match(pkg.scripts["check:static"], /check:architecture/);
  assert.match(pkg.scripts["check:static"], /check:dead-code/);
  assert.match(pkg.scripts.check, /test:coverage/);
});

test("knip reports unused exports, files and dependencies", () => {
  const config = readJson("../knip.json");

  assert.ok(config.entry.includes("src/extension.ts"));
  assert.ok(config.entry.includes("src/prefs.ts"));
  assert.ok(config.project.some((pattern) => pattern.startsWith("src/")));
  assert.notEqual(config.rules?.exports, "off", "unused exports must stay enabled");
  assert.notEqual(config.rules?.types, "off", "unused exported types must stay enabled");
  assert.notEqual(config.rules?.files, "off", "unused files must stay enabled");
});

test("dependency-cruiser forbids readers and helpers importing ui", async () => {
  const { default: config, layerViolations } = await import("../.dependency-cruiser.mjs");
  const rules = new Map(config.forbidden.map((rule) => [rule.name, rule]));

  for (const name of ["readers-no-ui", "helpers-no-ui"]) {
    assert.equal(rules.get(name)?.severity, "error", `${name} must fail CI`);
    assert.equal(rules.get(name)?.to.path, "^src/ui");
  }

  assert.deepEqual(layerViolations([{ from: "src/readers/codex.ts", to: "src/ui/panel.ts" }]), [
    "readers-no-ui: src/readers/codex.ts -> src/ui/panel.ts",
  ]);
  assert.deepEqual(layerViolations([{ from: "src/helpers/http.ts", to: "src/ui/panel.ts" }]), [
    "helpers-no-ui: src/helpers/http.ts -> src/ui/panel.ts",
  ]);
  assert.deepEqual(
    layerViolations([{ from: "src/ui/panel.ts", to: "src/readers/base.ts" }]),
    [],
    "ui may import types from readers",
  );
});

test("coverage report excludes generated assets and declaration files", () => {
  const config = readJson("../.c8rc");
  assert.ok(config.include.includes("src/**/*.ts"));
  for (const pattern of ["**/*.d.ts", "dist-test/", ".node-harness/", "scripts/**"]) {
    assert.ok(config.exclude.includes(pattern), `.c8rc must exclude ${pattern}`);
  }
});

function makeEntry(pct) {
  return Object.fromEntries(
    ["lines", "statements", "branches", "functions"].map((metric) => [
      metric,
      { total: 100, covered: pct },
    ]),
  );
}

test("per-directory coverage thresholds catch a parser regression first", async () => {
  const { evaluateCoverage } = await import("../scripts/coverage-thresholds.mjs");
  const config = readJson("../coverage-thresholds.json");
  assert.ok(config.directories["src/readers"].lines > config.global.lines);
  assert.ok(config.directories["src/helpers"].branches > config.global.branches);

  const summary = {
    [fileURLToPath(new URL("../src/readers/codexParser.ts", import.meta.url))]: makeEntry(94),
    [fileURLToPath(new URL("../src/helpers/retry.ts", import.meta.url))]: makeEntry(100),
    [fileURLToPath(new URL("../src/ui/tone.ts", import.meta.url))]: makeEntry(100),
  };
  const { failures } = evaluateCoverage(summary, config);
  assert.ok(
    failures.some((failure) => failure.startsWith("src/readers: lines")),
    "a parser regression must fail before the global floor drops",
  );
  assert.ok(!failures.some((failure) => failure.startsWith("global: lines")));
});
