import { AttemptLimiter } from "../../src/server/attempt-limiter.js";

describe("Remote API attempt limiter", () => {
  const ipv4 = "192.0.2.11";
  const ipv6 = "2001:db8::11";

  it("keeps fixed sixty-second windows per IPv4 or IPv6 peer", () => {
    const limiter = new AttemptLimiter(2);
    limiter.record(ipv4, 1_000);
    expect(limiter.retryAfter(ipv4, 2_000)).toBeNull();
    limiter.record(ipv4, 2_000);
    expect(limiter.retryAfter(ipv4, 2_000)).toBe(59);
    expect(limiter.retryAfter(ipv4, 60_999)).toBe(1);
    expect(limiter.retryAfter(ipv6, 2_000)).toBeNull();
    expect(limiter.retryAfter(ipv4, 61_000)).toBeNull();
    limiter.record(ipv4, 61_000);
    expect(limiter.retryAfter(ipv4, 61_001)).toBeNull();
  });

  it("evicts the oldest tracked address and keeps the remaining limits", () => {
    const limiter = new AttemptLimiter(1, 2);
    limiter.record(ipv4, 0);
    limiter.record(ipv6, 1);
    limiter.retryAfter(ipv4, 2);
    limiter.record("192.0.2.12", 3);
    expect(limiter.retryAfter(ipv4, 3)).toBeNull();
    expect(limiter.retryAfter(ipv6, 3)).toBe(60);
    limiter.clear(ipv6);
    expect(limiter.retryAfter(ipv6, 4)).toBeNull();
  });
});
