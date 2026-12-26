import { PROVIDER_NAMES, type ProviderName } from "../../src/constants.js";
import { asMonitorId as mid, type MonitorId } from "../../src/helpers/monitor-identity.js";
import { FieldStatus, ReaderStatus } from "../../src/readers/base.js";
import type { ReaderResult } from "../../src/readers/base.js";
import { PROVIDER_FIELDS } from "../../src/readers/fields.js";
import type { FieldDef } from "../../src/readers/fieldTypes.js";
import type { DisplayStatus } from "../../src/ui/displayStatus.js";
import type { FieldTone } from "../../src/ui/fieldRows.js";
import {
  areAllMonitorsExpanded,
  formatSegmentedBar,
  resolveMonitorExpanded,
  toggleAllMonitorsExpanded,
} from "../../src/ui/matrixPlan.js";
import { deriveSeverity, HEALTH_BY_SEVERITY, worstFieldTone } from "../../src/ui/providerHealth.js";
import { applyStatusAttentionClass, applyToneClass } from "../../src/ui/tone.js";
import { resolveViewPhase, type MonitorViewContext } from "../../src/ui/viewContext.js";
import { matrixMessages, phaseResult } from "../../src/ui/viewMessages.js";
import { viewContextFromFixture, type ViewFixtureInput } from "./contextFixture.js";

const SHORT_LABELS: Record<ProviderName, string> = {
  codex: "codex",
  claude: "claude",
  opencode: "opc",
  grok: "grok",
  cursor: "cursor",
  google: "google",
};

const DISPLAY_NAMES: Record<ProviderName, string> = {
  codex: "Codex",
  claude: "Claude",
  opencode: "OpenCode Go",
  grok: "Grok",
  cursor: "Cursor",
  google: "Google",
};

const STATUS_FIELDS: Record<ProviderName, readonly string[]> = {
  codex: ["used_percent_primary", "reset_at_primary"],
  claude: ["used_percent_session", "reset_at_session"],
  opencode: ["used_percent_rolling", "reset_at_rolling"],
  grok: ["used_percent_credits", "reset_at_credits"],
  cursor: ["used_percent_credits", "reset_at_credits"],
  google: ["used_percent_session", "reset_at_session"],
};

const PANEL_FIELDS: Record<ProviderName, readonly string[]> = {
  codex: ["used_percent_secondary", "reset_at_secondary", "limit_reached", "plan_type"],
  claude: ["used_percent_weekly", "has_extra_usage_enabled"],
  opencode: ["used_percent_weekly", "total_cost", "sessions_count"],
  grok: ["remaining_percent_credits", "prepaid_balance", "plan_type"],
  cursor: ["remaining_percent_credits", "used_percent_auto", "remaining_credits"],
  google: ["used_percent_weekly", "used_percent_3p_session", "plan_type"],
};

function segmentsContext(
  results: ReadonlyMap<ProviderName, ReaderResult>,
  statusFields: Readonly<Record<ProviderName, readonly string[]>>,
): MonitorViewContext {
  const input: ViewFixtureInput = {
    results,
    locale: "en",
    statusFields,
    panelFields: { codex: [], claude: [], opencode: [], grok: [], cursor: [], google: [] },
    displayNames: DISPLAY_NAMES,
    shortDisplayNames: SHORT_LABELS,
    fieldDefs: PROVIDER_FIELDS,
    activeProviders: PROVIDER_NAMES,
    t: (text) => text,
    phase: resolveViewPhase(
      PROVIDER_NAMES.map(mid),
      new Map([...results].map(([id, value]) => [mid(id), value])),
    ),
  };
  return viewContextFromFixture(input);
}

function matrixContext(options: {
  activeProviders: readonly ProviderName[];
  results: ReadonlyMap<ProviderName, ReaderResult>;
  statusFields?: Readonly<Record<ProviderName, readonly string[]>>;
  panelFields?: Readonly<Record<ProviderName, readonly string[]>>;
  fieldDefs?: Readonly<Record<ProviderName, readonly FieldDef[]>>;
}): MonitorViewContext {
  const input: ViewFixtureInput = {
    results: options.results,
    fieldDefs: options.fieldDefs ?? PROVIDER_FIELDS,
    activeProviders: options.activeProviders,
    displayNames: DISPLAY_NAMES,
    shortDisplayNames: DISPLAY_NAMES,
    statusFields: options.statusFields ?? STATUS_FIELDS,
    panelFields: options.panelFields ?? PANEL_FIELDS,
    locale: "en",
    t: (text) => text,
    phase: resolveViewPhase(
      options.activeProviders.map(mid),
      new Map([...options.results].map(([id, value]) => [mid(id), value])),
    ),
  };
  return viewContextFromFixture(input);
}

function attentionForTones(
  status: DisplayStatus,
  tones: readonly (FieldTone | undefined)[],
): string {
  const worst = worstFieldTone(tones);
  return HEALTH_BY_SEVERITY[deriveSeverity(status, worst, false, false)].attention;
}

function makeClassTracker(): {
  classes: Set<string>;
  add_style_class_name(c: string): void;
  remove_style_class_name(c: string): void;
} {
  const classes = new Set<string>();
  return {
    classes,
    add_style_class_name(c: string) {
      classes.add(c);
    },
    remove_style_class_name(c: string) {
      classes.delete(c);
    },
  };
}

describe("matrixPlan", () => {
  describe("formatSegmentedBar", () => {
    it("renders 5-segment and 8-segment bars accurately", () => {
      expect(formatSegmentedBar(0, 5)).toBe("▱▱▱▱▱");
      expect(formatSegmentedBar(0.4, 5)).toBe("▰▰▱▱▱");
      expect(formatSegmentedBar(0.8, 5)).toBe("▰▰▰▰▱");
      expect(formatSegmentedBar(1, 5)).toBe("▰▰▰▰▰");
      expect(formatSegmentedBar(0.5)).toBe("▰▰▰▰▱▱▱▱");
    });
  });

  describe("attention derivation from tones", () => {
    it("stays quiet by default for ok or missing tones on OK status", () => {
      expect(attentionForTones(ReaderStatus.OK, ["ok", undefined])).toBe("quiet");
      expect(attentionForTones(ReaderStatus.OK, [])).toBe("quiet");
    });

    it("escalates to partial, warning, critical, and error", () => {
      expect(attentionForTones(ReaderStatus.PARTIAL, ["ok"])).toBe("partial");
      expect(attentionForTones(ReaderStatus.PARTIAL, ["warning"])).toBe("warning");
      expect(attentionForTones(ReaderStatus.OK, ["ok", "warning"])).toBe("warning");
      expect(attentionForTones(ReaderStatus.OK, ["warning", "critical"])).toBe("critical");
      expect(attentionForTones(ReaderStatus.ERROR, ["ok"])).toBe("error");
      expect(attentionForTones(ReaderStatus.ERROR, [])).toBe("error");
      expect(attentionForTones(ReaderStatus.UNAVAILABLE, [])).toBe("error");
    });
  });

  describe("status bar model derivation", () => {
    it("skips disabled results and derives short labels, metrics, and attention", () => {
      const futureReset = Date.now() + 2 * 3600 * 1000 + 15 * 60 * 1000;
      const results = new Map<ProviderName, ReaderResult>([
        [
          "codex",
          {
            provider: "codex",
            status: ReaderStatus.OK,
            fromCache: false,
            lastUpdated: Date.now(),
            fields: [
              { name: "used_percent_primary", value: 32, status: FieldStatus.OK },
              { name: "reset_at_primary", value: futureReset, status: FieldStatus.OK },
            ],
          },
        ],
        [
          "claude",
          {
            provider: "claude",
            status: ReaderStatus.PARTIAL,
            fromCache: false,
            lastUpdated: Date.now(),
            fields: [
              { name: "used_percent_session", value: 82, status: FieldStatus.OK },
              { name: "reset_at_session", value: futureReset, status: FieldStatus.OK },
            ],
          },
        ],
        [
          "opencode",
          {
            provider: "opencode",
            status: ReaderStatus.ERROR,
            fromCache: false,
            lastUpdated: Date.now(),
            lastError: "auth failed",
            fields: [],
          },
        ],
        [
          "grok",
          {
            provider: "grok",
            status: ReaderStatus.DISABLED,
            fromCache: false,
            lastUpdated: Date.now(),
            fields: [],
          },
        ],
      ]);

      const models = segmentsContext(results, STATUS_FIELDS).models;

      expect(models).toHaveSize(3);
      expect(models.map((model) => model.shortDisplayName)).toEqual(["codex", "claude", "opc"]);
      expect(models[0].statusViews.map((view) => view.valueText).join("·")).toContain("32%·");
      expect(models[0].facts.health.attention).toBe("quiet");
      expect(models[1].statusViews.map((view) => view.valueText).join("·")).toContain("82%·");
      expect(models[1].facts.health.attention).toBe("critical");
      expect(models[2].facts.health.displayStatus).toBe(ReaderStatus.ERROR);
      expect(models[2].facts.health.state).toBe("error");
      expect(models[2].facts.health.attention).toBe("error");
    });
  });

  describe("collapsible session helpers", () => {
    it("uses one defaultExpanded value from the canonical active provider count", () => {
      const emptyOverrides = new Map<MonitorId, boolean>();
      expect(resolveMonitorExpanded(mid("codex"), true, emptyOverrides)).toBeTrue();
      expect(resolveMonitorExpanded(mid("codex"), false, emptyOverrides)).toBeFalse();
    });

    it("respects explicit per-provider overrides and toggles all cleanly", () => {
      const providers: MonitorId[] = ["codex", "claude", "opencode"].map(mid);
      const defaultExpanded = providers.length <= 2;
      let overrides = new Map<MonitorId, boolean>([[mid("codex"), true]]);

      expect(resolveMonitorExpanded(mid("codex"), defaultExpanded, overrides)).toBeTrue();
      expect(resolveMonitorExpanded(mid("claude"), defaultExpanded, overrides)).toBeFalse();
      expect(areAllMonitorsExpanded(providers, defaultExpanded, overrides)).toBeFalse();
      expect(areAllMonitorsExpanded([], defaultExpanded, overrides)).toBeFalse();

      overrides = toggleAllMonitorsExpanded(providers, defaultExpanded, overrides);
      expect(areAllMonitorsExpanded(providers, defaultExpanded, overrides)).toBeTrue();

      overrides = toggleAllMonitorsExpanded(providers, defaultExpanded, overrides);
      expect(areAllMonitorsExpanded(providers, defaultExpanded, overrides)).toBeFalse();
    });
  });

  describe("matrix phase and provider details from models", () => {
    it("classifies expanded detail views into Limits and Telemetry with micro-bars only on Limit percentages", () => {
      const results = new Map<ProviderName, ReaderResult>([
        [
          "opencode",
          {
            provider: "opencode",
            status: ReaderStatus.PARTIAL,
            fromCache: false,
            lastUpdated: 1_700_000_000_000,
            lastError: "Showing recent cached limits",
            fields: [
              { name: "used_percent_rolling", value: 75, status: FieldStatus.OK },
              {
                name: "reset_at_rolling",
                value: Date.now() + 3600_000,
                status: FieldStatus.OK,
              },
              { name: "used_percent_weekly", value: 50, status: FieldStatus.OK },
              { name: "total_cost", value: 4.25, status: FieldStatus.OK },
              {
                name: "sessions_count",
                value: null,
                status: FieldStatus.ERROR,
                error: "db locked",
              },
            ],
          },
        ],
      ]);

      const context = matrixContext({ activeProviders: ["opencode"], results });
      expect(phaseResult(context, matrixMessages).kind).toBe("ready");
      expect(context.models).toHaveSize(1);

      const model = context.models[0];
      const facts = model.facts;
      expect(
        resolveMonitorExpanded(model.monitorId, context.activeMonitors.length <= 2, new Map()),
      ).toBeTrue();
      expect(facts.badges.status).toBe("(partial)");
      expect(facts.usage.header.fillRatio).toBe(0.75);
      expect(formatSegmentedBar(facts.usage.header.fillRatio ?? 0, 5)).toBe("▰▰▰▰▱");
      expect(facts.usage.header.tone).toBe("warning");
      expect(facts.diagnostic).toEqual({
        kind: "warning",
        cardText: "Showing recent cached limits",
        badge: "Partial",
        calloutText: "Showing recent cached limits",
      });
      expect(facts.lastUpdatedText).toContain("Last updated:");

      const limits = model.panelViews.filter((view) => view.category !== "telemetry");
      const telemetry = model.panelViews.filter((view) => view.category === "telemetry");
      expect(limits.length).toBeGreaterThan(0);
      expect(telemetry.length).toBeGreaterThan(0);
      expect(limits[0].type).toBe("percent");
      expect(formatSegmentedBar(limits[0].ratio ?? 0, 8)).toBe("▰▰▰▰▱▱▱▱");
      expect(limits[0].tone).toBe("warning");
      expect(telemetry[0].type).toBe("cost");
      expect(telemetry[1].valueText).toBe("—");
      expect(telemetry[1].errorText).toBe("db locked");
    });

    it("normalizes remaining_percent, limit_reached, empty statusFields fallback, and collapsed groups", () => {
      const customDefs: readonly FieldDef[] = [
        {
          name: "remaining_percent_credits",
          label: "Remaining % (credits)",
          type: "percent",
          category: "limit",
          resetField: "reset_at_credits",
          valueKind: "remaining",
        },
        {
          name: "reset_at_credits",
          label: "Reset at (credits)",
          type: "timestamp",
          category: "limit",
        },
        {
          name: "limit_reached",
          label: "Limit reached",
          type: "bool",
          category: "limit",
        },
      ];

      const results = new Map<ProviderName, ReaderResult>([
        [
          "grok",
          {
            provider: "grok",
            status: ReaderStatus.OK,
            fromCache: false,
            lastUpdated: Date.now(),
            fields: [
              { name: "remaining_percent_credits", value: 30, status: FieldStatus.OK },
              {
                name: "reset_at_credits",
                value: Date.now() + 1800_000,
                status: FieldStatus.OK,
              },
              { name: "limit_reached", value: true, status: FieldStatus.OK },
            ],
          },
        ],
        [
          "codex",
          {
            provider: "codex",
            status: ReaderStatus.ERROR,
            fromCache: false,
            lastUpdated: Date.now(),
            lastError: "Codex login required",
            fields: [],
          },
        ],
        [
          "claude",
          {
            provider: "claude",
            status: ReaderStatus.UNAVAILABLE,
            fromCache: false,
            lastUpdated: Date.now(),
            fields: [],
          },
        ],
      ]);

      const context = matrixContext({
        activeProviders: ["codex", "claude", "grok"],
        results,
        statusFields: { ...STATUS_FIELDS, grok: [] },
        panelFields: { ...PANEL_FIELDS, grok: ["remaining_percent_credits", "limit_reached"] },
        fieldDefs: { ...PROVIDER_FIELDS, grok: customDefs },
      });
      const noOverrides = new Map<MonitorId, boolean>();
      const defaultExpanded = context.activeMonitors.length <= 2;
      expect(
        areAllMonitorsExpanded(context.activeMonitors, defaultExpanded, noOverrides),
      ).toBeFalse();
      const grok = context.models.find((model) => model.provider === "grok");
      expect(resolveMonitorExpanded(mid("grok"), defaultExpanded, noOverrides)).toBeFalse();
      expect(grok?.facts.usage.header.fillRatio).toBe(0.7);
      expect(grok?.facts.usage.header.tone).toBe("warning");
      expect(grok?.facts.health.tone).toBe("critical");
      expect(grok?.facts.usage.header.summaryText).toContain("30%");

      const overrides = new Map<MonitorId, boolean>([
        [mid("grok"), true],
        [mid("codex"), true],
        [mid("claude"), true],
      ]);
      expect(resolveMonitorExpanded(mid("grok"), defaultExpanded, overrides)).toBeTrue();
      expect(grok?.panelViews.filter((view) => view.category !== "telemetry")[1].tone).toBe(
        "critical",
      );

      const codex = context.models.find((model) => model.provider === "codex");
      expect(codex?.facts.diagnostic).toEqual({
        kind: "error",
        cardText: "Codex login required",
        badge: "Error",
        calloutText: "Codex login required",
      });

      const claude = context.models.find((model) => model.provider === "claude");
      expect(claude?.facts.usage.header.summaryText).toBe("(unavailable)");
      expect(claude?.facts.diagnostic).toEqual({
        kind: "error",
        cardText: "Unavailable",
        badge: "Error",
        calloutText: "Error",
      });
    });
  });

  describe("tone style helpers", () => {
    it("applies standard, quiet-by-default, and status-bar attention classes cleanly", () => {
      const target = makeClassTracker();
      applyToneClass(target, "ok");
      expect(target.classes.has("usage-ok")).toBeTrue();
      applyToneClass(target, undefined);
      expect(target.classes.size).toBe(0);

      applyToneClass(target, "ok", { quiet: true });
      expect(target.classes.size).toBe(0);
      applyToneClass(target, "warning", { quiet: true });
      expect(target.classes.has("usage-warning")).toBeTrue();
      applyToneClass(target, "critical", { quiet: true });
      expect(target.classes.has("usage-critical")).toBeTrue();
      expect(target.classes.has("usage-warning")).toBeFalse();
      applyToneClass(target, "error", { quiet: true });
      expect(target.classes.has("provider-limits-error")).toBeTrue();

      const seg = makeClassTracker();
      const val = makeClassTracker();
      applyStatusAttentionClass(seg, val, "quiet");
      expect(seg.classes.size).toBe(0);
      expect(val.classes.size).toBe(0);

      applyStatusAttentionClass(seg, val, "warning");
      expect(val.classes.has("usage-warning")).toBeTrue();

      applyStatusAttentionClass(seg, val, "critical");
      expect(seg.classes.has("status-critical-accent")).toBeTrue();
      expect(val.classes.has("usage-critical")).toBeTrue();

      applyStatusAttentionClass(seg, val, "partial");
      expect(seg.classes.has("status-partial")).toBeTrue();

      applyStatusAttentionClass(seg, val, "error");
      expect(seg.classes.has("status-critical-accent")).toBeTrue();
      expect(val.classes.has("provider-limits-error")).toBeTrue();
    });
  });
});
