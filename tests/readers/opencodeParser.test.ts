import {
  normalizeOpenCodeDbRow,
  normalizeOpenCodeUsagePayload,
  openCodePartialError,
} from "../../src/readers/opencodeParser.js";

describe("opencodeParser", () => {
  it("keeps numeric zero and negative reset strings unavailable", () => {
    for (const resetsAt of ["0", "-1"]) {
      const result = normalizeOpenCodeUsagePayload({
        weekly: { status: "ok", percent: 25, resetsAt },
      });
      expect(result?.weekly?.reset_at).toBeNull();
    }
  });

  describe("normalizeOpenCodeDbRow", () => {
    it("keeps absent rows unavailable", () => {
      expect(normalizeOpenCodeDbRow(null)).toEqual({ totalCost: null, sessionsCount: null });
      expect(normalizeOpenCodeDbRow(undefined)).toEqual({ totalCost: null, sessionsCount: null });
    });

    it("keeps missing fields unavailable without losing valid session counts", () => {
      expect(normalizeOpenCodeDbRow({ total_cost: null, sessions_count: null })).toEqual({
        totalCost: null,
        sessionsCount: null,
      });
      expect(normalizeOpenCodeDbRow({ total_cost: null, sessions_count: 3 })).toEqual({
        totalCost: null,
        sessionsCount: 3,
      });
      expect(normalizeOpenCodeDbRow({ total_cost: 0, sessions_count: 0 })).toEqual({
        totalCost: 0,
        sessionsCount: 0,
      });
    });

    it("reads cost and count as numbers", () => {
      expect(normalizeOpenCodeDbRow({ total_cost: 3.14, sessions_count: 109 })).toEqual({
        totalCost: 3.14,
        sessionsCount: 109,
      });
    });
  });

  describe("normalizeOpenCodeUsagePayload", () => {
    it("normalizes provider percent and ISO reset timestamps to epoch seconds", () => {
      const usage = normalizeOpenCodeUsagePayload({
        usage: {
          rolling: { status: "ok", percent: 0, resetsAt: "2026-09-27T20:35:00.105Z" },
          weekly: { status: "ok", percent: 11, resetsAt: "2026-09-28T00:00:00.000Z" },
          monthly: { status: "rate-limited", percent: 100, resetsAt: "2026-10-22T00:17:24.000Z" },
        },
      });

      expect(usage).toEqual({
        rolling: {
          status: "ok",
          percent: 0,
          reset_at: Date.parse("2026-09-27T20:35:00.105Z"),
        },
        weekly: {
          status: "ok",
          percent: 11,
          reset_at: Date.parse("2026-09-28T00:00:00.000Z"),
        },
        monthly: {
          status: "rate-limited",
          percent: 100,
          reset_at: Date.parse("2026-10-22T00:17:24.000Z"),
        },
      });
    });

    it("accepts a bare usage object without the wrapper", () => {
      const usage = normalizeOpenCodeUsagePayload({
        rolling: { status: "ok", percent: 42, resetsAt: "2026-09-27T20:35:00.000Z" },
      });

      expect(usage?.rolling?.percent).toBe(42);
      expect(usage?.weekly).toBeNull();
      expect(usage?.monthly).toBeNull();
    });

    it("keeps status-only windows and drops empty ones", () => {
      const usage = normalizeOpenCodeUsagePayload({
        usage: {
          rolling: { status: "ok", percent: null, resetsAt: null },
          weekly: {},
          monthly: { percent: "12", resetsAt: 1790523298 },
        },
      });

      expect(usage?.rolling).toEqual({ status: "ok", percent: null, reset_at: null });
      expect(usage?.weekly).toBeNull();
      expect(usage?.monthly).toEqual({ status: null, percent: 12, reset_at: 1790523298000 });
    });

    it("returns null when no usage window is present", () => {
      expect(normalizeOpenCodeUsagePayload(null)).toBeNull();
      expect(normalizeOpenCodeUsagePayload("nope")).toBeNull();
      expect(normalizeOpenCodeUsagePayload({ usage: {} })).toBeNull();
      expect(normalizeOpenCodeUsagePayload({ usage: { rolling: {} } })).toBeNull();
    });

    it("rejects non-numeric percent values while keeping numeric strings", () => {
      for (const percent of ["", "  ", true, [], {}]) {
        const usage = normalizeOpenCodeUsagePayload({
          rolling: { status: "ok", percent },
        });
        expect(usage?.rolling?.percent).toBeNull();
      }

      const numericString = normalizeOpenCodeUsagePayload({
        rolling: { status: "ok", percent: "12" },
      });
      expect(numericString?.rolling?.percent).toBe(12);
    });
  });

  describe("openCodePartialError", () => {
    it("masks secrets in both Error and string rejection reasons", () => {
      const result = openCodePartialError(true, false, [
        { source: "disk", reason: new Error("Authorization: Bearer secret-tok-123") },
        { source: "usage-api", reason: "Bearer another-secret-456" },
      ]);
      expect(result).toBe("disk: Authorization: <redacted>; usage-api: <redacted>");
    });
  });
});
