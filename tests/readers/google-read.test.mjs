import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { assert, load, timers } from "../helpers/node-harness.mjs";

const usageJson = readFileSync(
  new URL("../fixtures/google-agy-usage.json", import.meta.url),
  "utf8",
);
const home = "/home/tester";
const defaultExecutable = "/opt/bin/agy";

class CliError extends Error {
  constructor(stderr, exitCode = 1) {
    super("Subprocess exited");
    this.stderr = stderr;
    this.exitCode = exitCode;
  }
}

class Timeout extends Error {}

function unexpectedHttpClient() {
  assert.fail("Google usage must not create an HTTP client");
}

function setup({
  find = (program) => (program === "agy" ? defaultExecutable : program),
  link = () => null,
  identify = (program) => program,
  version = () => null,
  beforeResolve,
  gettext,
  run = () => ({ stdout: usageJson }),
  config,
} = {}) {
  const calls = [];
  const searches = [];
  const clockTimers = timers();
  let time = 0;
  const { GoogleQuotaSources, GoogleReader } = load("src/readers/google.ts", {
    GLib: {
      ...clockTimers,
      get_home_dir: () => home,
      get_monotonic_time: () => time,
    },
    HttpClient: unexpectedHttpClient,
    ...(gettext ? { gettext } : {}),
    SubprocessError: CliError,
    SubprocessTimeoutError: Timeout,
    async resolveGoogleExecutable(program, fallback, deadline, cancellable) {
      await beforeResolve?.(program);
      if (time >= deadline || cancellable.is_cancelled()) return null;
      searches.push(program);
      let found = find(program);
      if (!found && fallback) {
        searches.push(fallback);
        found = find(fallback);
      }
      if (!found) return null;
      const path = link(found) ?? found;
      const file = identify(path);
      if (!file) throw new Error("Executable metadata unavailable");
      return { path, identity: JSON.stringify([path, file, version(path)]) };
    },
    async runSubprocess(args, options) {
      calls.push({ args, options });
      return run(options, args);
    },
  });
  const sources = new GoogleQuotaSources();
  const createReader = (overrides) =>
    new GoogleReader(
      {
        id: "google",
        provider: "google",
        cliPath: "",
        authPath: "/unused/google-oauth.json",
        ...overrides,
      },
      sources,
    );
  return {
    reader: createReader(config),
    createReader,
    sources,
    calls,
    searches,
    clockTimers,
    setTime: (next) => (time = next),
  };
}

test("Google checks PATH and the local install directory without using legacy credential paths", async () => {
  const localAgy = `${home}/.local/bin/agy`;
  const { reader, searches, calls } = setup({
    find: (program) => (program === localAgy ? program : null),
  });
  const result = await reader.read();

  assert.deepEqual(searches, ["agy", localAgy, localAgy, localAgy]);
  assert.deepEqual(calls[0].args, [localAgy, "--log-file", "/dev/null", "usage", "--json"]);
  assert.equal(calls[0].options.cwd, home);
  assert.equal(calls[0].options.env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
  assert.equal(calls[0].options.timeoutSeconds, 30);
  assert.equal(result.fields.find(({ name }) => name === "usage_source")?.value, "agy usage");
  assert.equal(result.fields.find(({ name }) => name === "used_percent_session")?.value, 100);
  assert.equal(result.lastError, "Google: some quota fields are unavailable.");
});

test("Google honors the configured executable and does not fall back when it is unavailable", async () => {
  const expectedPath = `${home}/test bin/agy`;
  const explicit = setup({ config: { cliPath: " ~/test bin/agy " } });
  await explicit.reader.read();
  assert.deepEqual(explicit.searches, [expectedPath, expectedPath, expectedPath]);
  assert.deepEqual(explicit.calls[0].args, [
    expectedPath,
    "--log-file",
    "/dev/null",
    "usage",
    "--json",
  ]);

  const missing = setup({ find: () => null, config: { cliPath: expectedPath } });
  assert.match((await missing.reader.read()).lastError, /install version 1\.5\.22/i);
  assert.deepEqual(missing.searches, [expectedPath]);
  assert.equal(missing.calls.length, 0);
});

test("Google reuses recent readings for five minutes and honors manual refresh", async () => {
  const { reader, calls, setTime } = setup();
  const first = await reader.read();
  setTime(5 * 60 * 1_000_000 - 1);
  assert.deepEqual(await reader.read(), first);
  assert.equal(calls.length, 1);

  setTime(5 * 60 * 1_000_000);
  await reader.read();
  assert.equal(calls.length, 2);
  await reader.read({ force: true });
  assert.equal(calls.length, 3);
});

test("concurrent refreshes share a CLI process and destruction cancels it", async () => {
  let release;
  const { reader, calls } = setup({
    run: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const first = reader.read();
  const second = reader.read();
  await setImmediate();
  assert.equal(calls.length, 1);

  const settled = Promise.allSettled([first, second]);
  reader.destroy();
  await Promise.resolve();
  assert.equal(calls[0].options.cancellable.is_cancelled(), true);
  release({ stdout: usageJson });
  for (const outcome of await settled) {
    assert.equal(outcome.status, "rejected");
    assert.match(outcome.reason.message, /destroyed/);
  }
  await assert.rejects(reader.read(), /destroyed/);
  assert.equal(calls.length, 1);
});

test("manual Refresh replaces a background quota probe that may represent the previous sign-in", async () => {
  let finishBackground;
  let started = 0;
  const { reader, calls } = setup({
    run: () => {
      started++;
      if (started === 1) {
        return new Promise((resolve) => {
          finishBackground = resolve;
        });
      }
      return {
        stdout: usageJson.replace('"remaining_fraction": 0,', '"remaining_fraction": 0.5,'),
      };
    },
  });
  const background = reader.read();
  await setImmediate();
  const manual = reader.read({ force: true });
  await setImmediate();
  assert.equal(calls[0].options.cancellable.is_cancelled(), true);
  assert.equal(calls.length, 1);

  finishBackground({ stdout: usageJson });
  assert.equal((await background).fields.length, 0);
  assert.equal(
    (await manual).fields.find(({ name }) => name === "used_percent_session")?.value,
    50,
  );
  assert.equal(calls.length, 2);
  reader.destroy();
});

test("two Monitors share a quota probe and cooldown for executable aliases", async () => {
  const executable = "/opt/bin/agy";
  const alias = "/opt/link/agy";
  let release;
  const { reader, createReader, calls } = setup({
    find: (program) => (program === "agy" ? executable : program),
    link: (program) => (program === alias ? executable : null),
    run: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const secondReader = createReader({ id: "google-other", cliPath: alias });
  const first = reader.read({ force: true });
  const second = secondReader.read({ force: true });
  await setImmediate();
  assert.equal(calls.length, 1);
  const both = Promise.allSettled([first, second]);

  reader.destroy();
  assert.equal(calls[0].options.cancellable.is_cancelled(), false);
  release({ stdout: usageJson });
  const [detached, current] = await both;
  assert.equal(detached.status, "rejected");
  assert.equal(current.status, "fulfilled");
  assert.deepEqual(await secondReader.read(), current.value);
  assert.equal(calls.length, 1);
  secondReader.destroy();
});

test("a slow alias shares a quota probe that already completed within the same Force Refresh", async () => {
  const alias = "/opt/link/agy";
  let resumeLookup;
  const { reader, createReader, calls, setTime } = setup({
    link: (path) => (path === alias ? defaultExecutable : null),
    beforeResolve: (path) =>
      path === alias
        ? new Promise((resolve) => {
            resumeLookup = resolve;
          })
        : undefined,
  });
  const other = createReader({ id: "slow-alias", cliPath: alias });
  const options = { force: true, refreshCycle: {} };
  const delayed = other.read(options);
  const fast = reader.read(options);
  setTime(1000);
  const result = await fast;
  resumeLookup();
  assert.deepEqual(await delayed, result);
  assert.equal(calls.length, 1);
  await reader.read({ force: true });
  assert.equal(calls.length, 2);
  reader.destroy();
  other.destroy();
});

test("one Refresh shares a quota reading when a slow alias resolves after cooldown", async () => {
  const alias = "/opt/link/agy";
  let resumeLookup;
  let stdout = usageJson;
  const { reader, createReader, calls, setTime } = setup({
    link: (path) => (path === alias ? defaultExecutable : null),
    beforeResolve: (path) =>
      path === alias
        ? new Promise((resolve) => {
            resumeLookup = resolve;
          })
        : undefined,
    run: () => ({ stdout }),
  });
  const previous = await reader.read();
  const other = createReader({ id: "slow-alias", cliPath: alias });
  const options = { refreshCycle: {} };
  setTime(299_990_000);
  const delayed = other.read(options);
  assert.deepEqual(await reader.read(options), previous);

  setTime(300_010_000);
  stdout = usageJson.replace('"remaining_fraction": 0,', '"remaining_fraction": 0.5,');
  resumeLookup();
  assert.deepEqual(await delayed, previous);
  assert.equal(calls.length, 1);

  const fresh = await reader.read({ refreshCycle: {} });
  assert.equal(fresh.fields.find(({ name }) => name === "used_percent_session")?.value, 50);
  assert.equal(calls.length, 2);
  reader.destroy();
  other.destroy();
});

test("a slow alias uses its own deadline when joining a shared quota probe", async () => {
  const alias = "/opt/link/agy";
  let resumeLookup;
  let finishUsage;
  const { reader, createReader, calls, clockTimers, setTime } = setup({
    link: (path) => (path === alias ? defaultExecutable : null),
    beforeResolve: (path) =>
      path === alias
        ? new Promise((resolve) => {
            resumeLookup = resolve;
          })
        : undefined,
    run: () =>
      new Promise((resolve) => {
        finishUsage = resolve;
      }),
  });
  const aliased = createReader({ id: "slow-alias", cliPath: alias });
  const first = aliased.read();
  setTime(25_000_000);
  const second = reader.read();
  await setImmediate();

  setTime(29_000_000);
  resumeLookup();
  await setImmediate();
  const callerTimer = [...clockTimers.sources.keys()].at(-1);
  setTime(30_000_000);
  clockTimers.fire(callerTimer);
  assert.equal((await first).fields.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.cancellable.is_cancelled(), false);

  setTime(31_000_000);
  finishUsage({ stdout: usageJson });
  assert.equal((await second).status, "partial");
  assert.equal(clockTimers.sources.size, 0);
  reader.destroy();
  aliased.destroy();
});

test("a surviving Monitor refreshes through its own path after an alias is removed", async () => {
  const executable = "/opt/bin/agy";
  const alias = "/opt/link/agy";
  let aliasExists = true;
  const { reader, createReader, calls } = setup({
    config: { cliPath: alias },
    link: (path) => (path === alias && aliasExists ? executable : null),
    run: (_options, [path]) => {
      if (path === alias && !aliasExists) throw new CliError("Executable missing.", 127);
      return { stdout: usageJson };
    },
  });
  const survivor = createReader({ id: "google-surviving", cliPath: executable });
  await Promise.all([reader.read(), survivor.read()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], executable);

  reader.destroy();
  aliasExists = false;
  assert.equal((await survivor.read({ force: true })).status, "partial");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[0], executable);
  survivor.destroy();
});

test("an executable replaced in place shares a new probe with existing Monitors", async () => {
  let fileIdentity = "original";
  const { reader, createReader, calls } = setup({ identify: () => fileIdentity });
  await reader.read();
  fileIdentity = "replacement";
  const added = createReader({ id: "google-added" });
  const [existing, latest] = await Promise.all([
    reader.read({ force: true }),
    added.read({ force: true }),
  ]);
  assert.equal(calls.length, 2);
  assert.deepEqual(existing, latest);
  reader.destroy();
  added.destroy();
});

test("replacing a running executable waits for cancellation before dispatching the new binary", async () => {
  let fileIdentity = "original";
  let finishFirst;
  let started = 0;
  const { reader, createReader, calls } = setup({
    identify: () => fileIdentity,
    run: () => {
      started++;
      if (started === 1) {
        return new Promise((resolve) => {
          finishFirst = resolve;
        });
      }
      return { stdout: usageJson };
    },
  });
  const before = Promise.allSettled([reader.read()]);
  await setImmediate();
  fileIdentity = "replacement";
  const replacement = reader.read({ force: true });
  const added = createReader({ id: "google-added" });
  const reading = added.read();
  await setImmediate();
  assert.equal(calls[0].options.cancellable.is_cancelled(), true);
  assert.equal(calls.length, 1);

  finishFirst({ stdout: usageJson });
  assert.equal((await before)[0].status, "rejected");
  assert.deepEqual(await replacement, await reading);
  assert.equal(calls.length, 2);
  reader.destroy();
  added.destroy();
});

test("rewriting agy without changing its inode invalidates an existing quota snapshot", async () => {
  let etag = "first-version";
  const { reader, calls } = setup({ identify: () => "same-inode", version: () => etag });
  await reader.read();
  etag = "new-version";
  await reader.read();
  assert.equal(calls.length, 2);
  reader.destroy();
});

test("unavailable executable metadata prevents reusing a quota snapshot", async () => {
  let identity = "first";
  const { reader, calls } = setup({ identify: () => identity });
  assert.ok((await reader.read()).fields.length > 0);
  identity = null;
  const result = await reader.read();
  assert.equal(result.status, "error");
  assert.equal(result.fields.length, 0);
  assert.match(result.lastError, /subscription quota unavailable/i);
  assert.equal(calls.length, 1);
  reader.destroy();
});

test("a recovered Monitor waits for a fresh quota probe even after an indicator remount", async () => {
  let found = defaultExecutable;
  let stdout = usageJson;
  const { reader, createReader, calls, setTime } = setup({
    find: (program) => {
      if (program === "agy") return found;
      return program === defaultExecutable ? program : null;
    },
    run: () => ({ stdout }),
  });
  const other = createReader({ id: "google-direct", cliPath: defaultExecutable });
  const previous = await reader.read();
  assert.deepEqual(await other.read(), previous);

  setTime(1_000_000);
  found = null;
  assert.equal((await reader.read()).status, "error");
  found = defaultExecutable;
  stdout = usageJson.replace('"remaining_fraction": 0,', '"remaining_fraction": 0.5,');
  setTime(2_000_000);
  const recovered = await reader.read();
  assert.equal(recovered.status, "error");
  assert.equal(recovered.fields.length, 0);
  assert.deepEqual(await other.read(), previous);
  assert.equal(calls.length, 1);

  reader.destroy();
  other.destroy();
  const replacement = createReader();
  const otherReplacement = createReader({ id: "google-direct", cliPath: defaultExecutable });
  assert.equal((await replacement.read()).fields.length, 0);
  assert.deepEqual(await otherReplacement.read(), previous);
  assert.equal(calls.length, 1);

  setTime(5 * 60 * 1_000_000);
  const current = await replacement.read();
  assert.equal(current.fields.find(({ name }) => name === "used_percent_session")?.value, 50);
  assert.deepEqual(await otherReplacement.read(), current);
  assert.equal(calls.length, 2);
  replacement.destroy();
  otherReplacement.destroy();
});

test("an executable changed during launch cannot publish quota under its old identity", async () => {
  let generation = "first";
  let finishFirst;
  const { reader, createReader, calls, setTime } = setup({
    version: () => generation,
    run: () =>
      generation === "first"
        ? new Promise((resolve) => {
            finishFirst = resolve;
          })
        : { stdout: usageJson },
  });
  const first = reader.read();
  const other = createReader({ id: "google-original", cliPath: defaultExecutable });
  const joined = other.read();
  await setImmediate();
  generation = "replacement";
  finishFirst({ stdout: usageJson });
  assert.equal((await first).status, "error");
  assert.equal((await joined).fields.length, 0);
  assert.equal(calls.length, 1);

  setTime(1000);
  assert.equal((await other.read()).status, "partial");
  assert.equal(calls.length, 2);
  reader.destroy();
  other.destroy();
});

test("distinct hard-link invocation paths keep their own quotas", async () => {
  const work = "/opt/bin/work";
  const personal = "/opt/bin/personal";
  const { reader, createReader, calls } = setup({
    config: { cliPath: work },
    identify: () => "same-file",
    run: (_options, [path]) => ({
      stdout: usageJson.replace(
        '"remaining_fraction": 0,',
        `"remaining_fraction": ${path === work ? 0.25 : 0.75},`,
      ),
    }),
  });
  const other = createReader({ id: "google-personal", cliPath: personal });
  const [workReading, personalReading] = await Promise.all([reader.read(), other.read()]);
  assert.deepEqual(
    calls.map(({ args }) => args[0]),
    [work, personal],
  );
  assert.equal(workReading.fields.find(({ name }) => name === "used_percent_session")?.value, 75);
  assert.equal(
    personalReading.fields.find(({ name }) => name === "used_percent_session")?.value,
    25,
  );
  reader.destroy();
  other.destroy();
});

test("queued probes expire before starting and subprocess timeouts use the remaining budget", async () => {
  let finishFirst;
  let started = 0;
  const { reader, createReader, calls, clockTimers, setTime } = setup({
    run: () => {
      started++;
      if (started === 1) {
        return new Promise((resolve) => {
          finishFirst = resolve;
        });
      }
      return { stdout: usageJson };
    },
  });
  const first = reader.read();
  await setImmediate();
  const waiting = createReader({ id: "google-waiting", cliPath: "/waiting/agy" });
  const expired = waiting.read();
  await setImmediate();
  const [, waitTimer] = clockTimers.sources.keys();

  setTime(10_000_000);
  const later = createReader({ id: "google-later", cliPath: "/later/agy" });
  const next = later.read();
  await setImmediate();
  setTime(30_000_000);
  clockTimers.fire(waitTimer);
  assert.equal((await expired).status, "error");
  assert.equal(calls.length, 1);

  finishFirst({ stdout: usageJson });
  await first;
  assert.equal((await next).status, "partial");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[0], "/later/agy");
  assert.equal(calls[1].options.timeoutSeconds, 10);
  assert.equal(clockTimers.sources.size, 0);
  reader.destroy();
  waiting.destroy();
  later.destroy();
});

test("an immediate remount keeps the quota snapshot and explicit disable clears it", async () => {
  const { reader, createReader, sources, calls } = setup();
  const previous = await reader.read();
  reader.destroy();
  const remounted = createReader({ id: "google-remounted" });
  assert.deepEqual(await remounted.read(), previous);
  assert.equal(calls.length, 1);

  remounted.destroy();
  sources.clear();
  const reenabled = createReader({ id: "google-reenabled" });
  await reenabled.read();
  assert.equal(calls.length, 2);
  reenabled.destroy();
});

for (const replaced of [false, true]) {
  test(`an indicator remount hands off the active lease (replacement mounted: ${replaced})`, async () => {
    let finish;
    const { reader, createReader, calls, sources } = setup({
      run: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const before = Promise.allSettled([reader.read()]);
    await setImmediate();
    let replacement;
    sources.handoffReaders(() => {
      reader.destroy();
      if (replaced) replacement = createReader();
    });
    const current = replacement?.read();
    await setImmediate();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.cancellable.is_cancelled(), !replaced);

    finish({ stdout: usageJson });
    assert.equal((await before)[0].status, "rejected");
    if (current) assert.equal((await current).status, "partial");
    replacement?.destroy();
  });
}

test("changing the resolved alias preserves the source cooldown and refreshes using the current path", async () => {
  let path = "/opt/bin/agy";
  const { reader, calls } = setup({
    find: (program) => (program === "agy" ? path : program),
    link: (candidate) => (candidate === "/opt/alias/agy" ? defaultExecutable : null),
  });
  const first = await reader.read();

  path = "/opt/alias/agy";
  assert.deepEqual(await reader.read(), first);
  assert.equal(calls.length, 1);
  await reader.read({ force: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[0], defaultExecutable);
  reader.destroy();
});

test("distinct executables keep separate probes and idle sources expire after cooldown", async () => {
  const { reader, createReader, calls, clockTimers, setTime } = setup();
  const other = createReader({ id: "google-other", cliPath: "/other/agy" });
  await Promise.all([reader.read(), other.read()]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args[0], defaultExecutable);
  assert.equal(calls[1].args[0], "/other/agy");
  reader.destroy();
  const [expiry] = clockTimers.sources.keys();
  setTime(5 * 60 * 1_000_000);
  clockTimers.fire(expiry);
  const reopened = createReader({ id: "google-reenabled" });
  await reopened.read();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].args[0], defaultExecutable);
  assert.equal(clockTimers.sources.size, 0);
  other.destroy();
  reopened.destroy();
});

test("a replacement waits for CLI cancellation even if another waiting Monitor was removed", async () => {
  let finishFirst;
  let started = 0;
  const { reader, createReader, calls } = setup({
    run: () => {
      started++;
      if (started === 1) {
        return new Promise((resolve) => {
          finishFirst = resolve;
        });
      }
      return { stdout: usageJson };
    },
  });
  const first = reader.read();
  await setImmediate();
  reader.destroy();
  assert.equal(calls[0].options.cancellable.is_cancelled(), true);

  const waitingReader = createReader({ id: "google-waiting" });
  const waiting = waitingReader.read({ force: true });
  const previous = Promise.allSettled([first, waiting]);
  await setImmediate();
  waitingReader.destroy();

  const replacement = createReader({ id: "google-replacement" });
  const active = replacement.read({ force: true });
  await setImmediate();
  assert.equal(calls.length, 1);

  finishFirst({ stdout: usageJson });
  assert.equal((await active).status, "partial");
  assert.equal(calls.length, 2);
  assert.deepEqual(
    (await previous).map(({ status }) => status),
    ["rejected", "rejected"],
  );
  replacement.destroy();
});

for (const targetRemains of [true, false]) {
  test(`a queued probe uses its canonical path after link removal (target remains: ${targetRemains})`, async () => {
    const alias = "/opt/link/agy";
    let aliasAvailable = true;
    let targetAvailable = true;
    let finishFirst;
    let started = 0;
    const { reader, createReader, calls } = setup({
      find: (program) => {
        const path = program === "agy" ? defaultExecutable : program;
        if ((path === alias && !aliasAvailable) || (path === defaultExecutable && !targetAvailable))
          return null;
        return path;
      },
      link: (program) => (program === alias && aliasAvailable ? defaultExecutable : null),
      run: () => {
        started++;
        if (started === 1) {
          return new Promise((resolve) => {
            finishFirst = resolve;
          });
        }
        return { stdout: usageJson };
      },
    });
    const retiring = Promise.allSettled([reader.read()]);
    await setImmediate();
    reader.destroy();

    const first = createReader({ id: "google-alias", cliPath: alias });
    const waiting = first.read({ force: true });
    await setImmediate();
    assert.equal(calls.length, 1);
    aliasAvailable = false;
    targetAvailable = targetRemains;
    finishFirst({ stdout: usageJson });
    await retiring;

    const result = await waiting;
    if (targetRemains) {
      assert.equal(result.status, "partial");
    } else {
      assert.equal(result.status, "error");
      assert.equal(calls.length, 1);
      targetAvailable = true;
      const survivor = createReader({ id: "google-survivor", cliPath: defaultExecutable });
      assert.equal((await survivor.read({ force: true })).status, "partial");
      survivor.destroy();
    }
    assert.equal(calls.length, 2);
    assert.equal(calls[1].args[0], defaultExecutable);
    first.destroy();
  });
}

for (const [stderr, exitCode, message] of [
  ['Error: unexpected argument "usage".', 1, /update.*1\.5\.22/i],
  ["Error: Please sign in to view account usage.", 1, /sign in with a Google account/i],
  ["Usage is unavailable with a Gemini API key.", 2, /sign in with a Google account/i],
  ["Permission denied. Private upstream detail.", 1, /subscription quota unavailable/i],
  ["Executable removed before spawn.", 127, /install version 1\.5\.22/i],
]) {
  test(`Google reports ${message} without exposing CLI output or a prior account`, async () => {
    let error;
    const { reader, calls } = setup({
      run: () => {
        if (error) throw error;
        return { stdout: usageJson };
      },
    });
    assert.notEqual((await reader.read()).fields.length, 0);
    error = new CliError(stderr, exitCode);
    const result = await reader.read({ force: true });
    assert.equal(result.status, "error");
    assert.match(result.lastError, message);
    assert.equal(result.fields.length, 0);
    assert.equal(result.fromCache, false);
    assert.equal(calls.length, 2);
  });
}

test("Google clears prior account values after timeouts, transient exits and invalid JSON", async () => {
  let mode = "valid";
  const { reader, setTime } = setup({
    run: () => {
      if (mode === "timeout") throw new Timeout();
      if (mode === "transient") throw new CliError("Quota service is temporarily unreachable.");
      return { stdout: mode === "valid" ? usageJson : "unparseable private output" };
    },
  });
  for (const [index, failure] of ["timeout", "transient", "invalid"].entries()) {
    setTime(index * 1000);
    mode = "valid";
    assert.ok((await reader.read({ force: true })).fields.length > 0);
    mode = failure;
    const result = await reader.read({ force: true });
    assert.equal(result.fromCache, false);
    assert.equal(result.fields.length, 0);
    assert.equal(result.status, "error");
    assert.deepEqual(await reader.read(), result);
    assert.match(result.lastError, /subscription quota unavailable/i);
  }
});

test("switching back to a previous executable never publishes quota from before a failed read", async () => {
  let executable = defaultExecutable;
  let stdout = usageJson;
  const { reader, createReader, calls, setTime } = setup({
    find: (program) => (program === "agy" ? executable : program),
    run: (_options, [path]) => {
      if (path !== defaultExecutable) throw new CliError("Please sign in.");
      return { stdout };
    },
  });
  const other = createReader({ id: "google-direct", cliPath: defaultExecutable });
  const previous = await reader.read();
  assert.deepEqual(await other.read(), previous);

  setTime(1000);
  executable = "/other/agy";
  assert.equal((await reader.read()).status, "error");
  setTime(2000);
  executable = defaultExecutable;
  assert.equal((await reader.read()).fields.length, 0);
  assert.deepEqual(await other.read(), previous);
  assert.equal(calls.length, 2);

  stdout = usageJson.replace('"remaining_fraction": 0,', '"remaining_fraction": 0.5,');
  const fresh = await reader.read({ force: true });
  assert.equal(fresh.fields.find(({ name }) => name === "used_percent_session")?.value, 50);
  assert.equal(calls.length, 3);

  setTime(3000);
  executable = "/other/agy";
  assert.equal((await reader.read()).status, "error");
  setTime(4000);
  executable = defaultExecutable;
  assert.equal((await reader.read()).fields.length, 0);
  assert.deepEqual(await other.read(), fresh);
  assert.equal(calls.length, 3);
  reader.destroy();
  other.destroy();
});

test("Google translates a shared quota failure with the current language", async () => {
  let language = "English";
  const { reader, calls } = setup({
    gettext: (message) => `${language}: ${message}`,
    run: () => {
      throw new CliError("Please sign in to view account usage.");
    },
  });
  const before = await reader.read();
  assert.match(before.lastError, /^English: .*sign in with a Google account/);

  language = "Portuguese";
  const after = await reader.read();
  assert.match(after.lastError, /^Portuguese: .*sign in with a Google account/);
  assert.equal(after.lastUpdated, before.lastUpdated);
  assert.equal(calls.length, 1);
  reader.destroy();
});

test("the initiating reader stops waiting on time while the worker drains and keeps its cooldown", async () => {
  let finish;
  const { reader, calls, clockTimers, setTime } = setup({
    run: () =>
      new Promise((_resolve, reject) => {
        finish = () => reject(new Timeout());
      }),
  });
  const initial = reader.read();
  await setImmediate();
  const [callerTimer] = clockTimers.sources.keys();
  setTime(30_000_000);
  clockTimers.fire(callerTimer);
  assert.equal((await initial).status, "error");
  assert.equal(calls[0].options.cancellable.is_cancelled(), false);

  setTime(31_000_000);
  finish();
  await setImmediate();
  setTime(40_000_000);
  assert.equal((await reader.read()).status, "error");
  assert.equal(calls.length, 1);
  assert.equal(clockTimers.sources.size, 0);
  reader.destroy();
});

for (const slowLookup of [false, true]) {
  test(`Force Refresh retries an expired forced probe (slow lookup: ${slowLookup})`, async () => {
    let delayLookup = false;
    let resumeLookup;
    let finish;
    let started = 0;
    const { reader, calls, clockTimers, setTime } = setup({
      beforeResolve: (path) =>
        delayLookup && path === "agy"
          ? new Promise((resolve) => {
              resumeLookup = resolve;
            })
          : undefined,
      run: () => {
        started++;
        if (started > 1) return { stdout: usageJson };
        return new Promise((_resolve, reject) => {
          finish = () => reject(new Timeout());
        });
      },
    });
    const initial = reader.read({ force: true });
    await setImmediate();
    const [deadline] = clockTimers.sources.keys();
    setTime(30_000_000);
    clockTimers.fire(deadline);
    assert.equal((await initial).status, "error");

    delayLookup = slowLookup;
    setTime(30_100_000);
    const retry = reader.read({ force: true });
    await setImmediate();
    assert.equal(calls.length, 1);

    setTime(30_500_000);
    finish();
    await setImmediate();
    if (slowLookup) resumeLookup();
    assert.equal((await retry).status, "partial");
    assert.equal(calls.length, 2);
    reader.destroy();
  });
}

for (const forced of [false, true]) {
  test(`canceling a probe preserves the source cooldown without restoring old quota (forced: ${forced})`, async () => {
    let finish;
    let started = 0;
    const cancelledCall = forced ? 2 : 1;
    const { reader, createReader, calls, setTime } = setup({
      run: () => {
        started++;
        if (started !== cancelledCall) return { stdout: usageJson };
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    });
    if (forced) assert.equal((await reader.read()).status, "partial");
    setTime(10_000_000);
    const pending = Promise.allSettled([reader.read({ force: forced })]);
    await setImmediate();
    reader.destroy();
    assert.equal(calls[cancelledCall - 1].options.cancellable.is_cancelled(), true);
    finish({ stdout: usageJson });
    assert.equal((await pending)[0].status, "rejected");

    setTime(12_000_000);
    const reenabled = createReader();
    assert.equal((await reenabled.read()).fields.length, 0);
    assert.equal(calls.length, cancelledCall);
    setTime((5 * 60 + 10) * 1_000_000);
    assert.equal((await reenabled.read()).status, "partial");
    assert.equal(calls.length, cancelledCall + 1);
    reenabled.destroy();
  });
}
