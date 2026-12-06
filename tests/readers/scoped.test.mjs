import { test } from "node:test";

import { assert, gio, load } from "../helpers/node-harness.mjs";

function loadScopedReader(httpImpl) {
  const BaseReader = class {
    constructor(monitor) {
      this.monitor = monitor;
      this.superDestroyed = false;
    }
    destroy() {
      this.superDestroyed = true;
    }
    _errorResult(message, pathsTried) {
      return { status: "error", lastError: message, pathsTried: [...pathsTried] };
    }
  };
  const { ScopedReader } = load("src/readers/scoped.ts", {
    Gio: gio,
    BaseReader,
    HttpClient: httpImpl,
  });
  return ScopedReader;
}

function makeDemoReader(
  httpImpl = class {
    destroy() {}
  },
) {
  const ScopedReader = loadScopedReader(httpImpl);
  class DemoReader extends ScopedReader {
    constructor(monitor) {
      super(monitor, "Demo");
    }
    async readWith(fn, pathsTried = ["api"]) {
      return this._runRead(pathsTried, fn);
    }
  }
  return new DemoReader({ id: "m1" });
}

test("ScopedReader cancels overlapping reads and clears only the active cancellable", async () => {
  const reader = makeDemoReader();
  const seen = [];
  let releaseFirst;

  const first = reader.readWith(async (cancellable) => {
    seen.push(cancellable);
    await new Promise((resolve) => {
      releaseFirst = resolve;
    });
    return { status: "ok", tag: "first" };
  });

  const second = reader.readWith(async (cancellable) => {
    seen.push(cancellable);
    return { status: "ok", tag: "second" };
  });

  assert.equal(seen[0].is_cancelled(), true, "starting a second read cancels the first");
  assert.equal(seen[1].is_cancelled(), false, "the newer read stays active");
  assert.deepEqual(await second, { status: "ok", tag: "second" });

  releaseFirst();
  assert.deepEqual(
    await first,
    { status: "error", lastError: "Demo: read cancelled.", pathsTried: ["api"] },
    "return boundary enforces cancellation even if fn returns normally",
  );
  assert.equal(reader._cancellable, null, "active cancellable is cleared in finally");
});

test("ScopedReader.destroy cancels active read, tears down HTTP, and rejects subsequent reads", async () => {
  let httpCreated = 0;
  let httpDestroyed = 0;
  const reader = makeDemoReader(
    class {
      constructor() {
        httpCreated++;
      }
      destroy() {
        httpDestroyed++;
      }
    },
  );
  const http1 = reader._getHttp();
  const http2 = reader._getHttp();
  assert.equal(http1, http2, "_getHttp lazily creates and reuses one HttpClient");
  assert.equal(httpCreated, 1);

  let release;
  let capturedCancellable;
  const pending = reader.readWith(async (cancellable) => {
    capturedCancellable = cancellable;
    await new Promise((resolve) => {
      release = resolve;
    });
    return { status: "ok" };
  });

  reader.destroy();
  assert.equal(httpDestroyed, 1);
  assert.equal(reader.superDestroyed, true);
  assert.equal(capturedCancellable.is_cancelled(), true);
  release();
  await assert.rejects(pending, /Demo Reader destroyed/);
  await assert.rejects(
    () => reader.readWith(async () => ({ status: "ok" })),
    /Demo Reader destroyed/,
  );
  assert.throws(() => reader._getHttp(), /Demo Reader destroyed/);
});
