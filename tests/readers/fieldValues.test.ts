import {
  coerceBool,
  coerceFieldValue,
  coerceNumeric,
  coercePercent,
  coerceText,
  coerceTimestamp,
} from "../../src/readers/fieldValues.js";

describe("fieldValues", () => {
  describe("coerceNumeric", () => {
    it("keeps finite numbers and rejects everything else", () => {
      expect(coerceNumeric(0)).toBe(0);
      expect(coerceNumeric(-3.5)).toBe(-3.5);
      for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, "12", true, [], {}, null]) {
        expect(coerceNumeric(invalid)).toBeNull();
      }
    });
  });

  describe("coercePercent", () => {
    it("accepts only finite numbers in 0-100", () => {
      expect(coercePercent(0)).toBe(0);
      expect(coercePercent(42.5)).toBe(42.5);
      expect(coercePercent(100)).toBe(100);
      for (const invalid of [-1, 101, 150, Number.NaN, Number.POSITIVE_INFINITY, "50", true]) {
        expect(coercePercent(invalid)).toBeNull();
      }
    });
  });

  describe("coerceTimestamp", () => {
    it("accepts only finite positive numbers", () => {
      expect(coerceTimestamp(1)).toBe(1);
      expect(coerceTimestamp(900000000000)).toBe(900000000000);
      for (const invalid of [
        0,
        -1,
        0.5,
        9e15,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        "1700000000",
        null,
      ]) {
        expect(coerceTimestamp(invalid)).toBeNull();
      }
    });
  });

  describe("scalar coercers", () => {
    it("coerces booleans and non-empty text only", () => {
      expect(coerceBool(true)).toBeTrue();
      expect(coerceBool(false)).toBeFalse();
      expect(coerceBool(0)).toBeNull();
      expect(coerceBool("true")).toBeNull();

      expect(coerceText("plus")).toBe("plus");
      expect(coerceText("")).toBeNull();
      expect(coerceText("   ")).toBeNull();
      expect(coerceText(42)).toBeNull();
    });
  });

  describe("coerceFieldValue", () => {
    it("dispatches every field type through one rule", () => {
      expect(coerceFieldValue("percent", 42)).toBe(42);
      expect(coerceFieldValue("percent", 150)).toBeNull();
      expect(coerceFieldValue("timestamp", 0)).toBeNull();
      expect(coerceFieldValue("timestamp", 1700000000000)).toBe(1700000000000);
      expect(coerceFieldValue("count", 0)).toBe(0);
      expect(coerceFieldValue("tokens", 1000)).toBe(1000);
      expect(coerceFieldValue("cost", 3.71)).toBe(3.71);
      expect(coerceFieldValue("bool", false)).toBeFalse();
      expect(coerceFieldValue("text", "plus")).toBe("plus");
      expect(coerceFieldValue("text", "")).toBeNull();
    });
  });
});
