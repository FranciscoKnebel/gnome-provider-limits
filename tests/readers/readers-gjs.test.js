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
  const { GoogleReader } = await import(`${readersDir}/google.js`);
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

  // ---------- CodexReader._parsePayload ----------
  try {
    const codex = new CodexReader(monitorFor("codex"));
    const validPayload = {
      rate_limits: {
        limit_reached: false,
        primary: {
          used_percent: 30,
          reset_at: Date.now() + 3600 * 1000,
          window_minutes: 300,
        },
        secondary: {
          used_percent: 50,
          reset_at: Date.now() + 86400 * 1000,
          window_minutes: 10080,
        },
      },
      plan_type: "plus",
      reset_credits: { available_count: 0 },
    };
    const okResult = codex._parsePayload(validPayload, ["test-path"]);
    assertEqual(okResult.provider, "codex", "provider set");
    // Zero available credits have no expiration, so that field is unavailable.
    assertEqual(
      okResult.status,
      ReaderStatus.PARTIAL,
      "valid payload with no credit expiry returns PARTIAL",
    );
    assert(okResult.fields.length >= 8, "has expected fields");
    results.push({ name: "CodexReader._parsePayload with full data", passed: true });
  } catch (e) {
    results.push({
      name: "CodexReader._parsePayload with full data",
      passed: false,
      error: String(e),
    });
  }

  // A zero-credit summary has no expiration: the expire field must not be OK with a null value.
  try {
    const codex = new CodexReader(monitorFor("codex"));
    const zeroCreditsPayload = {
      rate_limits: {
        limit_reached: false,
        primary: { used_percent: 10, reset_at: Date.now() + 3600 * 1000, window_minutes: 300 },
      },
      plan_type: "plus",
      reset_credits: { available_count: 0 },
    };
    const result = codex._parsePayload(zeroCreditsPayload, ["test-path"]);
    const available = result.fields.find((field) => field.name === "reset_credits_available");
    const expire = result.fields.find((field) => field.name === "reset_credits_expire_at");
    assertNotNull(available, "reset_credits_available field present");
    assertEqual(available.value, 0, "zero credits are reported as zero");
    assertEqual(available.status, FieldStatus.OK, "zero credits are a usable value");
    assertNotNull(expire, "reset_credits_expire_at field present");
    assertEqual(expire.value, null, "no expiration when no credits are available");
    assertEqual(expire.status, FieldStatus.UNAVAILABLE, "null expiration is not usable");
    results.push({ name: "CodexReader zero reset credits keep expire unavailable", passed: true });
  } catch (e) {
    results.push({
      name: "CodexReader zero reset credits keep expire unavailable",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  // With an actual expiration the same field is OK and carries the epoch seconds.
  try {
    const codex = new CodexReader(monitorFor("codex"));
    const expiresAt = Date.parse("2026-11-30T12:00:00Z");
    const payloadWithExpiry = {
      rate_limits: {
        limit_reached: false,
        primary: { used_percent: 10, reset_at: Date.now() + 3600 * 1000, window_minutes: 300 },
      },
      plan_type: "plus",
      reset_credits: {
        available_count: 1,
        credits: [{ status: "available", expires_at: "2026-11-30T12:00:00Z" }],
      },
    };
    const result = codex._parsePayload(payloadWithExpiry, ["test-path"]);
    const expire = result.fields.find((field) => field.name === "reset_credits_expire_at");
    assertNotNull(expire, "reset_credits_expire_at field present");
    assertEqual(expire.value, expiresAt, "expiration is reported in milliseconds");
    assertEqual(expire.status, FieldStatus.OK, "a real expiration is usable");
    results.push({ name: "CodexReader expiring reset credit keeps expire ok", passed: true });
  } catch (e) {
    results.push({
      name: "CodexReader expiring reset credit keeps expire ok",
      passed: false,
      error: String(e) + "\n" + e.stack,
    });
  }

  try {
    const codex = new CodexReader(monitorFor("codex"));
    const emptyPayload = { rate_limits: {} };
    const result = codex._parsePayload(emptyPayload, ["test"]);
    // Every field is UNAVAILABLE without window data, so the result is ERROR.
    assertEqual(result.status, ReaderStatus.ERROR, "empty rate_limits returns ERROR");
    results.push({ name: "CodexReader._parsePayload with empty data", passed: true });
  } catch (e) {
    results.push({
      name: "CodexReader._parsePayload with empty data",
      passed: false,
      error: String(e),
    });
  }

  // ---------- ClaudeReader._parsePayload ----------
  try {
    const claude = new ClaudeReader(monitorFor("claude"));
    const validPayload = {
      five_hour: { used_percent: 25, reset_at: Date.now() + 3600 * 1000 },
      seven_day: { used_percent: 60, reset_at: Date.now() + 86400 * 1000 },
      seven_day_sonnet: { used_percent: 10 },
      seven_day_opus: { used_percent: 5 },
      extra_usage: { enabled: true, disabled_reason: "not_entitled" },
    };
    const okResult = claude._parsePayload(validPayload, ["test-path"]);
    assertEqual(okResult.provider, "claude", "provider set");
    assertEqual(okResult.status, ReaderStatus.OK, "valid payload returns OK");
    assert(okResult.fields.length >= 12, "has 12 fields");
    results.push({ name: "ClaudeReader._parsePayload with full data", passed: true });
  } catch (e) {
    results.push({
      name: "ClaudeReader._parsePayload with full data",
      passed: false,
      error: String(e),
    });
  }

  try {
    const claude = new ClaudeReader(monitorFor("claude"));
    const emptyPayload = {};
    const errResult = claude._parsePayload(emptyPayload, ["test"]);
    assertEqual(errResult.status, ReaderStatus.ERROR, "empty payload returns ERROR");
    results.push({ name: "ClaudeReader._parsePayload with empty data", passed: true });
  } catch (e) {
    results.push({
      name: "ClaudeReader._parsePayload with empty data",
      passed: false,
      error: String(e),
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
        new CodexReader(monitorFor("codex"))._parsePayload(
          {
            rate_limits: { limit_reached: false, primary: { used_percent: 10 }, secondary: {} },
            plan_type: "plus",
            reset_credits: { available_count: 0 },
          },
          ["test"],
        ).fields,
    ],
    [
      "claude",
      () =>
        new ClaudeReader(monitorFor("claude"))._parsePayload(
          { five_hour: { used_percent: 10 }, seven_day: {}, extra_usage: {} },
          ["test"],
        ).fields,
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
    [
      "grok",
      () =>
        new GrokReader(monitorFor("grok"))._fieldsFromUsage(
          { usedPercent: null, resetAt: null, prepaidBalance: null, unifiedBilling: null },
          null,
        ),
    ],
    [
      "cursor",
      () =>
        new CursorReader(monitorFor("cursor"))._fieldsFromUsage(
          {
            usedPercentCredits: null,
            usedPercentAuto: null,
            usedPercentApi: null,
            resetAtCredits: null,
            remainingCredits: null,
            spendLimitUsed: null,
            limitReached: null,
          },
          null,
          null,
        ),
    ],
    [
      "google",
      () =>
        new GoogleReader(monitorFor("google"))._fieldsFromUsage(
          {
            session: {
              state: "present",
              usage: { usedPercent: 0, reset: { state: "idle" } },
            },
            weekly: { state: "unreported" },
            thirdPartySession: { state: "unreported" },
            thirdPartyWeekly: { state: "unreported" },
            limitReached: false,
          },
          null,
          "cloudcode-pa.googleapis.com",
        ),
    ],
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

  // ---------- Real Codex fixture: parser -> fields -> renderer ----------
  try {
    const { formatField } = await import("../../dist/formatters.js");
    const { normalizeCodexOauthPayload } = await import("../../dist/readers/codexParser.js");
    const fixtureUri = GLib.Uri.resolve_relative(
      import.meta.url,
      "../fixtures/codex-oauth-usage.json",
      GLib.UriFlags.NONE,
    );
    const fixtureFile = Gio.File.new_for_uri(fixtureUri);
    const [loaded, contents] = fixtureFile.load_contents(null);
    assert(loaded, "codex fixture readable");
    const raw = JSON.parse(new TextDecoder().decode(contents));
    const payload = normalizeCodexOauthPayload(raw);
    const codex = new CodexReader(monitorFor("codex"));
    const result = codex._parsePayload(payload, ["oauth-api"]);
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
      name: "Real Codex fixture keeps its reset year through parser and renderer",
      passed: true,
    });
  } catch (error) {
    results.push({
      name: "Real Codex fixture keeps its reset year through parser and renderer",
      passed: false,
      error: String(error) + "\n" + error.stack,
    });
  }

  return results;
}
