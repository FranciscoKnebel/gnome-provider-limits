import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { assert, load } from "../helpers/node-harness.mjs";

async function checkDestruction(provider, phase, { authPath, grokHome, expectedPath }) {
  const { promise, resolve } = Promise.withResolvers();
  const grok = provider === "grok";
  const auth = grok
    ? { "https://accounts.x.ai/sign-in": { key: "synthetic" } }
    : { apiKey: "synthetic" };
  let entered = false;
  let openedPath;
  let requests = 0;
  let clients = 0;
  let destroyed = 0;

  async function pauseAt(stage) {
    if (stage !== phase) return;
    entered = true;
    await promise;
  }

  const readers = load(`src/readers/${provider}.ts`, {
    Gio: {
      File: {
        prototype: {},
        new_for_path: (path) => ({
          async load_contents_async() {
            openedPath = path;
            await pauseAt("auth");
            return [new TextEncoder().encode(JSON.stringify(auth))];
          },
        }),
      },
    },
    GLib: {
      getenv: (key) => (key === "GROK_HOME" ? grokHome : null),
      get_home_dir: () => "/synthetic",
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
        if (url.includes("/billing")) await pauseAt("billing");
        if (url.endsWith("/settings")) await pauseAt("settings");
        return { config: { creditUsagePercent: 1 } };
      }
      async postJson(url) {
        requests++;
        if (url.endsWith("/exchange_user_api_key")) await pauseAt("exchange");
        if (url.endsWith("/GetCurrentPeriodUsage")) await pauseAt("usage");
        if (url.endsWith("/GetPlanInfo")) await pauseAt("plan");
        return { accessToken: "synthetic", planUsage: { totalPercentUsed: 10 } };
      }
    },
  });
  const Reader = grok ? readers.GrokReader : readers.CursorReader;
  const reader = new Reader({ provider, authPath, stateDir: "" });
  const pending = reader.read();
  await setImmediate();
  const before = requests;
  reader.destroy();
  resolve();
  assert.equal(openedPath, expectedPath);
  assert.ok(entered, `expected to reach ${phase} before destruction`);
  await assert.rejects(pending, /Reader destroyed/);
  assert.equal(requests, before);
  assert.equal(reader._http, null);
  assert.equal(clients, phase === "auth" ? 0 : 1);
  assert.equal(destroyed, clients);
  await assert.rejects(reader.read(), /Reader destroyed/);
}

for (const [phase, authPath, grokHome, expectedPath] of [
  ["auth", "~/custom.json", "~/env", "/synthetic/custom.json"],
  ["billing", "", "~/env", "/synthetic/env/auth.json"],
  ["settings", "", null, "/synthetic/.grok/auth.json"],
]) {
  test(`Grok destruction during ${phase} prevents further requests`, () =>
    checkDestruction("grok", phase, { authPath, grokHome, expectedPath }));
}

for (const phase of ["auth", "exchange", "usage", "plan"]) {
  test(`Cursor destruction during ${phase} prevents further requests`, () =>
    checkDestruction("cursor", phase, {
      authPath: "/synthetic/auth.json",
      expectedPath: "/synthetic/auth.json",
    }));
}
