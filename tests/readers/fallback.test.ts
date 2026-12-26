import {
  CLI_PROBE_BACKOFF_MS,
  isCredentialExpired,
  nextCliFailureAt,
  shouldProbeCli,
} from "../../src/readers/claudeProbe.js";
import {
  type CodexRateLimitsPayload,
  mergeResetCredits,
  normalizeCodexResetCredits,
} from "../../src/readers/codexParser.js";
import { openCodePartialError } from "../../src/readers/opencodeParser.js";

describe("shouldProbeCli", () => {
  const now = 1_000_000;

  it("probes when there is no recorded failure", () => {
    expect(shouldProbeCli({ now, lastFailureAt: null, force: false })).toBeTrue();
  });

  it("skips while the backoff window is open", () => {
    for (const elapsed of [1000, 2000]) {
      expect(shouldProbeCli({ now, lastFailureAt: now - elapsed, force: false })).toBeFalse();
    }
  });

  it("probes again once the backoff has elapsed", () => {
    expect(
      shouldProbeCli({
        now,
        lastFailureAt: now - CLI_PROBE_BACKOFF_MS,
        force: false,
      }),
    ).toBeTrue();
  });

  it("force bypasses the backoff", () => {
    expect(shouldProbeCli({ now, lastFailureAt: now - 1, force: true })).toBeTrue();
  });

  it("honors a custom backoff", () => {
    expect(
      shouldProbeCli({ now, lastFailureAt: now - 1000, force: false, backoffMs: 500 }),
    ).toBeTrue();
  });
});

describe("nextCliFailureAt", () => {
  const now = 1_000_000;

  it("records the failure timestamp when the probe returns nothing", () => {
    for (const previous of [null, 500]) {
      expect(nextCliFailureAt({ payload: null, cancelled: false, now, previous })).toBe(now);
    }
  });

  it("clears the backoff when the probe succeeds", () => {
    expect(
      nextCliFailureAt({ payload: { five_hour: {} }, cancelled: false, now, previous: 500 }),
    ).toBeNull();
  });

  it("does not poison the backoff when the read was cancelled", () => {
    expect(nextCliFailureAt({ payload: null, cancelled: true, now, previous: 500 })).toBe(500);
    expect(nextCliFailureAt({ payload: null, cancelled: true, now, previous: null })).toBeNull();
  });
});

describe("isCredentialExpired", () => {
  it("is false when no expiry is known", () => {
    expect(isCredentialExpired(null, 1000)).toBeFalse();
  });

  it("is false for a future expiry", () => {
    expect(isCredentialExpired(2000, 1000)).toBeFalse();
  });

  it("is true at and past the expiry instant", () => {
    expect(isCredentialExpired(1000, 1000)).toBeTrue();
    expect(isCredentialExpired(999, 1000)).toBeTrue();
  });
});

describe("mergeResetCredits", () => {
  const payload: CodexRateLimitsPayload = {
    rate_limits: { primary: { used_percent: 10 } },
    plan_type: "plus",
    reset_credits: { available_count: 1 },
  };

  it("returns the payload unchanged when details are missing", () => {
    expect(mergeResetCredits(payload, null)).toBe(payload);
  });

  it("keeps known counts when details omit them, including a reported zero", () => {
    const summary = { available_count: 0, applicable_available_count: 0 };
    for (const raw of [{}, { credits: [] }]) {
      const merged = mergeResetCredits({ reset_credits: summary }, normalizeCodexResetCredits(raw));
      expect(merged.reset_credits?.available_count).toBe(0);
      expect(merged.reset_credits?.applicable_available_count).toBe(0);
    }
  });

  it("accepts an explicit zero from the details endpoint", () => {
    const details = normalizeCodexResetCredits({ available_count: 0 });
    expect(mergeResetCredits(payload, details).reset_credits?.available_count).toBe(0);
  });

  it("merges details over the summary without touching other fields", () => {
    const details = normalizeCodexResetCredits({
      available_count: 2,
      credits: [{ status: "available", expires_at: "2026-01-01T00:00:00Z" }],
    });
    const merged = mergeResetCredits(payload, details);

    expect(merged.plan_type).toBe("plus");
    expect(merged.rate_limits).toBe(payload.rate_limits);
    expect(merged.reset_credits?.available_count).toBe(2);
    expect(merged.reset_credits?.credits).toHaveSize(1);
  });
});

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
