import { usageMode } from "../../src/helpers/monitor-identity.js";
import { defaultValuesFor } from "../../src/readers/fields.js";
import { parseUsageReading } from "../../src/readers/telemetryParser.js";

describe("Grok Build and Cursor usage sources", () => {
  it("preserves manual limits and ignores data from a different source", () => {
    expect(usageMode("unknown")).toBe("manual");
    expect(usageMode("sdk")).toBe("sdk");
    expect(parseUsageReading({ usedPercent: 35 }, "manual", 0, "grok")?.usedPercent).toBe(35);
    for (const record of [null, [], {}, { source: "sdk", usedPercent: 42 }]) {
      expect(parseUsageReading(record, "manual", 0, "cursor")).toBeNull();
    }
    expect(parseUsageReading({ source: "export", totalTokens: 1 }, "sdk", 0, "cursor")).toBeNull();
  });
  for (const provider of ["grok", "cursor"] as const) {
    it(
      provider + " keeps telemetry separate from limits, even with an explicit zero charge",
      () => {
        for (const mode of ["sdk", "export"] as const) {
          const data = {
            source: mode,
            totalTokens: 500,
            reportedCost: 0,
            usedPercent: 92,
            includedPercentUsed: 90,
            resetAt: 42,
            limitReached: true,
            plan: "private",
          };
          const parsed = parseUsageReading(data, mode, 0, provider);
          expect(parsed?.totalTokens).toBe(500);
          expect(parsed?.reportedCost).toBe(0);
          expect(parsed?.usedPercent).toBeNull();
          expect(parsed?.resetAt).toBeNull();
          expect(parsed?.limitReached).toBeNull();
          expect(parsed?.plan).toBeNull();
          expect(
            parseUsageReading({ ...data, reportedCost: -1 }, mode, 0, provider)?.reportedCost,
          ).toBeNull();
          for (const totalTokens of [true, 0.5, -1, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
            expect(parseUsageReading({ ...data, totalTokens }, mode, 0, provider)).toBeNull();
          }
          expect(defaultValuesFor(provider, mode).statusFields).toEqual(["total_tokens"]);
        }
      },
    );
    it(provider + " uses only supplied Enterprise percentages and keeps spend separate", () => {
      const data = {
        source: "enterprise",
        autoPercentUsed: 15,
        apiPercentUsed: 60,
        overallSpend: 125,
        includedSpend: 0,
        onDemandSpend: 5,
      };
      const parsed = parseUsageReading(data, "enterprise", 0, provider);
      expect(parsed?.usedPercent).toBeNull();
      expect(parsed?.usedPercentAuto).toBe(provider === "cursor" ? 15 : null);
      expect(parsed?.usedPercentApi).toBe(provider === "cursor" ? 60 : null);
      expect(parsed?.spendLimitUsed).toBe(5);
      expect(parsed?.includedSpend).toBe(0);
      expect(parsed?.overallSpend).toBe(125);
      expect(
        parseUsageReading({ ...data, includedPercentUsed: 49 }, "enterprise", 0, provider)
          ?.usedPercent,
      ).toBe(49);
      expect(
        parseUsageReading(
          { source: "enterprise", includedPercentUsed: 101 },
          "enterprise",
          0,
          provider,
        ),
      ).toBeNull();
      expect(defaultValuesFor(provider, "enterprise").panelFields).toContain("overall_spend");
    });
  }
});
