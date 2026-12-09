import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { parseGoogleUsage } from "../../src/readers/googleParser.js";

const RECORDED_OUTPUT = readFileSync(
  new URL("../../../tests/fixtures/google-agy-usage.json", pathToFileURL(__filename)),
  "utf8",
);
const RESET = "2030-04-02T12:00:00Z";

function output(...buckets: unknown[]): string {
  return JSON.stringify({
    status: "SUCCESS",
    command: { name: "usage", data: { groups: [{ buckets }] } },
  });
}

function bucket(id: string, remaining_fraction: number, reset_time = RESET) {
  return { id, remaining_fraction, reset_time };
}

describe("parseGoogleUsage", () => {
  it("reads the captured agy response and hides the idle reset", () => {
    const usage = parseGoogleUsage(RECORDED_OUTPUT);
    expect(usage).toEqual({
      session: {
        state: "present",
        usedPercent: 100,
        reset: { state: "present", at: Date.parse("2030-04-02T20:37:12Z") },
      },
      weekly: {
        state: "present",
        usedPercent: jasmine.any(Number),
        reset: { state: "present", at: Date.parse("2030-04-08T06:54:52Z") },
      },
      thirdPartySession: { state: "present", usedPercent: 0, reset: { state: "idle" } },
      thirdPartyWeekly: { state: "unavailable" },
      limitReached: true,
    });
    if (usage?.weekly.state !== "present") throw new Error("Missing weekly quota");
    expect(usage.weekly.usedPercent).toBeCloseTo(56.72, 2);
  });

  it("maps the four aggregate IDs and ignores unrelated model quotas", () => {
    const usage = parseGoogleUsage(
      output(
        bucket("gemini-argon-5h", 0),
        bucket("gemini-5h", 0.5),
        bucket("gemini-weekly", 0.25),
        bucket("gpt-unrelated-5h", 0),
        bucket("3p-5h", 0.75),
        bucket("3p-weekly", 1),
      ),
    );
    expect(usage?.session).toEqual({
      state: "present",
      usedPercent: 50,
      reset: { state: "present", at: Date.parse(RESET) },
    });
    expect(usage?.weekly).toEqual(jasmine.objectContaining({ usedPercent: 75 }));
    expect(usage?.thirdPartySession).toEqual(jasmine.objectContaining({ usedPercent: 25 }));
    expect(usage?.thirdPartyWeekly).toEqual(jasmine.objectContaining({ usedPercent: 0 }));
    expect(usage?.limitReached).toBeFalse();
    expect(parseGoogleUsage(output(bucket("gpt-unrelated-5h", 0)))).toBeNull();
  });

  it("treats an omitted reset as idle only for a fully available quota", () => {
    const usage = parseGoogleUsage(
      output(
        { id: "gemini-weekly", remaining_fraction: 0.6 },
        { id: "3p-5h", remaining_fraction: 1 },
        { id: "3p-weekly", remaining_fraction: 1, reset_time: "invalid" },
      ),
    );
    expect(usage?.weekly).toEqual(jasmine.objectContaining({ reset: { state: "missing" } }));
    expect(usage?.thirdPartySession).toEqual(
      jasmine.objectContaining({ reset: { state: "idle" } }),
    );
    expect(usage?.thirdPartyWeekly).toEqual(
      jasmine.objectContaining({ reset: { state: "missing" } }),
    );
  });

  it("validates calendar dates and requires a time and zone while retaining quota percentages", () => {
    for (const reset of ["1", "2030-02-30T00:00:00Z", "2030-04-02", "2030-04-02T00:00:00"]) {
      expect(parseGoogleUsage(output(bucket("gemini-weekly", 0.5, reset)))?.weekly)
        .withContext(reset)
        .toEqual({ state: "present", usedPercent: 50, reset: { state: "missing" } });
    }
    const reset = "2028-02-29T14:00:00.123456789+02:00";
    expect(parseGoogleUsage(output(bucket("gemini-weekly", 0.5, reset)))?.weekly).toEqual(
      jasmine.objectContaining({
        reset: { state: "present", at: Date.parse("2028-02-29T12:00:00.123Z") },
      }),
    );
  });

  it("keeps the earliest valid reset for duplicate quotas with equal usage", () => {
    const usage = parseGoogleUsage(
      output(
        bucket("gemini-5h", 1, ""),
        bucket("gemini-5h", 1, "1970-01-01T00:00:00Z"),
        { id: "gemini-5h", remaining_fraction: 1 },
        bucket("gemini-5h", 1, "2030-04-03T12:00:00Z"),
        bucket("gemini-5h", 1),
        bucket("gemini-5h", 1, "2030-04-04T12:00:00Z"),
        bucket("gemini-5h", 1, "1970-01-01T00:00:00Z"),
        { id: "gemini-5h", disabled: true },
      ),
    );
    expect(usage?.session).toEqual(
      jasmine.objectContaining({ reset: { state: "present", at: Date.parse(RESET) } }),
    );
  });

  it("keeps explicit disables and reports missing or invalid buckets as unavailable", () => {
    const usage = parseGoogleUsage(
      output(
        { id: "gemini-5h", disabled: true },
        { id: "gemini-5h", disabled: true },
        { id: "3p-5h", disabled: true },
        bucket("3p-5h", 0.75, "1970-01-01T00:00:00Z"),
        { id: "3p-weekly", reset_time: RESET },
        bucket("gemini-weekly", -0.1),
        bucket("gemini-weekly", 1.1),
        { id: "gemini-weekly", remaining_fraction: "0.5" },
        { id: "unknown-weekly", remaining_fraction: 0 },
        null,
        {},
      ),
    );
    expect(usage).toEqual({
      session: { state: "disabled" },
      weekly: { state: "unavailable" },
      thirdPartySession: { state: "present", usedPercent: 25, reset: { state: "missing" } },
      thirdPartyWeekly: { state: "unavailable" },
      limitReached: false,
    });
    expect(parseGoogleUsage(output({ id: "3p-weekly", disabled: true }))?.limitReached).toBeNull();
    expect(
      parseGoogleUsage(
        output(bucket("gemini-weekly", 1)).replace(
          '"remaining_fraction":1',
          '"remaining_fraction":1e400',
        ),
      ),
    ).toBeNull();
  });

  it("rejects failed and non-quota output without manufacturing data", () => {
    for (const text of [
      "Please sign in",
      "[]",
      "{}",
      '{"status":"ERROR","command":{"name":"usage","data":{"groups":[]}}}',
      '{"status":"SUCCESS"}',
      '{"status":"SUCCESS","command":{"name":"status"}}',
      '{"status":"SUCCESS","command":{"name":"usage"}}',
      '{"status":"SUCCESS","command":{"name":"usage","data":{}}}',
      '{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{},null]}}}',
      output({ id: "gemini-weekly" }),
    ]) {
      expect(parseGoogleUsage(text)).withContext(text).toBeNull();
    }
  });
});
