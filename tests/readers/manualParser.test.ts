import { parseManualUsage } from "../../src/readers/manualParser.js";

describe("Manual credit readings", () => {
  it("accepts a zero balance, optional credits and explicit billing flags", () => {
    expect(
      parseManualUsage(
        {
          usedPercent: 0,
          resetAt: 23456,
          plan: "Pro",
          prepaidBalance: 0,
          unifiedBilling: false,
          usedPercentAuto: 60,
          usedPercentApi: 12,
          remainingCredits: 1.25,
          spendLimitUsed: 11,
          limitReached: false,
        },
        1234,
      ),
    ).toEqual({
      usedPercent: 0,
      resetAt: 23456,
      plan: "Pro",
      prepaidBalance: 0,
      unifiedBilling: false,
      usedPercentAuto: 60,
      usedPercentApi: 12,
      remainingCredits: 1.25,
      spendLimitUsed: 11,
      limitReached: false,
    });
  });
  it("leaves missing or invalid optional values unavailable", () => {
    const parsed = parseManualUsage({ usedPercent: 77, prepaidBalance: -1 }, 0);
    expect(parsed?.resetAt).toBeNull();
    expect(parsed?.limitReached).toBeNull();
    expect(parsed?.prepaidBalance).toBeNull();
  });
  it("rejects invalid usage and expired periods", () => {
    for (const raw of [
      null,
      [],
      3,
      { usedPercent: 120 },
      { usedPercent: 1, resetAt: "" },
      { usedPercent: 2, resetAt: 99 },
    ])
      expect(parseManualUsage(raw, 99)).toBeNull();
  });
});
