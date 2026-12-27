import { parseClaudeStatusLine } from "../../src/readers/claudeParser.js";

describe("Claude Code status line", () => {
  it("uses the published rate limit fields and rejects expired windows independently", () => {
    expect(
      parseClaudeStatusLine(
        {
          rate_limits: {
            five_hour: { used_percentage: 0, resets_at: 5 },
            seven_day: { used_percentage: 100, resets_at: 32 },
          },
        },
        5000,
      ),
    ).toEqual({ session: null, weekly: { used_percent: 100, reset_at: 32000 } });
    expect(
      parseClaudeStatusLine({ rate_limits: { five_hour: { used_percentage: 12 } } }, 100)?.session,
    ).toEqual({ used_percent: 12, reset_at: null });
  });
  it("does not infer usage from other status line data or accept malformed windows", () => {
    for (const raw of [
      null,
      {},
      { five_hour: { utilization: 25 } },
      { rate_limits: { five_hour: { used_percentage: 200 } } },
      { rate_limits: { seven_day: { used_percentage: 12, resets_at: "unavailable" } } },
    ])
      expect(parseClaudeStatusLine(raw, 0)).toBeNull();
  });
});
