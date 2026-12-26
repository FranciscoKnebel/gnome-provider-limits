import { parseClaudeCredentials } from "../../src/readers/claudeProbe.js";

describe("parseClaudeCredentials", () => {
  it("reads nested token and expiry from the same object", () => {
    expect(
      parseClaudeCredentials({
        expiresAt: 1,
        claudeAiOauth: { accessToken: "synthetic", expiresAt: 4070908800000 },
      }),
    ).toEqual({ token: "synthetic", expiresAtMs: 4070908800000 });
  });

  it("intentionally supports legacy top-level tokens", () => {
    for (const key of ["access_token", "token"]) {
      expect(parseClaudeCredentials({ [key]: "synthetic", expires_at: 4070908800 })).toEqual({
        token: "synthetic",
        expiresAtMs: 4070908800000,
      });
      expect(parseClaudeCredentials({ [key]: "synthetic" })).toEqual({
        token: "synthetic",
        expiresAtMs: null,
      });
    }
  });

  it("normalizes top-level expiries and rejects malformed values", () => {
    for (const expiresAt of [1_700_000_000_000, "2023-11-14T22:13:20.000Z"]) {
      expect(parseClaudeCredentials({ token: "synthetic", expiresAt })?.expiresAtMs).toBe(
        1_700_000_000_000,
      );
    }
    for (const expiresAt of ["not-a-date", -5]) {
      expect(parseClaudeCredentials({ token: "synthetic", expiresAt })).toBeNull();
    }
    expect(parseClaudeCredentials(null)).toBeNull();
  });

  it("does not fall back from malformed nested credentials to a different token", () => {
    for (const nested of [
      null,
      [],
      "bad",
      {},
      { accessToken: " " },
      { accessToken: "synthetic", expiresAt: "bad" },
    ]) {
      expect(parseClaudeCredentials({ token: "legacy", claudeAiOauth: nested })).toBeNull();
    }
  });
});
