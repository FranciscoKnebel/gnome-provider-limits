import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assert, assertEqual, collectResults } from "./assert.js";
import { wait } from "./wait.js";

const { SubprocessError, SubprocessTimeoutError, runSubprocess } =
  await import("../../dist/helpers/subprocess.js");

async function assertNotRunning(pid) {
  const path = `/proc/${pid}/stat`;
  for (let attempt = 0; attempt < 25; attempt++) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return;
    const stat = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    if (stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z")) return;
    await wait(10);
  }
  assert(false, `process ${pid} must not remain running after signal delivery`);
}

async function expectSubprocessFailure(args, options) {
  try {
    await runSubprocess(args, options);
  } catch (error) {
    return error;
  }
  throw new Error("Expected runSubprocess to reject");
}

function assertCancelled(error) {
  assert(
    error?.matches?.(Gio.io_error_quark(), Gio.IOErrorEnum.CANCELLED),
    `expected G_IO_ERROR_CANCELLED, got ${error}`,
  );
}

export async function run() {
  const { results, test } = collectResults();
  const launcher = Gio.SubprocessLauncher.prototype;
  const testWithLauncher = (name, body) =>
    test(name, async () => {
      const originalSpawn = launcher.spawnv;
      try {
        await body(originalSpawn);
      } finally {
        launcher.spawnv = originalSpawn;
      }
    });

  await test("runSubprocess passes env to the child", async () => {
    const result = await runSubprocess(["sh", "-c", "printf '%s' \"$PROBE_VAR\""], {
      env: { PROBE_VAR: "env-ok" },
      timeoutSeconds: 5,
    });
    assertEqual(result.stdout, "env-ok", "child should see the provided env");
    assertEqual(result.exitCode, 0, "should exit cleanly");
  });

  await test("runSubprocess preserves wrapper exec failure status", async () => {
    const failure = await expectSubprocessFailure(["/nonexistent-provider-limits-binary-xyz"], {
      timeoutSeconds: 5,
    });
    assert(failure instanceof Error, "exec failure should be an Error");
    assert(failure instanceof SubprocessError, "exec failure should be SubprocessError");
    assertEqual(failure.name, "SubprocessError");
    assertEqual(failure.exitCode, 127, "exec failure should retain the wrapper exit code");
    assertEqual(failure.message, "Subprocess exited with code 127");
    assert(failure.stderr.trim().length > 0, "exec diagnostics should be preserved");
  });

  await testWithLauncher("runSubprocess wraps spawn failures", async () => {
    launcher.spawnv = () => {
      throw new Error("Injected launcher failure");
    };
    const failure = await expectSubprocessFailure(["sh", "-c", "exit 0"]);
    assert(failure instanceof SubprocessError, "launcher failure should be SubprocessError");
    assertEqual(failure.exitCode, -1, "only a launcher failure should use exit code -1");
  });

  const diagnostic = "provider-limits-spawn: command diagnostic";
  for (const [exitCode, stderr, timeoutSeconds] of [
    [3, diagnostic],
    [127, diagnostic],
    [3, "boom\n", 5],
  ]) {
    const name = `runSubprocess preserves exit ${exitCode} and stderr ${JSON.stringify(stderr)}`;
    await test(name, async () => {
      const failure = await expectSubprocessFailure(
        ["sh", "-c", 'printf "%s" "$1" >&2; exit "$2"', "sh", stderr, String(exitCode)],
        { timeoutSeconds },
      );
      assert(failure instanceof SubprocessError, "command failure should be SubprocessError");
      assertEqual(failure.exitCode, exitCode, "stderr must not change the command exit code");
      assertEqual(failure.message, `Subprocess exited with code ${exitCode}`);
      assertEqual(failure.stderr, stderr);
    });
  }

  await testWithLauncher("runSubprocess rejects pre-cancelled calls before spawning", async () => {
    const cancellable = new Gio.Cancellable();
    cancellable.cancel();
    let spawns = 0;
    launcher.spawnv = () => {
      spawns++;
      throw new Error("Unexpected spawn for a pre-cancelled call");
    };
    const failure = await expectSubprocessFailure(["sh", "-c", "exit 0"], { cancellable });
    assertEqual(spawns, 0, "pre-cancelled calls must not start a process");
    assertCancelled(failure);
  });

  await test("runSubprocess aborts on cancellable", async () => {
    const cancellable = new Gio.Cancellable();
    const promise = expectSubprocessFailure(["sh", "-c", "sleep 10"], {
      timeoutSeconds: 30,
      cancellable,
    });
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
      cancellable.cancel();
      return GLib.SOURCE_REMOVE;
    });

    const startedAt = Date.now();
    assertCancelled(await promise);
    assert(Date.now() - startedAt < 5000, "cancellation should not wait for the timeout");
  });

  await test("runSubprocess timeout keeps partial stdout", async () => {
    const startedAt = Date.now();
    const failure = await expectSubprocessFailure(
      ["sh", "-c", "printf partial; sleep 4; printf after"],
      { timeoutSeconds: 1 },
    );
    assert(failure instanceof Error, "timeout should be an Error");
    assert(
      failure instanceof SubprocessTimeoutError,
      `should be SubprocessTimeoutError, got ${failure.name}`,
    );
    assertEqual(failure.name, "SubprocessTimeoutError");
    assertEqual(failure.message, "Subprocess timed out after 1s");
    assertEqual(failure.stdout, "partial", "should keep partial stdout");
    assert(Date.now() - startedAt < 3000, "descendant pipes must not extend the deadline");
  });

  const descendantScript = `import os, signal, subprocess, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
child = subprocess.Popen([sys.executable, '-c', 'import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(10)'])
print(str(os.getpid()) + ' ' + str(child.pid), flush=True)
print('partial error', file=sys.stderr, flush=True)
time.sleep(10)
`;
  for (const cancel of [false, true]) {
    const name = `runSubprocess kills TERM-resistant descendants on ${cancel ? "cancellation" : "timeout"}`;
    await testWithLauncher(name, async (originalSpawn) => {
      let processId = null;
      let childIds = [];
      launcher.spawnv = function (args) {
        const process = originalSpawn.call(this, args);
        processId = process.get_identifier();
        return process;
      };
      const cancellable = new Gio.Cancellable();
      const deadline = Date.now() + 3000;
      if (cancel)
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
          if (processId) {
            const path = `/proc/${processId}/task/${processId}/children`;
            const children = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
            childIds = children.match(/\d+/g) ?? [];
            if (!childIds.length && Date.now() < deadline) return GLib.SOURCE_CONTINUE;
          }
          cancellable.cancel();
          return GLib.SOURCE_REMOVE;
        });
      const failure = await expectSubprocessFailure(["python3", "-c", descendantScript], {
        timeoutSeconds: cancel ? 30 : 1,
        cancellable,
      });
      assert(Date.now() < deadline, "cleanup must finish within deadline plus grace");
      if (!cancel) {
        assert(failure instanceof SubprocessTimeoutError, "timeout classification");
        assertEqual(failure.stderr, "partial error\n");
        const pids = failure.stdout.trim().split(" ");
        assertEqual(pids.length, 2, "captures both process IDs");
        await Promise.all(pids.map(assertNotRunning));
      } else {
        assertCancelled(failure);
        assertEqual(childIds.length, 1, "captures the spawned descendant before cancellation");
        await assertNotRunning(processId);
        await Promise.all(childIds.map(assertNotRunning));
      }
    });
  }

  await test("runSubprocess preserves cwd, piped input and UTF-8 across chunks", async () => {
    const input = "Unicode: café 日本語\n".repeat(4096);
    const result = await runSubprocess(
      ["python3", "-c", "import os,sys; print(os.getcwd()); print(sys.stdin.read(), end='')"],
      { input, cwd: "/", timeoutSeconds: 5 },
    );
    assertEqual(result.stdout, "/\n" + input);
  });

  await test("runSubprocess bounds pipe reads independently of process-group EOF", async () => {
    const script = `import subprocess, sys, time
child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(4)'], start_new_session=True)
print(child.pid, flush=True)
time.sleep(4)
`;
    const startedAt = Date.now();
    const failure = await expectSubprocessFailure(["python3", "-c", script], { timeoutSeconds: 1 });
    assert(failure instanceof SubprocessTimeoutError, "timeout must retain its classification");
    const escapedPid = failure.stdout.trim();
    assert(/^\d+$/.test(escapedPid), "partial output survives cancellation of pipe reads");
    try {
      assert(
        Date.now() - startedAt < 3000,
        "even pipes held outside the owned group cannot block completion",
      );
    } finally {
      GLib.spawn_sync(
        null,
        [
          "python3",
          "-c",
          "import os,signal,sys; os.kill(int(sys.argv[1]), signal.SIGKILL)",
          escapedPid,
        ],
        null,
        GLib.SpawnFlags.SEARCH_PATH,
        null,
      );
    }
  });

  return results;
}
