import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { assert, load } from "../helpers/node-harness.mjs";

const { LAST_GOOD_MAX_AGE_MS } = load("src/readers/base.ts");

// The empty OAuth responses and 7% fallbacks are contract-derived examples.
const diskRows = [
  {
    feedback_log_body: JSON.stringify({
      type: "codex.rate_limits",
      rate_limits: { primary: { used_percent: 7 } },
    }),
  },
];

function setup(t, provider) {
  const codex = provider === "codex";
  const credentials = codex ? { tokens: { access_token: "synthetic" } } : { token: "synthetic" };
  const io = {
    now: 1_800_000_000_000,
    usage: codex ? { rate_limit: {} } : {},
    credits: null,
    fallback: codex ? diskRows : "Current session\n7% used",
  };
  t.mock.method(Date, "now", () => io.now);
  const readFallback = async () => io.fallback;
  const mocks = {
    GLib: {
      get_home_dir: () => "/synthetic",
      getenv: () => null,
      build_filenamev: (parts) => parts.join("/"),
      Dir: { make_tmp: () => "/synthetic/probe" },
      rmdir() {},
    },
    Gio: {
      FileQueryInfoFlags: { NOFOLLOW_SYMLINKS: 1 },
      File: {
        prototype: {},
        new_for_path: () => ({
          load_contents_async: async () => [new TextEncoder().encode(JSON.stringify(credentials))],
          enumerate_children: () => ({ next_file: () => null, close() {} }),
        }),
      },
    },
    HttpClient: class {
      async getJson(url) {
        return url.endsWith("/usage") ? io.usage : io.credits;
      }
      destroy() {}
    },
    querySqlite: readFallback,
    runSubprocess: async () => ({ stdout: (await readFallback()) ?? "" }),
  };
  const Reader = codex
    ? load("src/readers/codex.ts", mocks).CodexReader
    : load("src/readers/claude.ts", mocks).ClaudeReader;
  const reader = new Reader({ provider, authPath: "", stateDir: "", cliPath: "" });
  t.after(() => reader.destroy());
  return { reader, io };
}

for (const { provider, path, field, prior } of [
  { provider: "codex", path: "disk", field: "used_percent_primary", prior: 4 },
  { provider: "claude", path: "cli-pty", field: "used_percent_session", prior: 25 },
]) {
  const usage = (result) => result.fields.find((f) => f.name === field)?.value;

  for (const response of ["empty", "null"]) {
    test(`${provider} tries ${path} when the OAuth response is ${response}`, async (t) => {
      const { reader, io } = setup(t, provider);
      if (response === "null") io.usage = null;
      const result = await reader.read();
      assert.deepEqual(result.pathsTried, ["oauth-api", path]);
      assert.equal(result.status, "partial");
      assert.equal(result.fromCache, false);
      assert.equal(usage(result), 7);
    });
  }

  test(`${provider} cancels a pending OAuth read before trying ${path}`, async (t) => {
    const { reader, io } = setup(t, provider);
    const empty = io.usage;
    const delayed = Promise.withResolvers();
    io.usage = delayed.promise;
    const pending = reader.read();
    await setImmediate();
    io.usage = empty;
    const newer = await reader.read();
    assert.equal(usage(newer), 7);
    delayed.resolve(empty);
    const cancelled = await pending;
    assert.equal(cancelled.status, "error");
    assert.equal(cancelled.fromCache, false);
    assert.match(cancelled.lastError, /read cancelled/);
    assert.deepEqual(cancelled.pathsTried, ["oauth-api"]);
  });

  test(`${provider} reports an error if all paths fail without Last-Known-Good`, async (t) => {
    const { reader, io } = setup(t, provider);
    io.fallback = null;
    const failed = await reader.read();
    assert.equal(failed.status, "error");
    assert.equal(failed.fromCache, false);
    assert.deepEqual(failed.fields, []);
    assert.deepEqual(failed.pathsTried, ["oauth-api", path]);
    assert.match(failed.lastError, /no usable fields/);

    io.usage = null;
    const missing = await reader.read({ force: true });
    assert.equal(missing.status, "error");
    assert.match(missing.lastError, /all paths failed/);
  });

  test(`${provider} prefers fresh ${path} data and preserves its Last Updated on total failure`, async (t) => {
    const { reader, io } = setup(t, provider);
    const empty = io.usage;
    const fixture = new URL(`../fixtures/${provider}-oauth-usage.json`, import.meta.url);
    io.usage = JSON.parse(readFileSync(fixture, "utf8"));
    const first = await reader.read();
    assert.deepEqual(first.pathsTried, ["oauth-api"]);
    assert.equal(usage(first), prior);

    io.now += 10_000;
    io.usage = empty;
    const fresh = await reader.read();
    assert.deepEqual(fresh.pathsTried, ["oauth-api", path]);
    assert.equal(fresh.status, "partial");
    assert.equal(fresh.fromCache, false);
    assert.equal(usage(fresh), 7);
    assert.equal(fresh.lastUpdated, io.now);

    io.now += LAST_GOOD_MAX_AGE_MS - 1;
    io.fallback = null;
    const stale = await reader.read();
    assert.equal(stale.provider, provider);
    assert.deepEqual(stale.pathsTried, ["oauth-api", path, "last-known-good"]);
    assert.equal(stale.status, "partial");
    assert.equal(stale.fromCache, true);
    assert.equal(stale.lastUpdated, fresh.lastUpdated);
    assert.deepEqual(stale.fields, fresh.fields);
    assert.match(stale.lastError, /no usable fields/);

    io.now += 2;
    const expired = await reader.read({ force: true });
    assert.equal(expired.status, "error");
    assert.equal(expired.fromCache, false);
    assert.deepEqual(expired.fields, []);
  });
}

test("Codex keeps a partial OAuth reading with only a zero Reset Credit count", async (t) => {
  const { reader, io } = setup(t, "codex");
  io.credits = { available_count: 0 };
  const result = await reader.read();
  assert.deepEqual(result.pathsTried, ["oauth-api"]);
  assert.equal(result.status, "partial");
  assert.equal(result.fromCache, false);
  assert.equal(result.fields.find((f) => f.name === "reset_credits_available")?.value, 0);
});

test("Claude keeps a partial OAuth reading with only disabled extra usage", async (t) => {
  const { reader, io } = setup(t, "claude");
  io.usage = { extra_usage: { is_enabled: false } };
  const result = await reader.read();
  assert.deepEqual(result.pathsTried, ["oauth-api"]);
  assert.equal(result.status, "partial");
  assert.equal(result.fromCache, false);
  assert.equal(result.fields.find((f) => f.name === "has_extra_usage_enabled")?.value, false);
});

test("Claude Force Refresh bypasses CLI backoff and a successful probe clears it", async (t) => {
  const { reader, io } = setup(t, "claude");
  const output = io.fallback;
  io.fallback = null;
  assert.deepEqual((await reader.read()).pathsTried, ["oauth-api", "cli-pty"]);
  io.fallback = output;
  assert.deepEqual((await reader.read()).pathsTried, ["oauth-api"]);
  const forced = await reader.read({ force: true });
  assert.deepEqual(forced.pathsTried, ["oauth-api", "cli-pty"]);
  assert.equal(forced.fromCache, false);
  assert.deepEqual((await reader.read()).pathsTried, ["oauth-api", "cli-pty"]);
});

test("Claude keeps CLI backoff when a cancelled Force Refresh returns late", async (t) => {
  const { reader, io } = setup(t, "claude");
  const output = io.fallback;
  io.fallback = null;
  assert.equal((await reader.read()).status, "error");

  const delayed = Promise.withResolvers();
  io.fallback = delayed.promise;
  const forced = reader.read({ force: true });
  await setImmediate();
  io.usage = { five_hour: { utilization: 10 } };
  const newer = await reader.read();
  delayed.resolve(output);
  const cancelled = await forced;
  assert.deepEqual(cancelled.pathsTried, ["oauth-api", "cli-pty"]);
  assert.equal(cancelled.lastError, "Claude: read cancelled.");

  io.usage = {};
  io.fallback = output;
  const skipped = await reader.read();
  assert.deepEqual(skipped.pathsTried, ["oauth-api", "last-known-good"]);
  assert.deepEqual(skipped.fields, newer.fields);
});
