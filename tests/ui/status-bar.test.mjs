import { test } from "node:test";

import { assert, load } from "../helpers/node-harness.mjs";

const PROVIDER_NAMES = ["codex", "claude", "opencode", "grok", "cursor", "google"];

function loadProviderSettings() {
  return load(
    "src/helpers/provider-settings.ts",
    "({ resolveActiveProviders, normalizeProvidersOrder, providerDisplayName, providerDisplayNameShort })",
    {
      PROVIDER_NAMES,
      DEFAULT_PROVIDERS_ORDER: PROVIDER_NAMES,
      ReaderStatus: { DISABLED: "disabled", OK: "ok" },
    },
  );
}

function loadViewContext() {
  const derivations = [];
  const api = load("src/ui/viewContext.ts", "({ viewContextFor, resolveViewPhase })", {
    normalizeMonitorOrder: (values, known) => values.filter((value) => known.includes(value)),
    ReaderStatus: { DISABLED: "disabled", OK: "ok" },
    deriveDisplayModel: (monitorId, provider, result, options) => {
      derivations.push({ monitorId, provider, result, options });
      return undefined;
    },
  });
  return { ...api, derivations: () => derivations };
}

function settingsWith(values) {
  return {
    get_strv: (key) => values[key] ?? [],
    get_boolean: (key) => values[key] === true,
    get_string: (key) => values[key] ?? "",
  };
}

test("active providers have one canonical selector across rendering paths", () => {
  const { resolveActiveProviders } = loadProviderSettings();
  const settings = settingsWith({
    "providers-order": ["claude", "codex"],
    "claude-enabled": true,
  });
  const readers = new Map([["codex", {}]]);
  const results = new Map([
    ["claude", { status: "disabled" }],
    ["google", { status: "ok" }],
  ]);

  assert.deepEqual(Array.from(resolveActiveProviders(settings, readers, results)), [
    "codex",
    "google",
  ]);
  assert.deepEqual(Array.from(resolveActiveProviders(settings, new Map(), results)), ["google"]);
  assert.deepEqual(Array.from(resolveActiveProviders(settingsWith({}), new Map(), new Map())), []);
});

test("the view snapshot exposes one consistent set of monitor settings", () => {
  const { viewContextFor, derivations } = loadViewContext();
  const settings = settingsWith({ "monitor-order": ["opencode", "codex"] });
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
  const view = viewContextFor(
    settings,
    monitors,
    readers,
    results,
    fieldDefs,
    "en",
    (text) => text,
  );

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
    "statusBarModels",
    "statusBarMonitors",
    "statusBarPhase",
    "statusBarResults",
    "t",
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
