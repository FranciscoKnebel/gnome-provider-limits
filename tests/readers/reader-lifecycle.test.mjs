import { test } from "node:test";

import { assert, gio, load } from "../helpers/node-harness.mjs";

class MockTokenError extends Error {}

function makeScopedReader(HttpClient, GioStub = gio) {
  const BaseReader = class {
    destroy() {}
    _lastGoodOrError() {
      return {};
    }
    _errorResult() {
      return {};
    }
  };
  const { ScopedReader } = load("src/readers/scoped.ts", {
    Gio: GioStub,
    BaseReader,
    HttpClient,
  });
  return ScopedReader;
}

for (const phase of ["auth", "billing", "settings"])
  test(`Grok destruction during ${phase} prevents further requests`, async () => {
    let release;
    const waiting = new Promise((resolve) => {
      release = resolve;
    });
    let requests = 0;
    let clients = 0;
    let destroyed = 0;
    const HttpClient = class {
      constructor() {
        clients++;
      }
      destroy() {
        destroyed++;
      }
      async getJson(url) {
        requests++;
        if (
          (phase === "billing" && url.includes("billing")) ||
          (phase === "settings" && url.includes("settings"))
        )
          await waiting;
        return {};
      }
    };
    const ScopedReader = makeScopedReader(HttpClient);
    const { GrokReader: K } = load("src/readers/grok.ts", {
      GROK_FIELDS: [],
      ScopedReader,
      Gio: {
        ...gio,
        File: {
          prototype: {},
          new_for_path: () => ({
            load_contents_async: async () => {
              if (phase === "auth") await waiting;
              return [new TextEncoder().encode("synthetic")];
            },
          }),
        },
      },
      GLib: { getenv: () => null, get_home_dir: () => "/synthetic" },
      resolveAuthFilePath: (monitor, _home, _envPath, fallback) => monitor.authPath || fallback,
      resolveGrokAuthPath: (_env, home) => `${home}/.grok/auth.json`,
      monitorSource: (monitor) => ({
        stateDir: monitor.stateDir ?? null,
        authPath: monitor.authPath ?? null,
      }),
      parseGrokAuth: () => ({ token: "synthetic" }),
      normalizeGrokUsagePayload: () => ({ usedPercent: 1 }),
      logWarn() {},
      _: (s) => s,
      TokenError: MockTokenError,
    });
    const reader = new K();
    reader.monitor = { id: "test-grok", provider: "grok", authPath: "" };
    const pending = reader.read();
    const settled = Promise.allSettled([pending]);
    await new Promise((resolve) => setImmediate(resolve));
    const before = requests;
    reader.destroy();
    release();
    await settled;
    assert.equal(requests, before);
    assert.equal(reader._http, null);
    assert.equal(clients, phase === "auth" ? 0 : 1);
    assert.equal(destroyed, clients);
    await assert.rejects(reader.read());
  });

for (const phase of ["auth", "exchange", "usage", "plan"])
  test(`Cursor destruction during ${phase} prevents further requests`, async () => {
    let release;
    const waiting = new Promise((resolve) => {
      release = resolve;
    });
    let requests = 0;
    let clients = 0;
    let destroyed = 0;
    const HttpClient = class {
      constructor() {
        clients++;
      }
      destroy() {
        destroyed++;
      }
      async postJson(url) {
        requests++;
        if (
          (phase === "exchange" && url.includes("exchange_user_api_key")) ||
          (phase === "usage" && url.includes("GetCurrentPeriodUsage")) ||
          (phase === "plan" && url.includes("GetPlanInfo"))
        )
          await waiting;
        return { accessToken: "synthetic-token" };
      }
    };
    const ScopedReader = makeScopedReader(HttpClient);
    const { CursorReader: K } = load("src/readers/cursor.ts", {
      CURSOR_FIELDS: [],
      ScopedReader,
      Gio: {
        ...gio,
        File: {
          prototype: {},
          new_for_path: () => ({
            load_contents_async: async () => {
              if (phase === "auth") await waiting;
              return [new TextEncoder().encode("synthetic")];
            },
          }),
        },
      },
      GLib: { getenv: () => null, get_home_dir: () => "/synthetic" },
      resolveAuthFilePath: (monitor, _home, _envPath, fallback) => monitor.authPath || fallback,
      monitorSource: (monitor) => ({
        stateDir: monitor.stateDir ?? null,
        authPath: monitor.authPath ?? null,
      }),
      CURSOR_BACKEND_URL: "https://api2.cursor.sh",
      expandHomePath: (p) => p,
      resolveCursorAuthPaths: () => ["/synthetic/auth.json"],
      parseCursorAuth: () => ({ accessToken: null, apiKey: "synthetic-key" }),
      parseCursorAuthFile: () => ({
        auth: { accessToken: null, apiKey: "synthetic-key" },
        storedInOsKeyring: false,
      }),
      parseCursorEnvAuth: () => null,
      readCursorKeyringCredential: async () => null,
      parseCursorExchangeResponse: () => "synthetic-token",
      normalizeCursorUsagePayload: () => ({ usedPercentCredits: 10 }),
      parseCursorPlanInfo: () => ({ planName: "Pro", resetAt: null }),
      FieldStatus: { OK: "ok", UNAVAILABLE: "unavailable", NOT_APPLICABLE: "not_applicable" },
      logWarn() {},
      _: (s) => s,
      TokenError: MockTokenError,
    });
    const reader = new K();
    reader.monitor = { id: "test-cursor", provider: "cursor", authPath: "/synthetic/auth.json" };
    const pending = reader.read();
    const settled = Promise.allSettled([pending]);
    await new Promise((resolve) => setImmediate(resolve));
    const before = requests;
    reader.destroy();
    release();
    await settled;
    assert.equal(requests, before);
    assert.equal(reader._http, null);
    assert.equal(clients, phase === "auth" ? 0 : 1);
    assert.equal(destroyed, clients);
    await assert.rejects(reader.read());
  });
