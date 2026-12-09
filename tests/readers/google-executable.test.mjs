import { test } from "node:test";

import { assert, Cancellable, load, timers } from "../helpers/node-harness.mjs";

const FileType = { DIRECTORY: 1, REGULAR: 2, SYMBOLIC_LINK: 3 };
const IOErrorEnum = { NOT_FOUND: 1, NOT_DIRECTORY: 2, PERMISSION_DENIED: 3 };

class FileError extends Error {
  constructor(code) {
    super("File lookup failed");
    this.code = code;
  }

  matches(_domain, code) {
    return this.code === code;
  }
}

function setup({ files = {}, path = "/bin", query } = {}) {
  const clockTimers = timers();
  const entries = {
    "/bin": { type: FileType.DIRECTORY },
    "/home": { type: FileType.DIRECTORY },
    "/home/bin": { type: FileType.DIRECTORY },
    ...files,
  };
  let cancelled = false;
  class LookupCancellable extends Cancellable {
    set_error_if_cancelled() {
      assert.equal(this.is_cancelled(), false, "lookup continued after cancellation");
    }

    cancel() {
      super.cancel();
      cancelled = true;
    }
  }

  const { resolveGoogleExecutable } = load("src/readers/googleExecutable.ts", {
    GLib: {
      ...clockTimers,
      Error: FileError,
      get_current_dir: () => "/home",
      get_monotonic_time: () => 0,
      getenv: () => path,
    },
    Gio: {
      Cancellable: LookupCancellable,
      FileType,
      IOErrorEnum,
      io_error_quark: () => 0,
      FileQueryInfoFlags: { NOFOLLOW_SYMLINKS: 1 },
      File: {
        prototype: {},
        new_for_path(candidate) {
          return {
            async query_info_async() {
              await query?.(candidate);
              const entry = entries[candidate];
              if (!entry) throw new FileError(IOErrorEnum.NOT_FOUND);
              return {
                get_file_type: () => entry.type ?? FileType.REGULAR,
                get_symlink_target: () => entry.target,
                has_attribute: () => !entry.missingMetadata,
                get_attribute_boolean: () => entry.executable ?? true,
                get_attribute_string: () => entry.id ?? "file",
                get_attribute_uint64: () => 100,
                get_attribute_uint32: () => entry.changeNanoseconds ?? 0,
                get_etag: () => "same mtime",
              };
            },
          };
        },
      },
    },
  });

  return {
    entries,
    clockTimers,
    wasCancelled: () => cancelled,
    resolve: (program = "agy", fallback = "", cancellable = new Cancellable(), deadline = 30e6) =>
      resolveGoogleExecutable(program, fallback, deadline, cancellable),
  };
}

test("executable lookup preserves PATH order and checks the fallback", async () => {
  const { entries, resolve } = setup({
    path: "/missing::bin",
    files: { "/home/bin/agy": {}, "/home/agy": {} },
  });
  assert.equal((await resolve("agy", "/bin/agy")).path, "/home/agy");
  delete entries["/home/agy"];
  assert.equal((await resolve()).path, "/home/bin/agy");
  delete entries["/home/bin/agy"];
  assert.equal(await resolve(), null);
  entries["/bin/agy"] = {};
  assert.equal((await resolve("agy", "/bin/agy")).path, "/bin/agy");
  assert.equal(await resolve("/missing/agy", "/bin/agy"), null);
});

test("executable lookup resolves aliases before parent components", async () => {
  const { resolve } = setup({
    files: {
      "/bin/agy": {},
      "/bin/sub": { type: FileType.DIRECTORY },
      "/inaccessible": { type: FileType.DIRECTORY, executable: false },
      "/relative": { type: FileType.SYMBOLIC_LINK, target: "bin/sub" },
      "/absolute": { type: FileType.SYMBOLIC_LINK, target: "/bin/agy" },
      "/loop": { type: FileType.SYMBOLIC_LINK, target: "/loop" },
    },
  });
  const direct = await resolve("/bin/agy");
  assert.deepEqual(await resolve("/relative/../agy"), direct);
  assert.deepEqual(await resolve("/absolute"), direct);
  assert.equal(await resolve("/bin/./agy/../agy"), null);
  assert.equal(await resolve("/inaccessible/../bin/agy"), null);
  assert.equal(await resolve("/loop"), null);
});

test("executable generation includes change time and requires complete metadata", async () => {
  const { entries, resolve } = setup({ files: { "/bin/agy": {} } });
  const before = await resolve();
  entries["/bin/agy"].changeNanoseconds = 1;
  assert.notEqual((await resolve()).identity, before.identity);
  entries["/bin/agy"].missingMetadata = true;
  await assert.rejects(resolve(), /metadata unavailable/);
  entries["/bin/agy"].executable = false;
  assert.equal(await resolve(), null);
});

test("a blocked metadata query respects the deadline and caller cancellation", async () => {
  let started = 0;
  const query = () =>
    new Promise(() => {
      started++;
    });
  for (const interrupt of ["deadline", "cancel"]) {
    const { resolve, clockTimers, wasCancelled } = setup({ query });
    const cancellable = new Cancellable();
    const pending = resolve(undefined, undefined, cancellable);
    if (interrupt === "deadline") {
      const [timer] = clockTimers.sources.keys();
      clockTimers.fire(timer);
    } else {
      cancellable.cancel();
    }
    await assert.rejects(pending, /lookup interrupted/);
    assert.equal(wasCancelled(), true);
    assert.equal(clockTimers.sources.size, 0);
    assert.equal(cancellable.handlers.size, 0);
  }

  const { resolve } = setup({ query });
  assert.equal(await resolve(undefined, undefined, undefined, 0), null);
  const cancelled = new Cancellable();
  cancelled.cancel();
  assert.equal(await resolve(undefined, undefined, cancelled), null);
  assert.equal(started, 2);
});
