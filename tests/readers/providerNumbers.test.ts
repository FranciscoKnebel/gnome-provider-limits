import { epochMilliseconds } from "../../src/readers/providerNumbers.js";

describe("providerNumbers", () => {
  describe("epochMilliseconds", () => {
    it("normalizes seconds to milliseconds and leaves milliseconds alone", () => {
      expect(epochMilliseconds(1700000000)).toBe(1700000000000);
      expect(epochMilliseconds(1700000000000)).toBe(1700000000000);
    });
  });
});
