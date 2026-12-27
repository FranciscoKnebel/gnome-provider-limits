import { openCodePartialError } from "../../src/readers/opencodeParser.js";

describe("openCodePartialError", () => {
  it("returns null when both sources produced data", () => {
    expect(openCodePartialError(true, true, [])).toBeNull();
  });

  it("describes the failed disk source", () => {
    const error = openCodePartialError(true, false, [
      { source: "disk", reason: new Error("sqlite down") },
    ]);
    expect(error).toBe("disk: sqlite down");
  });

  it("describes the failed usage source", () => {
    const error = openCodePartialError(false, true, [
      { source: "usage-api", reason: new Error("HTTP 429") },
    ]);
    expect(error).toBe("usage-api: HTTP 429");
  });

  it("falls back to a generic description when no reason was captured", () => {
    expect(openCodePartialError(true, false, [])).toBe("disk: no data");
    expect(openCodePartialError(false, true, [])).toBe("usage-api: no data");
  });
});
