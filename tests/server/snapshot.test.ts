import { readFileSync } from "node:fs";

import type { ProviderName } from "../../src/constants.js";
import { formatField } from "../../src/formatters.js";
import { asMonitorId, type MonitorConfig } from "../../src/helpers/monitor-identity.js";
import {
  FieldStatus,
  ReaderStatus,
  type FieldResult,
  type ReaderResult,
} from "../../src/readers/base.js";
import { parseClaudeStatusLine } from "../../src/readers/claudeParser.js";
import { parseCodexLimits } from "../../src/readers/codexParser.js";
import { defaultValuesFor, PROVIDER_FIELDS } from "../../src/readers/fields.js";
import { parseGoogleUsage } from "../../src/readers/googleParser.js";
import { parseManualUsage } from "../../src/readers/manualParser.js";
import { normalizeOpenCodeUsagePayload } from "../../src/readers/opencodeParser.js";
import {
  snapshotInfo,
  snapshotMonitor,
  snapshotMonitors,
  type SnapshotSource,
} from "../../src/server/snapshot.js";
import { deriveDisplayModel } from "../../src/ui/displayModel.js";

const SERVER_TIME = 1_764_960_000_000;
const REFRESHED_AT = SERVER_TIME - 10_000;
const RESET_AT = SERVER_TIME + 30_000;
const t = (text: string) => text;
const translate = (text: string) => `[translated] ${text}`;

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function providerFixture(name: string): unknown {
  return readJson(`tests/fixtures/${name}.json`);
}

function monitor(provider: ProviderName, overrides: Partial<MonitorConfig> = {}): MonitorConfig {
  return {
    id: asMonitorId(`legacy-${provider}`),
    ...defaultValuesFor(provider),
    panelFields: [],
    ...overrides,
  };
}

function field(
  name: string,
  value: FieldResult["value"] | undefined,
  status = FieldStatus.OK,
  error?: string,
): FieldResult {
  return { name, value: value ?? null, status, error };
}

function result(
  provider: ProviderName,
  fields: readonly FieldResult[],
  overrides: Partial<ReaderResult> = {},
): ReaderResult {
  return {
    provider,
    status: ReaderStatus.OK,
    fromCache: false,
    lastUpdated: REFRESHED_AT,
    fields,
    ...overrides,
  };
}

function source(
  entries: ReadonlyArray<readonly [MonitorConfig, ReaderResult?]>,
  overrides: Partial<SnapshotSource> = {},
): SnapshotSource {
  return {
    monitors: new Map(entries.map(([config]) => [config.id, config])),
    results: new Map(entries.flatMap(([config, data]) => (data ? [[config.id, data]] : []))),
    fieldDefs: PROVIDER_FIELDS,
    lastRefreshAt: REFRESHED_AT,
    serverTime: SERVER_TIME,
    locale: "en-US",
    t,
    ...overrides,
  };
}

function detail(config: MonitorConfig, data: ReaderResult, options?: Partial<SnapshotSource>) {
  return snapshotMonitor(source([[config, data]], options), config.id)?.monitor;
}

describe("Remote API snapshot", () => {
  it("keeps routable Monitors when desktop IDs exceed the detail path budget", () => {
    const valid = monitor("codex", { id: asMonitorId("a".repeat(1007)) });
    const long = monitor("claude", { id: asMonitorId("b".repeat(1008)) });
    const bad = monitor("cursor", { id: asMonitorId("bad.name") });
    const snapshot = source([[long], [valid], [bad]]);
    expect(snapshotMonitors(snapshot).monitors.map(({ id }) => id)).toEqual([valid.id]);
    expect(snapshotMonitor(snapshot, valid.id)?.monitor.id).toBe(valid.id);
    expect(snapshotMonitor(snapshot, long.id)).toBeNull();
    expect(snapshotMonitor(snapshot, bad.id)).toBeNull();
    expect(snapshot.monitors.size).toBe(3);
  });

  it("matches the contract examples and hides excluded Monitors from both projections", () => {
    const codex = monitor("codex");
    const hidden = monitor("codex", { id: asMonitorId("hidden-monitor"), mobileVisible: false });
    const snapshot = source([
      [
        codex,
        result("codex", [field("used_percent_primary", 42.5), field("reset_at_primary", RESET_AT)]),
      ],
      [monitor("claude")],
      [
        monitor("opencode"),
        result("opencode", [], {
          status: ReaderStatus.PARTIAL,
          lastError: "Some fields are unavailable.",
        }),
      ],
      [
        monitor("grok", { statusFields: ["remaining_percent_credits", "reset_at_credits"] }),
        result(
          "grok",
          [field("remaining_percent_credits", 25), field("reset_at_credits", RESET_AT)],
          {
            status: ReaderStatus.PARTIAL,
            fromCache: true,
          },
        ),
      ],
      [
        monitor("cursor"),
        result("cursor", [], {
          status: ReaderStatus.ERROR,
          lastError: "Usage is unavailable.",
        }),
      ],
      [
        monitor("google", { enabled: false }),
        result("google", [field("used_percent_session", 12)]),
      ],
      [hidden, result("codex", [field("used_percent_primary", 100)])],
    ]);
    expect<unknown>(snapshotMonitors(snapshot)).toEqual(readJson("api/examples/monitors.json"));
    expect<unknown>(snapshotMonitors(snapshot)).toEqual(readJson("api/examples/usage.json"));
    expect<unknown>(snapshotMonitor(snapshot, codex.id)).toEqual(
      readJson("api/examples/monitor.json"),
    );
    expect<unknown>(snapshotInfo(snapshot, "0.4.5", SERVER_TIME - 100_000)).toEqual(
      readJson("api/examples/info.json"),
    );
    expect(snapshotMonitor(snapshot, hidden.id)).toBeNull();
    expect(snapshotMonitor(snapshot, asMonitorId("missing"))).toBeNull();

    const disabled = snapshotMonitor(snapshot, asMonitorId("legacy-google"))?.monitor;
    expect(disabled?.fields).toEqual([]);
    expect(disabled?.primary).toBeNull();
    expect(disabled?.lastUpdated).toBeNull();

    const pending = snapshotMonitor(snapshot, asMonitorId("legacy-claude"))?.monitor;
    expect(pending?.fields).toEqual([]);
    expect(pending?.primary).toBeNull();
    expect(pending?.lastUpdated).toBeNull();
  });

  it("keeps Monitor order and desktop visibility and uses the panel's health and translations", () => {
    const cfg = monitor("claude", {
      statusFields: ["used_percent_session"],
      panelFields: ["used_percent_weekly"],
      displayName: "",
      shortDisplayName: "",
      visibility: "panel-only",
    });
    const data = result(
      "claude",
      [
        field("used_percent_session", 0),
        field("used_percent_weekly", null, FieldStatus.NOT_APPLICABLE),
      ],
      { status: ReaderStatus.PARTIAL },
    );
    const expected = deriveDisplayModel(cfg.id, cfg.provider, data, {
      ...cfg,
      fieldDefs: PROVIDER_FIELDS.claude,
      locale: "pt-BR",
      t: translate,
    })?.facts.health;
    if (!expected) throw new Error("Expected an enabled Monitor display model");
    const snapshot = source([[cfg, data], [monitor("codex")]], { t: translate, locale: "pt-BR" });
    const projected = snapshotMonitor(snapshot, cfg.id)?.monitor;
    expect(snapshotMonitors(snapshot).monitors.map(({ id }) => id)).toEqual([
      cfg.id,
      asMonitorId("legacy-codex"),
    ]);
    expect(projected?.displayName).toBe("claude");
    expect(projected?.shortDisplayName).toBe("claude");
    expect(projected?.visibility).toBe("panel-only");
    expect(projected?.status).toBe("partial");
    expect(projected?.health).toEqual({
      severity: expected.severity,
      displayStatus: expected.displayStatus,
      state: expected.state,
    });
    expect(projected?.primary?.usedPercent).toBe(0);
    expect(projected?.fields[0].label).toBe(translate(PROVIDER_FIELDS.claude[0].label));
    expect(projected?.fields[1]).toEqual(
      jasmine.objectContaining({
        status: FieldStatus.NOT_APPLICABLE,
        value: null,
        displayValue: null,
      }),
    );
  });

  it("accepts the full percent range and omits invalid primary readings", () => {
    const config = monitor("codex", { statusFields: ["used_percent_primary"] });
    for (const value of [-0.1, 0, 42.5, 100, 100.1]) {
      const data = result("codex", [field("used_percent_primary", value)]);
      const primary = detail(config, data)?.primary;
      if (value < 0 || value > 100) expect(primary).toBeNull();
      else {
        expect(primary?.usedPercent).toBe(value);
        expect(primary?.remainingPercent).toBe(100 - value);
      }
    }
  });

  it("shares desktop health without formatting desktop views or dropping unselected reset pairs", () => {
    const cfg = monitor("codex", { statusFields: ["plan_type"], panelFields: ["unknown"] });
    const fields = [
      field("used_percent_primary", 95),
      field("reset_at_primary", RESET_AT),
      field("plan_type", null, FieldStatus.UNAVAILABLE),
    ];
    for (const status of [
      ReaderStatus.OK,
      ReaderStatus.PARTIAL,
      ReaderStatus.ERROR,
      ReaderStatus.UNAVAILABLE,
    ]) {
      for (const fromCache of [true, false]) {
        const data = result("codex", fields, { status, fromCache });
        const expected = deriveDisplayModel(cfg.id, cfg.provider, data, {
          ...cfg,
          fieldDefs: PROVIDER_FIELDS.codex,
          locale: "en-US",
          t,
        })?.facts.health;
        if (!expected) throw new Error("Expected an enabled Monitor display model");
        const translated: string[] = [];
        const snapshot = source([[cfg, data]], {
          t: (label) => {
            translated.push(label);
            return label;
          },
        });
        const summary = snapshotMonitors(snapshot).monitors[0];
        expect(summary.health).toEqual({
          severity: expected.severity,
          state: expected.state,
          displayStatus: expected.displayStatus,
        });
        expect(summary.primary?.resetAt).toBe(RESET_AT);
        expect(translated).toEqual([PROVIDER_FIELDS.codex[0].label]);
      }
    }
  });

  it("selects the first usable Status Bar percent, then Panel, then the first limit in the result", () => {
    const data = result("codex", [
      field("used_percent_secondary", 17),
      field("remaining_percent_primary", 71),
      field("used_percent_primary", Number.NaN),
      field("reset_at_primary", RESET_AT),
    ]);
    const statusPreferred = monitor("codex", {
      statusFields: ["used_percent_primary", "remaining_percent_primary"],
      panelFields: ["used_percent_secondary"],
    });
    expect(detail(statusPreferred, data)?.primary).toEqual(
      jasmine.objectContaining({
        field: "remaining_percent_primary",
        usedPercent: 29,
        remainingPercent: 71,
        resetAt: RESET_AT,
      }),
    );
    const panelPreferred = { ...statusPreferred, statusFields: ["used_percent_primary"] };
    expect(detail(panelPreferred, data)?.primary?.field).toBe("used_percent_secondary");
    const fallback = { ...panelPreferred, statusFields: [], panelFields: [] };
    expect(detail(fallback, data)?.primary?.field).toBe("used_percent_secondary");
    expect(detail(fallback, result("codex", [field("plan_type", "plus")]))?.primary).toBeNull();
  });

  it("formats canonical millisecond reset times with the panel formatter", () => {
    const cfg = monitor("codex");
    const data = result("codex", [
      field("used_percent_primary", 42.5),
      field("reset_at_primary", RESET_AT),
    ]);
    const projected = detail(cfg, data);
    const reset = projected?.fields.find((entry) => entry.type === "timestamp");
    expect(reset?.value).toBe(RESET_AT);
    expect(reset?.displayValue).toBe(
      formatField({
        type: "timestamp",
        value: RESET_AT,
        zone: "panel",
        locale: "en-US",
        now: SERVER_TIME,
      }),
    );
    expect(projected?.primary?.resetAt).toBe(RESET_AT);
    expect(projected?.fields[0].resetAt).toBe(RESET_AT);
  });

  it("handles empty sources, zero fields, and unavailable results", () => {
    const empty = source([], { lastRefreshAt: null });
    expect(snapshotMonitors(empty)).toEqual({
      apiVersion: 1,
      serverTime: SERVER_TIME,
      lastRefreshAt: null,
      monitors: [],
    });
    const cfg = monitor("grok", { statusFields: [] });
    const data = result("grok", [], { status: ReaderStatus.UNAVAILABLE, lastUpdated: NaN });
    expect(detail(cfg, data)).toEqual(
      jasmine.objectContaining({
        status: "unavailable",
        health: { severity: "unavailable", displayStatus: "unavailable", state: "unavailable" },
        lastUpdated: null,
        primary: null,
        fields: [],
      }),
    );
  });

  it("excludes private Reader properties and unknown fields and masks diagnostic and text data", () => {
    const cfg = monitor("codex", {
      statusFields: ["used_percent_primary", "plan_type", "authorization"],
      panelFields: ["cookie", "reset_at_primary"],
      displayName: "tester@example.invalid",
      authPath: "/home/example/auth.json",
    });
    const data = result(
      "codex",
      [
        field("authorization", "sensitive field"),
        field("plan_type", "/home/example/private.json"),
        field("reset_at_primary", "raw-private-object"),
        field("used_percent_primary", null, FieldStatus.ERROR, "Authorization: Bearer fake-token"),
      ],
      {
        status: ReaderStatus.ERROR,
        lastError: 'account_id="account-private" Cookie: session=secret',
        pathsTried: ["/home/example/auth.json"],
      },
    );
    const projected = detail(cfg, data);
    expect(projected?.statusFields).toEqual(["used_percent_primary", "plan_type"]);
    expect(projected?.panelFields).toEqual(["reset_at_primary"]);
    expect(projected?.displayName).toBe("<redacted>");
    expect(projected?.lastError).toBe("<redacted>");
    expect(projected?.fields[0].error).toBe("<redacted>");
    expect(projected?.fields[1].value).toBe("<redacted>");
    expect(projected?.fields[2].value).toBeNull();

    const serialized = JSON.stringify(projected).toLowerCase();
    for (const privateValue of [
      "account-private",
      "tester@example.invalid",
      "pathstried",
      "fake-token",
      "authorization",
      "cookie",
      "/home/example",
      "raw-private-object",
      "sensitive field",
    ]) {
      expect(serialized.includes(privateValue)).withContext(privateValue).toBeFalse();
    }
  });

  it("keeps reviewed diagnostics and redacts extra Provider text without changing health", () => {
    const cfg = monitor("codex", { statusFields: ["used_percent_primary"] });
    for (const message of ["Some fields are unavailable.", "Usage is unavailable."]) {
      const reading = (text: string) =>
        detail(
          cfg,
          result("codex", [field("used_percent_primary", null, FieldStatus.ERROR, text)], {
            status: ReaderStatus.ERROR,
            lastError: text,
          }),
        );
      const reviewed = reading(message);
      expect(reviewed?.lastError).toBe(message);
      expect(reviewed?.fields[0].error).toBe(message);
      const extra = reading(message + " Private detail");
      expect(extra?.health).toEqual(reviewed?.health);
      expect(extra?.lastError).toBe("<redacted>");
      expect(extra?.fields[0].error).toBe("<redacted>");
    }
  });

  it("allows only reviewed Provider text in usage, list and detail", () => {
    const cfg = monitor("codex", { statusFields: ["plan_type"] });
    const example = readJson("tests/fixtures/server/unreviewed-text.json");
    if (
      !example ||
      typeof example !== "object" ||
      !("values" in example) ||
      !Array.isArray(example.values)
    )
      throw new Error("Missing examples");
    for (const value of example.values) {
      if (typeof value !== "string") throw new Error("Expected text");
      const data = result("codex", [field("plan_type", value, FieldStatus.OK, value)], {
        lastError: value,
      });
      const snapshot = source([[cfg, data]]);
      const output = JSON.stringify([
        snapshotMonitors(snapshot),
        snapshotMonitor(snapshot, cfg.id),
      ]);
      expect(output).not.toContain(value);
      expect(detail(cfg, data)?.fields[0].displayValue).toBe("<redacted>");
    }
    expect(detail(cfg, result("codex", [field("plan_type", "Plus")]))?.fields[0].value).toBe(
      "Plus",
    );
  });

  it("exposes only known source names and never infers a quota from telemetry", () => {
    for (const label of ["Agent SDK", "Enterprise API", "CSV / JSON", "private"]) {
      const config = monitor("cursor", {
        statusFields: ["total_tokens"],
        panelFields: ["usage_source", "reported_cost"],
      });
      const snapshot = detail(
        config,
        result("cursor", [
          field("total_tokens", 123),
          field("usage_source", label),
          field("reported_cost", 0.5),
        ]),
      );
      expect(snapshot?.primary).toBeNull();
      expect(snapshot?.fields.find((f) => f.name === "usage_source")?.value).toBe(
        label === "private" ? "<redacted>" : label,
      );
      expect(snapshot?.fields.find((f) => f.name === "total_tokens")?.value).toBe(123);
    }
  });

  it("projects normalized fixture data from all six Providers", () => {
    const codex = parseCodexLimits(providerFixture("codex-app-server"))?.primary;
    const claude = parseClaudeStatusLine(providerFixture("claude-status-line"), 0)?.session;
    const opencode = normalizeOpenCodeUsagePayload(
      providerFixture("server/opencode-usage"),
    )?.rolling;
    const grok = parseManualUsage(
      { usedPercent: 42.5, resetAt: Date.parse("2026-06-08T00:00:00Z") },
      0,
    );
    const cursor = parseManualUsage({ usedPercent: 42.5, resetAt: 1751328000000 }, 0);
    const google = parseGoogleUsage(
      readFileSync("tests/fixtures/google-agy-usage.json", "utf8"),
    )?.session;
    const googleWindow = google?.state === "present" ? google : null;
    const fixtures = source([
      [
        monitor("codex"),
        result("codex", [
          field("used_percent_primary", codex?.usedPercent),
          field("reset_at_primary", codex?.resetsAt),
        ]),
      ],
      [
        monitor("claude"),
        result("claude", [
          field("used_percent_session", claude?.used_percent),
          field("reset_at_session", claude?.reset_at),
        ]),
      ],
      [
        monitor("opencode"),
        result("opencode", [
          field("used_percent_rolling", opencode?.percent),
          field("reset_at_rolling", opencode?.reset_at),
        ]),
      ],
      [
        monitor("grok"),
        result("grok", [
          field("used_percent_credits", grok?.usedPercent),
          field("reset_at_credits", grok?.resetAt),
        ]),
      ],
      [
        monitor("cursor"),
        result("cursor", [
          field("used_percent_credits", cursor?.usedPercent),
          field("reset_at_credits", cursor?.resetAt),
        ]),
      ],
      [
        monitor("google"),
        result("google", [
          field("used_percent_session", googleWindow?.usedPercent),
          field(
            "reset_at_session",
            googleWindow?.reset.state === "present" ? googleWindow.reset.at : null,
          ),
        ]),
      ],
    ]);
    expect(snapshotMonitors(fixtures).monitors.map(({ primary }) => primary?.usedPercent)).toEqual([
      4, 25, 27, 42.5, 42.5, 100,
    ]);
    expect(snapshotMonitors(fixtures).monitors.map(({ primary }) => primary?.resetAt)).toEqual([
      1_782_150_837_000,
      Date.parse("2099-01-01T01:00:00Z"),
      Date.parse("2026-09-27T20:35:00.105Z"),
      Date.parse("2026-06-08T00:00:00Z"),
      1_751_328_000_000,
      Date.parse("2030-04-02T20:37:12Z"),
    ]);
  });
});
