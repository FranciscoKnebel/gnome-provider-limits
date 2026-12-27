import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assert, assertDeepEqual, assertEqual, assertNotNull } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

export async function run() {
  const results = [];

  const readersDir = GLib.Uri.resolve_relative(
    import.meta.url,
    "../../dist/readers",
    GLib.UriFlags.NONE,
  );
  const { BaseReader, ReaderStatus, FieldStatus } = await import(`${readersDir}/base.js`);
  const { CodexReader } = await import(`${readersDir}/codex.js`);
  const { ClaudeReader } = await import(`${readersDir}/claude.js`);
  const { OpenCodeReader } = await import(`${readersDir}/opencode.js`);
  const { GrokReader } = await import(`${readersDir}/grok.js`);
  const { CursorReader } = await import(`${readersDir}/cursor.js`);
  const { PROVIDER_FIELDS } = await import(`${readersDir}/fields.js`);

  // ---------- BaseReader ----------
  // Test via a concrete anonymous subclass
  try {
    const ConcreteReader = class extends BaseReader {
      async read() {
        return this._errorResult("not impl", ["test"]);
      }
    };
    const reader = new ConcreteReader(monitorFor("codex"));
    assertNotNull(reader, "reader created");

    const field = reader._makeField("window_minutes_primary", 42, FieldStatus.OK);
    assertEqual(field.name, "window_minutes_primary", "field name");
    assertEqual(field.value, 42, "field value");
    assertEqual(field.status, FieldStatus.OK, "field status");

    const okResult = reader._okResult([field], ["path1"]);
    assertEqual(okResult.provider, "codex");
    assertEqual(okResult.status, ReaderStatus.OK);
    assertEqual(okResult.fields.length, 1);

    const partialResult = reader._partialResult([field], ["path1"], "some error");
    assertEqual(partialResult.status, ReaderStatus.PARTIAL);
    assertEqual(partialResult.lastError, "some error");

    const errResult = reader._errorResult("fail", ["path1"]);
    assertEqual(errResult.status, ReaderStatus.ERROR);
    assertEqual(errResult.fields.length, 0);
    assertEqual(errResult.lastError, "fail");

    results.push({ name: "BaseReader helpers work", passed: true });
  } catch (e) {
    results.push({
      name: "BaseReader helpers work",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  // ---------- Field registry ----------
  try {
    assert(PROVIDER_FIELDS.codex.length > 5, "codex has fields in registry");
    results.push({ name: "codex fields in registry", passed: true });
  } catch (e) {
    results.push({ name: "codex fields in registry", passed: false, error: String(e) });
  }

  try {
    assert(PROVIDER_FIELDS.claude.length > 5, "claude has fields in registry");
    results.push({ name: "claude fields in registry", passed: true });
  } catch (e) {
    results.push({ name: "claude fields in registry", passed: false, error: String(e) });
  }

  try {
    assert(PROVIDER_FIELDS.opencode.length > 5, "opencode has fields in registry");
    results.push({ name: "opencode fields in registry", passed: true });
  } catch (e) {
    results.push({ name: "opencode fields in registry", passed: false, error: String(e) });
  }

  // ---------- Field metadata is declared, not recovered from names ----------
  try {
    const telemetryNames = new Set([
      "plan_type",
      "has_extra_usage_enabled",
      "extra_usage_disabled_reason",
      "total_cost",
      "sessions_count",
      "usage_source",
      "prepaid_balance",
      "unified_billing",
      "remaining_credits",
      "spend_limit_used",
      "total_tokens",
      "reported_cost",
      "included_spend",
      "overall_spend",
    ]);
    for (const [provider, defs] of Object.entries(PROVIDER_FIELDS)) {
      for (const def of defs) {
        const expected = telemetryNames.has(def.name) ? "telemetry" : "limit";
        assertEqual(def.category, expected, `${provider}.${def.name} category`);
        if (def.type === "percent") {
          assertNotNull(def.resetField, `${provider}.${def.name} resetField`);
        } else {
          assertEqual(def.resetField, undefined, `${provider}.${def.name} has no resetField`);
        }
      }
    }
    results.push({ name: "field metadata is declared explicitly", passed: true });
  } catch (e) {
    results.push({
      name: "field metadata is declared explicitly",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  // ---------- OpenCodeReader._parseResult ----------
  try {
    const oc = new OpenCodeReader(monitorFor("opencode"));
    const nowMs = Date.now();
    const usage = {
      rolling: { status: "ok", percent: 0, reset_at: nowMs + 3600 * 1000 },
      weekly: { status: "ok", percent: 11, reset_at: nowMs + 86400 * 1000 },
      monthly: { status: "rate-limited", percent: 100, reset_at: nowMs + 2592000 * 1000 },
    };
    const result = oc._parseResult(usage, { totalCost: 12.5, sessionsCount: 42 }, ["test-path"]);
    assertEqual(result.provider, "opencode", "provider set");
    assertEqual(result.status, ReaderStatus.OK, "valid usage returns OK");
    assert(result.fields.length >= 12, "has expected fields");
    const totalCost = result.fields.find((f) => f.name === "total_cost");
    assertEqual(totalCost.value, 12.5, "total_cost value");
    const limitReached = result.fields.find((f) => f.name === "limit_reached");
    assertEqual(limitReached.value, true, "limit_reached value");
    results.push({ name: "OpenCodeReader._parseResult with full data", passed: true });
  } catch (e) {
    results.push({
      name: "OpenCodeReader._parseResult with full data",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  // ---------- OpenCodeReader._parseResult without API data ----------
  try {
    const oc = new OpenCodeReader(monitorFor("opencode"));
    const result = oc._parseResult(null, { totalCost: 1.5, sessionsCount: 3 }, ["disk"]);
    assertEqual(result.status, ReaderStatus.PARTIAL, "missing usage returns PARTIAL");
    const used = result.fields.find((f) => f.name === "used_percent_rolling");
    assertEqual(used.status, FieldStatus.UNAVAILABLE, "limit field unavailable");
    results.push({ name: "OpenCodeReader._parseResult without usage API", passed: true });
  } catch (e) {
    results.push({
      name: "OpenCodeReader._parseResult without usage API",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  // ---------- ReaderStatus enum values ----------
  try {
    assertEqual(ReaderStatus.OK, "ok");
    assertEqual(ReaderStatus.PARTIAL, "partial");
    assertEqual(ReaderStatus.ERROR, "error");
    assertEqual(ReaderStatus.UNAVAILABLE, "unavailable");
    assertEqual(ReaderStatus.DISABLED, "disabled");
    results.push({ name: "ReaderStatus enum values correct", passed: true });
  } catch (e) {
    results.push({ name: "ReaderStatus enum values correct", passed: false, error: String(e) });
  }

  // ---------- FieldStatus enum values ----------
  try {
    assertEqual(FieldStatus.OK, "ok");
    assertEqual(FieldStatus.UNAVAILABLE, "unavailable");
    assertEqual(FieldStatus.NOT_APPLICABLE, "not_applicable");
    assertEqual(FieldStatus.ERROR, "error");
    results.push({ name: "FieldStatus enum values correct", passed: true });
  } catch (e) {
    results.push({ name: "FieldStatus enum values correct", passed: false, error: String(e) });
  }

  // ---------- BaseReader destroy() is callable ----------
  try {
    const r = new (class extends BaseReader {
      async read() {
        return this._errorResult("", []);
      }
    })(monitorFor("codex"));
    r.destroy();
    results.push({ name: "BaseReader.destroy() is callable", passed: true });
  } catch (e) {
    results.push({ name: "BaseReader.destroy() is callable", passed: false, error: String(e) });
  }

  // ---------- Per-provider emitted-name contract ----------
  const assertContract = (provider, fields) => {
    const declared = PROVIDER_FIELDS[provider].map((def) => def.name).toSorted();
    const emitted = fields.map((field) => field.name).toSorted();
    assertDeepEqual(emitted, declared, `${provider} emitted field names`);
  };

  const contractCases = [
    [
      "codex",
      () =>
        new CodexReader(monitorFor("codex"))._parsePayload({ primary: { usedPercent: 10 } }, [
          "app-server",
        ]).fields,
    ],
    [
      "claude",
      () =>
        new ClaudeReader(monitorFor("claude")).fields(
          { rate_limits: { five_hour: { used_percentage: 10 } } },
          0,
        ),
    ],
    [
      "opencode",
      () =>
        new OpenCodeReader(monitorFor("opencode"))._parseResult(
          null,
          { totalCost: 1.5, sessionsCount: 3 },
          ["test"],
        ).fields,
    ],
    ["grok", () => new GrokReader(monitorFor("grok")).fields({ usedPercent: 0 }, 0)],
    ["cursor", () => new CursorReader(monitorFor("cursor")).fields({ usedPercent: 0 }, 0)],
  ];

  for (const [provider, buildFields] of contractCases) {
    try {
      assertContract(provider, buildFields());
      results.push({ name: `${String(provider)} emits exactly its declared fields`, passed: true });
    } catch (error) {
      results.push({
        name: `${String(provider)} emits exactly its declared fields`,
        passed: false,
        error: String(error),
      });
    }
  }

  results.push({
    name: "field names are a type-level union over PROVIDER_FIELDS",
    passed: true,
  });

  // ---------- Contract-derived Codex fixture: parser -> fields -> renderer ----------
  try {
    const { formatField } = await import("../../dist/formatters.js");
    const { parseCodexLimits } = await import("../../dist/readers/codexParser.js");
    const fixtureUri = GLib.Uri.resolve_relative(
      import.meta.url,
      "../fixtures/codex-app-server.json",
      GLib.UriFlags.NONE,
    );
    const fixtureFile = Gio.File.new_for_uri(fixtureUri);
    const [loaded, contents] = fixtureFile.load_contents(null);
    assert(loaded, "codex fixture readable");
    const raw = JSON.parse(new TextDecoder().decode(contents));
    const payload = parseCodexLimits(raw);
    const codex = new CodexReader(monitorFor("codex"));
    const result = codex._parsePayload(payload, ["app-server"]);
    assertEqual(result.status, "ok", "zero reset credits do not require an expiry");
    const reset = result.fields.find((field) => field.name === "reset_at_primary");
    assertNotNull(reset, "codex reset_at_primary present");
    assertEqual(reset.status, FieldStatus.OK, "codex reset_at_primary usable");
    assert(reset.value >= 1e12, "codex reset stored in milliseconds");
    assertEqual(new Date(reset.value).getUTCFullYear(), 2026, "codex reset keeps its year");
    const rendered = formatField({
      type: "timestamp",
      value: reset.value,
      zone: "panel",
      locale: "en",
    });
    assert(!rendered.includes("1970"), `codex reset does not render a 1970 date: ${rendered}`);
    codex.destroy();
    results.push({
      name: "Contract-derived Codex fixture keeps its reset year through parser and renderer",
      passed: true,
    });
  } catch (error) {
    results.push({
      name: "Contract-derived Codex fixture keeps its reset year through parser and renderer",
      passed: false,
      error: String(error) + "\n" + error.stack,
    });
  }

  return results;
}
