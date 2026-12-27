import { readFileSync } from "node:fs";

import { parseCodexLimits } from "../../src/readers/codexParser.js";

describe("Codex App Server limits", () => {
  it("converts both windows, preserves zero credits and reads the plan", () => {
    const fixture = JSON.parse(
      readFileSync("tests/fixtures/codex-app-server.json", "utf8"),
    ) as unknown;
    expect(parseCodexLimits(fixture)).toEqual({
      primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 1782150837000 },
      secondary: { usedPercent: 75, windowDurationMins: 10080, resetsAt: 1782398328000 },
      available: 0,
      expiresAt: null,
      planType: "plus",
      limitReached: false,
    });
  });
  it("chooses Codex and the earliest available reset, respecting the count even with incomplete details", () => {
    const parsed = parseCodexLimits({
      rateLimits: { limitId: "other" },
      rateLimitsByLimitId: {
        codex: {
          primary: { usedPercent: 0 },
          rateLimitReachedType: "rate_limit_reached",
        },
      },
      rateLimitResetCredits: {
        availableCount: 8,
        credits: [
          null,
          { status: "used", expiresAt: 10 },
          { status: "available", expiresAt: 55 },
          { status: "available", expiresAt: null },
          { status: "available", expiresAt: 35 },
        ],
      },
    });
    expect(parsed?.primary?.usedPercent).toBe(0);
    expect(parsed?.limitReached).toBeTrue();
    expect(parsed?.available).toBe(8);
    expect(parsed?.expiresAt).toBe(35000);
  });
  it("does not fabricate data for absent windows, unknown limits or invalid numbers", () => {
    for (const result of [null, [], {}, { rateLimits: { limitId: "different" } }])
      expect(parseCodexLimits(result)).toBeNull();
    const limits = parseCodexLimits({
      rateLimits: { primary: { usedPercent: 101, windowDurationMins: 0, resetsAt: -1 } },
      rateLimitResetCredits: { availableCount: -1 },
    });
    expect(limits?.primary).toEqual({
      usedPercent: null,
      windowDurationMins: null,
      resetsAt: null,
    });
    expect(limits?.secondary).toBeUndefined();
    expect(parseCodexLimits({ rateLimits: { secondary: null } })?.secondary).toBeNull();
    expect(parseCodexLimits({ rateLimits: { secondary: "bad" } })?.secondary).toBeUndefined();
    expect(limits?.available).toBeNull();
    expect(limits?.limitReached).toBeNull();
  });
});
