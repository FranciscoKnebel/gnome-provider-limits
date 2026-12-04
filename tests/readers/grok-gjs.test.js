import Gio from "gi://Gio";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

function mockAuth(token = "test-token", expires_at = "2099-01-01T00:00:00Z") {
  Gio.File.prototype.load_contents_async = async function () {
    assertEqual(this.get_path(), "/mock/auth.json");
    return [
      new TextEncoder().encode(
        JSON.stringify({ "https://auth.x.ai::test": { key: token, expires_at } }),
      ),
    ];
  };
}

export async function run() {
  const { GrokReader } = await import("../../dist/readers/grok.js");
  const { TokenError, RateLimitError, NetworkError } = await import("../../dist/helpers/http.js");
  const results = [];
  const originalLoad = Gio.File.prototype.load_contents_async;
  try {
    Gio.File.prototype.load_contents_async = async function () {
      return [
        new TextEncoder().encode(
          JSON.stringify({
            "https://auth.x.ai::test": {
              key: "test-session",
              expires_at: "2099-01-01T00:00:00Z",
              user_id: "test-user",
            },
          }),
        ),
      ];
    };
    const reader = new GrokReader(monitorFor("grok", { authPath: "/mock/grok-auth.json" }));
    reader._http = {
      async getJson(url, options) {
        assertEqual(options.headers.Authorization, "Bearer test-session");
        assertEqual(options.headers["x-xai-token-auth"], "xai-grok-cli");
        assertEqual(options.headers["x-userid"], "test-user");
        if (url.endsWith("/settings")) return { subscription_tier_display: "SuperGrok Heavy" };
        assertEqual(url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
        return {
          config: {
            creditUsagePercent: 25,
            currentPeriod: { end: "2099-01-01T00:00:00Z" },
            prepaidBalance: { val: 500 },
            isUnifiedBillingUser: true,
          },
        };
      },
      destroy() {},
    };
    const result = await reader.read();
    const value = (name) => result.fields.find((field) => field.name === name)?.value;
    assertEqual(result.status, "ok");
    assertEqual(value("used_percent_credits"), 25);
    assertEqual(value("remaining_percent_credits"), 75);
    assertEqual(value("prepaid_balance"), 5);
    assertEqual(value("plan_type"), "SuperGrok Heavy");
    reader.destroy();
    results.push({ name: "GrokReader reads subscription credits with local login", passed: true });
  } catch (error) {
    results.push({
      name: "GrokReader reads subscription credits with local login",
      passed: false,
      error: String(error),
    });
  } finally {
    Gio.File.prototype.load_contents_async = originalLoad;
  }

  const test = async (name, body) => {
    try {
      await body();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      Gio.File.prototype.load_contents_async = originalLoad;
    }
  };
  const newReader = (getJson) => {
    const reader = new GrokReader(monitorFor("grok", { authPath: "/mock/auth.json" }));
    reader._http = { getJson, destroy() {} };
    return reader;
  };

  await test("GrokReader reads weekly credits for a Team login", async () => {
    Gio.File.prototype.load_contents_async = async () => [
      new TextEncoder().encode(
        JSON.stringify({
          "https://auth.x.ai::test": {
            key: "team-session",
            principal_type: "Team",
          },
        }),
      ),
    ];
    const resetAt = "2026-10-28T21:40:44.216+00:00";
    const reader = newReader(async (url, options) => {
      assertEqual(options.headers.Authorization, "Bearer team-session");
      if (url.endsWith("/settings")) return { subscription_tier_display: "SuperGrok" };
      assertEqual(url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
      return {
        config: {
          creditUsagePercent: 54,
          currentPeriod: { end: resetAt },
          isUnifiedBillingUser: true,
        },
      };
    });
    const result = await reader.read();
    const value = (name) => result.fields.find((field) => field.name === name)?.value;
    assertEqual(result.status, "partial");
    assertEqual(value("used_percent_credits"), 54);
    assertEqual(value("reset_at_credits"), Date.parse(resetAt) / 1000);
    reader.destroy();
  });

  await test("GrokReader never contacts the provider with expired credentials", async () => {
    mockAuth("expired", "2020-01-01T00:00:00Z");
    let requests = 0;
    const reader = newReader(async () => {
      requests++;
      return {};
    });
    assertEqual((await reader.read()).status, "error");
    assertEqual(requests, 0);
    reader.destroy();
  });

  await test("GrokReader handles missing auth files without exposing file errors", async () => {
    Gio.File.prototype.load_contents_async = async () => {
      throw new Error("private-path-and-token");
    };
    let requests = 0;
    const reader = newReader(async () => {
      requests++;
      return {};
    });
    const result = await reader.read();
    assertEqual(result.status, "error");
    assertEqual(result.lastError.includes("private-path"), false);
    assertEqual(requests, 0);
    reader.destroy();
  });

  await test("GrokReader keeps wallet-only usage unknown when optional settings fail", async () => {
    mockAuth();
    const reader = newReader(async (url) => {
      if (url.endsWith("/settings")) throw new Error("private upstream details");
      return { config: { prepaidBalance: { val: 500 } } };
    });
    const result = await reader.read();
    assertEqual(result.status, "partial");
    assertEqual(
      result.fields.find((field) => field.name === "used_percent_credits").status,
      "unavailable",
    );
    assertEqual(
      result.fields.find((field) => field.name === "remaining_percent_credits").value,
      null,
    );
    assertEqual(result.fields.find((field) => field.name === "prepaid_balance").value, 5);
    reader.destroy();
  });

  await test("GrokReader rejects empty usage instead of succeeding on source metadata", async () => {
    mockAuth();
    let requests = 0;
    const reader = newReader(async () => {
      requests++;
      return { config: {} };
    });
    assertEqual((await reader.read()).status, "error");
    assertEqual(requests, 1);
    reader.destroy();
  });

  await test("GrokReader sanitizes authentication, rate-limit and network failures", async () => {
    mockAuth();
    for (const error of [
      new TokenError("private-token"),
      new RateLimitError("private-token"),
      new NetworkError("private-token"),
    ]) {
      const reader = newReader(async () => {
        throw error;
      });
      const result = await reader.read();
      assertEqual(result.status, "error");
      assertEqual(result.lastError.includes("private-token"), false);
      reader.destroy();
    }
  });

  await test("GrokReader serves recent last-known-good across transient billing failures", async () => {
    mockAuth();
    let call = 0;
    const reader = newReader(async (url) => {
      if (url.endsWith("/settings")) return { subscription_tier_display: "SuperGrok" };
      call++;
      if (call === 1) {
        return {
          config: {
            creditUsagePercent: 25,
            currentPeriod: { end: "2099-01-01T00:00:00Z" },
            prepaidBalance: { val: 500 },
            isUnifiedBillingUser: true,
          },
        };
      }
      throw new TokenError("private-token");
    });
    const ok = await reader.read();
    assertEqual(ok.status, "ok");
    assertEqual(ok.fields.find((field) => field.name === "used_percent_credits").value, 25);
    const degraded = await reader.read();
    assertEqual(degraded.status, "partial");
    assertEqual(degraded.lastError.includes("private-token"), false);
    assertEqual(degraded.fields.find((field) => field.name === "used_percent_credits").value, 25);
    assertEqual(degraded.pathsTried.includes("last-known-good"), true);
    reader.destroy();
  });

  await test("GrokReader reads fresh login data each refresh and releases its HTTP client", async () => {
    const tokens = [];
    const reader = newReader(async (url, options) => {
      tokens.push(options.headers.Authorization);
      return url.endsWith("/settings") ? {} : { config: { creditUsagePercent: 0 } };
    });
    mockAuth("first");
    await reader.read();
    mockAuth("second");
    await reader.read();
    assertEqual(tokens.join(","), "Bearer first,Bearer first,Bearer second,Bearer second");
    let destroyed = false;
    reader._http.destroy = () => {
      destroyed = true;
    };
    reader.destroy();
    assertEqual(destroyed, true);
    assertEqual(reader._http, null);
  });

  await test("GrokReader cancels overlapping reads and sets noRedirect on requests", async () => {
    const seenOptions = [];
    let resolveFirst;
    let markFirstStarted;
    const firstBillingStarted = new Promise((resolve) => {
      markFirstStarted = resolve;
    });
    let calls = 0;
    const reader = newReader((url, options) => {
      seenOptions.push({ url, noRedirect: options.noRedirect, cancellable: options.cancellable });
      calls++;
      if (calls === 1) {
        markFirstStarted();
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(
        url.endsWith("/settings")
          ? { subscription_tier_display: "SuperGrok" }
          : {
              config: {
                creditUsagePercent: 42,
                currentPeriod: { end: "2026-06-01T00:00:00Z" },
                prepaidBalance: { val: 500 },
                isUnifiedBillingUser: true,
              },
            },
      );
    });
    mockAuth("token-1");
    const firstRead = reader.read();
    await firstBillingStarted;
    const secondRead = reader.read();
    const second = await secondRead;
    assertEqual(second.status, "ok");
    assertEqual(
      seenOptions[0].cancellable.is_cancelled(),
      true,
      "first read cancellable cancelled",
    );
    assertEqual(seenOptions[0].noRedirect, true, "billing request sets noRedirect");
    assertEqual(seenOptions[1].noRedirect, true, "second billing request sets noRedirect");
    resolveFirst({ config: { creditUsagePercent: 99 } });
    const first = await firstRead;
    assertEqual(first.status, "error");
    assertEqual(first.lastError, "Grok: read cancelled.");
    reader.destroy();
  });
  return results;
}
