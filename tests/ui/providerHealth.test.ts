import { FieldStatus, ReaderStatus } from "../../src/readers/base.js";
import type { ReaderResult } from "../../src/readers/base.js";
import { CODEX_FIELDS } from "../../src/readers/fields.js";
import type { DisplayStatus } from "../../src/ui/displayStatus.js";
import type { FieldTone } from "../../src/ui/fieldRows.js";
import { deriveFieldViews } from "../../src/ui/fieldViews.js";
import {
  deriveProviderHealth,
  deriveSeverity,
  type FieldHealth,
  isLastKnownGood,
  type ProviderSeverity,
} from "../../src/ui/providerHealth.js";

/** Captured from the three lookup tables and pill mapping before they were collapsed. */
const EXPECTED = {
  idle: {
    state: "idle",
    tone: "idle",
    attention: "quiet",
    card: "live",
    overview: "ok",
    statusTag: "",
    pill: null,
    pillA11y: null,
    cardLabel: "Live",
    overviewLabel: "…",
  },
  ok: {
    state: "ok",
    tone: "ok",
    attention: "quiet",
    card: "live",
    overview: "ok",
    statusTag: "",
    pill: null,
    pillA11y: null,
    cardLabel: "Live",
    overviewLabel: "OK",
  },
  warning: {
    state: "ok",
    tone: "warning",
    attention: "warning",
    card: "live",
    overview: "ok",
    statusTag: "",
    pill: null,
    pillA11y: null,
    cardLabel: "Live",
    overviewLabel: "OK",
  },
  partial: {
    state: "partial",
    tone: "partial",
    attention: "partial",
    card: "partial",
    overview: "partial",
    statusTag: "(partial)",
    pill: "~",
    pillA11y: "Partial",
    cardLabel: "Partial",
    overviewLabel: "Partial",
  },
  "partial-warning": {
    state: "partial",
    tone: "partial",
    attention: "warning",
    card: "partial",
    overview: "partial",
    statusTag: "(partial)",
    pill: "~",
    pillA11y: "Partial",
    cardLabel: "Partial",
    overviewLabel: "Partial",
  },
  cached: {
    state: "cached",
    tone: "partial",
    attention: "partial",
    card: "cached",
    overview: "cached",
    statusTag: "(partial)",
    pill: "~",
    pillA11y: "Cached",
    cardLabel: "Cached",
    overviewLabel: "Cached",
  },
  "cached-warning": {
    state: "cached",
    tone: "partial",
    attention: "warning",
    card: "cached",
    overview: "cached",
    statusTag: "(partial)",
    pill: "~",
    pillA11y: "Cached",
    cardLabel: "Cached",
    overviewLabel: "Cached",
  },
  critical: {
    state: "ok",
    tone: "critical",
    attention: "critical",
    card: "live",
    overview: "ok",
    statusTag: "",
    pill: null,
    pillA11y: null,
    cardLabel: "Live",
    overviewLabel: "OK",
  },
  "critical-partial": {
    state: "ok",
    tone: "critical",
    attention: "critical",
    card: "partial",
    overview: "partial",
    statusTag: "(partial)",
    pill: "~",
    pillA11y: "Partial",
    cardLabel: "Partial",
    overviewLabel: "Partial",
  },
  error: {
    state: "error",
    tone: "error",
    attention: "error",
    card: "error",
    overview: "error",
    statusTag: "(error)",
    pill: "(error)",
    pillA11y: "(error)",
    cardLabel: "Error",
    overviewLabel: "Error",
  },
  unavailable: {
    state: "unavailable",
    tone: "error",
    attention: "error",
    card: "unavailable",
    overview: "error",
    statusTag: "(unavailable)",
    pill: "(unavailable)",
    pillA11y: "(unavailable)",
    cardLabel: "Unavailable",
    overviewLabel: "Error",
  },
} as const;

describe("providerHealth pure helpers", () => {
  it("derives one ordered severity from status, worst tone, usable fields and last-known-good", () => {
    expect(deriveSeverity(ReaderStatus.ERROR, "critical", true, true)).toBe("error");
    expect(deriveSeverity(ReaderStatus.UNAVAILABLE, undefined, true, true)).toBe("unavailable");
    expect(deriveSeverity(ReaderStatus.PARTIAL, "warning", true, false)).toBe("partial-warning");
    expect(deriveSeverity(ReaderStatus.PARTIAL, "warning", true, true)).toBe("cached-warning");
    expect(deriveSeverity(ReaderStatus.PARTIAL, "critical", true, true)).toBe("critical-partial");
    expect(deriveSeverity(ReaderStatus.OK, "warning", false, false)).toBe("warning");
    expect(deriveSeverity(ReaderStatus.OK, "critical", false, false)).toBe("critical");
    expect(deriveSeverity(ReaderStatus.OK, "ok", true, false)).toBe("ok");
    expect(deriveSeverity(ReaderStatus.OK, undefined, false, false)).toBe("idle");
  });

  it("keeps health and provenance consistent across all 64 combinations", () => {
    const tones: readonly (FieldTone | undefined)[] = [undefined, "ok", "warning", "critical"];
    let checked = 0;

    for (const hasUsableField of [false, true]) {
      for (const fromCache of [false, true]) {
        const normal = hasUsableField ? "ok" : "idle";
        const cases: [DisplayStatus, ProviderSeverity[]][] = [
          [ReaderStatus.OK, [normal, normal, "warning", "critical"]],
          [
            ReaderStatus.PARTIAL,
            fromCache
              ? ["cached", "cached", "cached-warning", "critical-partial"]
              : ["partial", "partial", "partial-warning", "critical-partial"],
          ],
          [ReaderStatus.ERROR, ["error", "error", "error", "error"]],
          [ReaderStatus.UNAVAILABLE, ["unavailable", "unavailable", "unavailable", "unavailable"]],
        ];

        for (const [status, severities] of cases) {
          for (const [index, tone] of tones.entries()) {
            const views: FieldHealth[] = [
              {
                status: hasUsableField ? FieldStatus.OK : FieldStatus.UNAVAILABLE,
                hasValue: hasUsableField,
                tone,
              },
            ];
            if (status === ReaderStatus.PARTIAL) {
              views.push({ status: FieldStatus.UNAVAILABLE, hasValue: false });
            }
            const health = deriveProviderHealth({
              fields: [],
              fromCache,
              status,
              views,
              fieldDefs: [],
              t: (text) => text,
            });
            const severity = severities[index];
            const expected = EXPECTED[severity];
            const labels =
              status === ReaderStatus.PARTIAL && fromCache ? EXPECTED.cached : expected;
            const label = `combination ${status}/${tone ?? "none"}/${hasUsableField}/${fromCache}`;

            expect(health.severity).withContext(label).toBe(severity);
            expect(health.state).withContext(label).toBe(expected.state);
            expect(health.tone).withContext(label).toBe(expected.tone);
            expect(health.attention).withContext(label).toBe(expected.attention);
            expect(health.presentation.cardBadge).withContext(label).toBe(labels.card);
            expect(health.presentation.overviewBadge).withContext(label).toBe(labels.overview);
            expect(health.presentation.statusTag).withContext(label).toBe(labels.statusTag);
            expect(health.presentation.label.card).withContext(label).toBe(labels.cardLabel);
            expect(health.presentation.label.overview)
              .withContext(label)
              .toBe(labels.overviewLabel);
            expect(health.stateTag).withContext(label).toBe(labels.pill);
            expect(health.stateAccessibleText).withContext(label).toBe(labels.pillA11y);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(64);
  });

  it("uses the required data contract to compute health and localized state text", () => {
    const resultStatus: DisplayStatus = ReaderStatus.PARTIAL;
    const result: ReaderResult = {
      provider: "codex",
      status: resultStatus,
      fromCache: true,
      lastUpdated: 1_700_000_000_000,
      pathsTried: ["oauth-api", "last-known-good"],
      fields: [{ name: "used_percent_primary", value: 72, status: FieldStatus.OK }],
    };
    const views = deriveFieldViews(CODEX_FIELDS, result, ["used_percent_primary"], {
      zone: "status",
      locale: "en",
      t: (text) => text,
    });
    const health = deriveProviderHealth({
      fields: result.fields,
      fromCache: result.fromCache,
      status: resultStatus,
      views,
      fieldDefs: CODEX_FIELDS,
      t: (text) => `T:${text}`,
    });

    expect(isLastKnownGood(resultStatus, result.fromCache)).toBeTrue();
    expect(health.severity).toBe("cached-warning");
    expect(health.state).toBe("cached");
    expect(health.tone).toBe("partial");
    expect(health.attention).toBe("warning");
    expect(health.worstTone).toBe("warning");
    expect(health.hasUsableField).toBeTrue();
    expect(health.stateTag).toBe("~");
    expect(health.stateAccessibleText).toBe("T:Cached");

    const errorStatus: DisplayStatus = ReaderStatus.ERROR;
    const errorResult: ReaderResult = { ...result, status: errorStatus, pathsTried: [] };
    const errorHealth = deriveProviderHealth({
      fields: errorResult.fields,
      fromCache: errorResult.fromCache,
      status: errorStatus,
      views,
      fieldDefs: CODEX_FIELDS,
      t: (text) => `T:${text}`,
    });
    expect(errorHealth.state).toBe("error");
    expect(errorHealth.stateTag).toBe("T:(error)");
    expect(errorHealth.stateAccessibleText).toBe("T:(error)");
  });
});
