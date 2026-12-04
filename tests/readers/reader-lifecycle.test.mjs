import { test } from "node:test";

import { assert, gio, load } from "../helpers/node-harness.mjs";

class MockTokenError extends Error {}

for (const phase of ["auth", "billing", "settings"])
  test(`Grok destruction during ${phase} prevents further requests`, async () => {
    let release;
    const waiting = new Promise((resolve) => {
      release = resolve;
    });
    let requests = 0;
    let clients = 0;
    let destroyed = 0;
    const ReadScope = load("src/helpers/read-scope.ts", "ReadScope", { Gio: gio });
    const K = load("src/readers/grok.ts", "GrokReader", {
      GROK_FIELDS: [],
      ReadScope,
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
      BaseReader: class {
        destroy() {}
        _lastGoodOrError() {
          return {};
        }
      },
      HttpClient: class {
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
      },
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
    const K = load("src/readers/cursor.ts", "CursorReader", {
      CURSOR_FIELDS: [],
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
      BaseReader: class {
        destroy() {}
        _lastGoodOrError() {
          return {};
        }
      },
      HttpClient: class {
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
      },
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

for (const phase of ["auth", "refresh", "quota", "tier"])
  test(`GoogleReader.destroy stops mid-flight ${phase} reads before later requests`, async () => {
    let release;
    const waiting = new Promise((resolve) => {
      release = resolve;
    });
    let requests = 0;
    let clients = 0;
    let destroyed = 0;
    const K = load("src/readers/google.ts", "GoogleReader", {
      GOOGLE_FIELDS: [],
      Gio: {
        _promisify() {},
        Cancellable: class {
          cancelled = false;
          cancel() {
            this.cancelled = true;
          }
          is_cancelled() {
            return this.cancelled;
          }
        },
        File: {
          new_for_path: () => ({
            load_contents_async: async () => {
              if (phase === "auth") await waiting;
              return [
                new TextEncoder().encode(
                  JSON.stringify({
                    refresh_token: "synthetic-refresh",
                    client_id: "synthetic-client",
                    client_secret: "synthetic-secret",
                  }),
                ),
              ];
            },
          }),
        },
      },
      GLib: {
        getenv: () => null,
        get_home_dir: () => "/home/tester",
        build_filenamev: (parts) => parts.join("/"),
      },
      resolveAuthFilePath: (monitor, _home, _envPath, fallback) => monitor.authPath || fallback,
      monitorSource: (monitor) => ({
        stateDir: monitor.stateDir ?? null,
        authPath: monitor.authPath ?? null,
      }),
      BaseReader: class {
        destroy() {}
        _lastGoodOrError() {
          return {};
        }
        _errorResult() {
          return {};
        }
      },
      HttpClient: class {
        constructor() {
          clients++;
        }
        destroy() {
          destroyed++;
        }
        async postForm() {
          requests++;
          if (phase === "refresh") await waiting;
          return { access_token: "synthetic-access" };
        }
        async postJson(url) {
          requests++;
          if (
            (phase === "quota" && url.includes("retrieveUserQuotaSummary")) ||
            (phase === "tier" && url.includes("loadCodeAssist"))
          )
            await waiting;
          return {};
        }
      },
      GOOGLE_OAUTH_TOKEN_URL: "https://oauth2.googleapis.com/token",
      GOOGLE_WINDOW_IDS: ["session", "weekly", "thirdPartySession", "thirdPartyWeekly"],
      expandHomePath: (p) => p,
      resolveGoogleAuthPaths: () => ["/synthetic/oauth_creds.json"],
      parseGoogleAuth: () => ({
        accessToken: null,
        refreshToken: "synthetic-refresh",
        clientId: "synthetic-client",
        clientSecret: "synthetic-secret",
        projectId: "synthetic-proj",
      }),
      parseGoogleTokenResponse: () => "synthetic-access",
      resolveGoogleQuotaEndpoints: () => ["https://cloudcode-pa.googleapis.com"],
      normalizeGoogleQuotaSummary: () => ({
        session: {
          state: "present",
          usage: { usedPercent: 15, reset: { state: "present", at: 1776000000 } },
        },
        weekly: { state: "unreported" },
        thirdPartySession: { state: "unreported" },
        thirdPartyWeekly: { state: "unreported" },
        limitReached: false,
      }),
      normalizeGoogleAvailableModels: () => null,
      hasActiveGoogleUsage: () => true,
      hasPresentGoogleUsage: () => true,
      hasCompleteActiveGoogleUsage: () => true,
      mergeGoogleUsage: (_a, b) => b,
      parseGoogleTier: () => ({
        id: "g1-ultra-tier",
        name: "Google AI Ultra",
        supportsFiveHourWindows: true,
      }),
      FieldStatus: { OK: "ok", UNAVAILABLE: "unavailable", NOT_APPLICABLE: "not_applicable" },
      logWarn() {},
      _: (s) => s,
      TokenError: MockTokenError,
    });
    const reader = new K();
    reader.monitor = {
      id: "test-google",
      provider: "google",
      authPath: "/synthetic/oauth_creds.json",
    };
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
