import { test } from "node:test";

import { assert, load } from "../helpers/node-harness.mjs";

function loadViewContext() {
  const derivations = [];
  const api = load("src/ui/viewContext.ts", "({ viewContextFor, resolveViewPhase })", {
    ReaderStatus: { DISABLED: "disabled", OK: "ok" },
    deriveDisplayModel: (monitorId, provider, result, options) => {
      derivations.push({ monitorId, provider, result, options });
      return undefined;
    },
  });
  return { ...api, derivations: () => derivations };
}

test("the view snapshot exposes one consistent set of monitor settings", () => {
  const { viewContextFor, derivations } = loadViewContext();
  const monitors = new Map([
    [
      "opencode",
      {
        id: "opencode",
        provider: "opencode",
        enabled: true,
        displayName: "OpenCode Go",
        shortDisplayName: "opc",
        statusFields: [],
        panelFields: [],
      },
    ],
    [
      "codex",
      {
        id: "codex",
        provider: "codex",
        enabled: true,
        displayName: "Codex Pro",
        shortDisplayName: "CX",
        statusFields: ["used_percent_primary"],
        panelFields: ["reset_at_primary"],
      },
    ],
  ]);
  const readers = new Map();
  const results = new Map([
    ["opencode", { status: "ok" }],
    ["codex", { status: "ok" }],
  ]);
  const fieldDefs = { codex: [{ name: "used_percent_primary" }] };
  const view = viewContextFor(monitors, readers, results, fieldDefs, "en", (text) => text);

  assert.deepEqual(Array.from(view.activeMonitors), ["opencode", "codex"]);
  assert.equal(view.phase, "ready");
  assert.equal(view.activeMonitors.includes("codex"), true);
  assert.equal(view.activeMonitors.includes("claude"), false);
  assert.equal(view.displayNames.get("codex"), "Codex Pro");
  assert.equal(view.models.length, 0);
  assert.deepEqual(Object.keys(view).toSorted(), [
    "activeMonitors",
    "displayNames",
    "locale",
    "models",
    "phase",
    "results",
    "t",
    "visibility",
  ]);

  const calls = derivations();
  assert.deepEqual(
    calls.map((call) => call.provider),
    ["opencode", "codex"],
    "only active providers with results are derived",
  );
  const codex = calls.find((call) => call.provider === "codex");
  assert.equal(codex.options.displayName, "Codex Pro");
  assert.equal(codex.options.shortDisplayName, "CX");
  assert.deepEqual(codex.options.statusFields, ["used_percent_primary"]);
  assert.deepEqual(codex.options.panelFields, ["reset_at_primary"]);
  assert.equal(codex.options.fieldDefs, fieldDefs.codex);
  assert.equal(codex.options.locale, "en");
});

test("view phase comes from enabled providers and results only", () => {
  const { resolveViewPhase } = loadViewContext();
  assert.equal(resolveViewPhase([], new Map()), "empty");
  assert.equal(resolveViewPhase(["codex"], new Map()), "loading");
  assert.equal(resolveViewPhase(["codex"], new Map([["codex", {}]])), "ready");
});
