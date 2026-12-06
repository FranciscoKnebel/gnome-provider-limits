import {
  coerceProviderPercent,
  epochMilliseconds,
  epochSeconds,
} from "../../src/readers/providerNumbers.js";

describe("providerNumbers", () => {
  describe("coerceProviderPercent", () => {
    it("clamps provider percentages above 100 and rejects negatives", () => {
      expect(coerceProviderPercent(125)).toBe(100);
      expect(coerceProviderPercent(0)).toBe(0);
      expect(coerceProviderPercent(-5)).toBeNull();
      expect(coerceProviderPercent("50")).toBeNull();
      expect(coerceProviderPercent(Number.NaN)).toBeNull();
    });
  });

  describe("epoch unit helpers", () => {
    it("normalizes seconds to milliseconds and back", () => {
      expect(epochMilliseconds(1700000000)).toBe(1700000000000);
      expect(epochMilliseconds(1700000000000)).toBe(1700000000000);
      expect(epochSeconds(1700000000000)).toBe(1700000000);
      expect(epochSeconds(1700000000)).toBe(1700000000);
    });
  });
});
