import GLib from "gi://GLib";

import {
  assert,
  assertDeepEqual,
  assertEqual,
  assertNotNull,
  collectResults,
} from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";
import { jsonFixture } from "./gjs-fixtures.js";

export async function run() {
  const { results, test } = collectResults();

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

  await test("BaseReader helpers work", () => {
    class ConcreteReader extends BaseReader {}
    const reader = new ConcreteReader(monitorFor("codex"));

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

    reader.destroy();
  });

  for (const provider of ["codex", "claude", "opencode"]) {
    await test(`${provider} fields in registry`, () => {
      assert(PROVIDER_FIELDS[provider].length > 5, `${provider} has fields in registry`);
    });
  }

  await test("CodexReader._parsePayload with full data", () => {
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
  });

  // A zero-credit summary has no expiration: the expire field must not be OK with a null value.
  await test("CodexReader zero reset credits keep expire unavailable", () => {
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
  });

  await test("CodexReader expiring reset credit keeps expire ok", () => {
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
  });

  await test("CodexReader._parsePayload with empty data", () => {
    const codex = new CodexReader(monitorFor("codex"));
    const emptyPayload = { rate_limits: {} };
    const result = codex._parsePayload(emptyPayload, ["test"]);
    assertEqual(result.status, ReaderStatus.ERROR, "empty rate_limits returns ERROR");
  });

  await test("ClaudeReader._parsePayload with full data", () => {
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
  });

  await test("ClaudeReader._parsePayload with empty data", () => {
    const claude = new ClaudeReader(monitorFor("claude"));
    const emptyPayload = {};
    const errResult = claude._parsePayload(emptyPayload, ["test"]);
    assertEqual(errResult.status, ReaderStatus.ERROR, "empty payload returns ERROR");
  });

  await test("OpenCodeReader._parseResult with full data", () => {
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
  });

  await test("OpenCodeReader._parseResult without usage API", () => {
    const oc = new OpenCodeReader(monitorFor("opencode"));
    const result = oc._parseResult(null, { totalCost: 1.5, sessionsCount: 3 }, ["disk"]);
    assertEqual(result.status, ReaderStatus.PARTIAL, "missing usage returns PARTIAL");
    const used = result.fields.find((f) => f.name === "used_percent_rolling");
    assertEqual(used.status, FieldStatus.UNAVAILABLE, "limit field unavailable");
  });

  await test("ReaderStatus enum values correct", () => {
    assertEqual(ReaderStatus.OK, "ok");
    assertEqual(ReaderStatus.PARTIAL, "partial");
    assertEqual(ReaderStatus.ERROR, "error");
    assertEqual(ReaderStatus.UNAVAILABLE, "unavailable");
    assertEqual(ReaderStatus.DISABLED, "disabled");
  });

  await test("FieldStatus enum values correct", () => {
    assertEqual(FieldStatus.OK, "ok");
    assertEqual(FieldStatus.UNAVAILABLE, "unavailable");
    assertEqual(FieldStatus.NOT_APPLICABLE, "not_applicable");
    assertEqual(FieldStatus.ERROR, "error");
  });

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
  ];

  for (const [provider, buildFields] of contractCases) {
    await test(`${String(provider)} emits exactly its declared fields`, () => {
      assertContract(provider, buildFields());
    });
  }

  await test("Real Codex fixture keeps its reset year through parser and renderer", async () => {
    const { formatField } = await import("../../dist/formatters.js");
    const { normalizeCodexOauthPayload } = await import("../../dist/readers/codexParser.js");
    const raw = jsonFixture("codex-oauth-usage.json");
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
  });

  return results;
}
