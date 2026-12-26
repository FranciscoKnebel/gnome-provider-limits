import {
  formatAbsoluteTimestamp,
  formatField,
  formatTimestampTemplate,
} from "../src/formatters.js";
import { coerceFieldValue } from "../src/readers/fieldValues.js";

describe("formatters", () => {
  describe("percent", () => {
    it("formats integer with % suffix", () => {
      expect(formatField({ type: "percent", value: 42, zone: "status", locale: "en" })).toBe("42%");
    });

    it("rounds to nearest integer", () => {
      expect(formatField({ type: "percent", value: 42.7, zone: "status", locale: "en" })).toBe(
        "43%",
      );
    });

    it("returns dash for null", () => {
      expect(formatField({ type: "percent", value: null, zone: "status", locale: "en" })).toBe("—");
    });

    it("renders the unavailable placeholder when the boundary rejects a value", () => {
      for (const value of [150, -10, "50", Number.NaN]) {
        expect(
          formatField({
            type: "percent",
            value: coerceFieldValue("percent", value),
            zone: "status",
            locale: "en",
          }),
        ).toBe("—");
      }
    });
  });

  describe("timestamp", () => {
    it('returns "now" within a minute of the current time', () => {
      const recentPast = Date.now() - 10000;
      const nearFuture = Date.now() + 30000;
      for (const value of [recentPast, nearFuture]) {
        expect(formatField({ type: "timestamp", value, zone: "status", locale: "en" })).toBe("now");
      }
    });

    it("renders an absolute time for resets further in the past", () => {
      const stale = Date.now() - 20 * 60 * 1000;
      const status = formatField({ type: "timestamp", value: stale, zone: "status", locale: "en" });
      const panel = formatField({ type: "timestamp", value: stale, zone: "panel", locale: "en" });

      expect(status).not.toBe("now");
      expect(status).toMatch(/\d{1,2}:\d{2}/);
      expect(panel).not.toContain("now");
      expect(panel).toMatch(/\d{1,2}:\d{2}/);
    });

    it("keeps relative formatting at the 60 second boundaries", () => {
      const justPast = Date.now() - 59_000;
      const justFuture = Date.now() + 59_000;
      const past = Date.now() - 61_000;
      const future = Date.now() + 61_000;

      expect(
        formatField({ type: "timestamp", value: justPast, zone: "status", locale: "en" }),
      ).toBe("now");
      expect(
        formatField({ type: "timestamp", value: justFuture, zone: "status", locale: "en" }),
      ).toBe("now");
      expect(formatField({ type: "timestamp", value: future, zone: "status", locale: "en" })).toBe(
        "1m",
      );
      expect(
        formatField({ type: "timestamp", value: past, zone: "status", locale: "en" }),
      ).not.toBe("now");
    });

    it("renders the unavailable placeholder for timestamps the boundary rejects", () => {
      for (const value of ["", "not-a-date", 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(
          formatField({
            type: "timestamp",
            value: coerceFieldValue("timestamp", value),
            zone: "status",
            locale: "en",
          }),
        ).toBe("—");
      }
    });

    it("formats minutes", () => {
      const future = Date.now() + 5 * 60 * 1000;
      expect(formatField({ type: "timestamp", value: future, zone: "status", locale: "en" })).toBe(
        "5m",
      );
    });

    it("formats hours and minutes in status bar without spaces", () => {
      const future = Date.now() + (4 * 3600 + 59 * 60) * 1000;
      expect(formatField({ type: "timestamp", value: future, zone: "status", locale: "en" })).toBe(
        "4h59m",
      );
    });

    it("localizes relative-time suffixes when a translator is provided", () => {
      const future = Date.now() + (4 * 3600 + 59 * 60) * 1000;
      expect(
        formatField({
          type: "timestamp",
          value: future,
          zone: "status",
          locale: "en",
          t: (s) => (s === "m" ? "min" : s),
        }),
      ).toBe("4h59min");
    });
  });

  describe("tokens", () => {
    it("formats with K suffix", () => {
      expect(formatField({ type: "tokens", value: 461000, zone: "status", locale: "en" })).toBe(
        "461K",
      );
    });

    it("formats with M suffix", () => {
      expect(formatField({ type: "tokens", value: 1_000_000, zone: "status", locale: "en" })).toBe(
        "1.0M",
      );
    });

    it("shows full number in panel", () => {
      const result = formatField({ type: "tokens", value: 1_000_000, zone: "panel", locale: "en" });
      expect(result).toContain("1,000,000");
      expect(result).toContain("1.0M");
    });
  });

  describe("cost", () => {
    it("formats USD with 2 decimals", () => {
      expect(formatField({ type: "cost", value: 3.71, zone: "status", locale: "en" })).toBe(
        "$3.71",
      );
    });
  });

  describe("count", () => {
    it("formats with thousands separator", () => {
      expect(formatField({ type: "count", value: 1982, zone: "status", locale: "en" })).toBe(
        "1,982",
      );
    });
  });

  describe("bool", () => {
    it("shows checkmark in status bar", () => {
      expect(formatField({ type: "bool", value: true, zone: "status", locale: "en" })).toBe("✓");
      expect(formatField({ type: "bool", value: false, zone: "status", locale: "en" })).toBe("✗");
    });

    it("shows yes/no in panel", () => {
      expect(formatField({ type: "bool", value: true, zone: "panel", locale: "en" })).toBe("yes");
      expect(formatField({ type: "bool", value: false, zone: "panel", locale: "en" })).toBe("no");
    });
  });

  describe("text", () => {
    it("truncates long text in status bar", () => {
      expect(
        formatField({ type: "text", value: "org_level_disabled", zone: "status", locale: "en" }),
      ).toBe("org_leve…");
    });

    it("shows full text in panel", () => {
      expect(
        formatField({ type: "text", value: "org_level_disabled", zone: "panel", locale: "en" }),
      ).toBe("org_level_disabled");
    });

    it("keeps short astral text untruncated in status bar", () => {
      const value = "😀".repeat(6);
      expect(formatField({ type: "text", value, zone: "status", locale: "en" })).toBe(value);
    });

    it("truncates long astral text by code points", () => {
      const value = "😀".repeat(12);
      expect(formatField({ type: "text", value, zone: "status", locale: "en" })).toBe(
        `${"😀".repeat(8)}…`,
      );
    });

    it("formats text when Intl.Segmenter is unavailable", () => {
      const segmenter = Object.getOwnPropertyDescriptor(Intl, "Segmenter");

      try {
        Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
        expect(
          formatField({ type: "text", value: "org_level_disabled", zone: "status", locale: "en" }),
        ).toBe("org_leve…");
        expect(formatField({ type: "text", value: "plan", zone: "panel", locale: "en" })).toBe(
          "plan",
        );
      } finally {
        if (segmenter) {
          Object.defineProperty(Intl, "Segmenter", segmenter);
        } else {
          Reflect.deleteProperty(Intl, "Segmenter");
        }
      }
    });
    it("falls back safely when panel token formatting receives an invalid locale", () => {
      expect(formatField({ type: "tokens", value: 2_500_000, zone: "panel", locale: "C" })).toBe(
        "2500000 (2.5M)",
      );
    });
  });

  describe("formatTimestampTemplate", () => {
    it("returns an empty string for missing or non-finite timestamps", () => {
      expect(formatTimestampTemplate("Last refresh: %s", null, "en")).toBe("");
      expect(formatTimestampTemplate("Last refresh: %s", Number.NaN, "en")).toBe("");
      expect(formatTimestampTemplate("Last refresh: %s", Number.POSITIVE_INFINITY, "en")).toBe("");
    });

    it("fills the placeholder with the formatted timestamp", () => {
      const result = formatTimestampTemplate("Last refresh: %s", Date.now() - 60_000, "en");
      expect(result.startsWith("Last refresh: ")).toBe(true);
      expect(result).not.toContain("%s");
    });
  });

  describe("formatAbsoluteTimestamp", () => {
    it("returns dash for non-finite input", () => {
      expect(formatAbsoluteTimestamp(Number.NaN, "en")).toBe("—");
      expect(formatAbsoluteTimestamp(Number.POSITIVE_INFINITY, "en")).toBe("—");
    });

    it("includes the date only for timestamps outside the current local day", () => {
      jasmine.clock().withMock(() => {
        jasmine.clock().mockDate(new Date(2025, 3, 11, 0, 1));
        expect(formatAbsoluteTimestamp(new Date(2025, 3, 11, 0, 0).getTime(), "en")).toMatch(
          /^12:00/,
        );
        expect(formatAbsoluteTimestamp(new Date(2025, 3, 10, 23, 59).getTime(), "en")).toContain(
          "Apr 10",
        );
      });
    });

    it("uses local calendar dates as well as local hours for invalid locales", () => {
      for (const hour of [0, 23]) {
        const date = new Date(2020, 3, 10, hour, 59);
        expect(formatAbsoluteTimestamp(date.getTime(), "en--BR")).toBe(
          `2020-04-10 ${hour === 0 ? "00" : "23"}:59`,
        );
      }
    });
  });
});
