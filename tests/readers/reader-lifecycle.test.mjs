import { test } from "node:test";

import { assert, gio, load } from "../helpers/node-harness.mjs";

for (const provider of ["grok", "cursor", "claude"]) {
  test(`${provider} reads only local usage, ignores credentials and cancels on destroy`, async () => {
    let release;
    const waiting = new Promise((resolve) => {
      release = resolve;
    });
    const paths = [];
    function UnexpectedHttp() {
      assert.fail(provider + " must never open HTTP");
    }
    const name = provider[0].toUpperCase() + provider.slice(1) + "Reader";
    const api = load(`src/readers/${provider}.ts`, {
      Gio: {
        ...gio,
        File: {
          prototype: {},
          new_for_path(path) {
            paths.push(path);
            return {
              async read_async() {
                await waiting;
                throw new Error("cancelled");
              },
            };
          },
        },
      },
      GLib: {
        get_home_dir: () => "/home/tester",
        get_user_runtime_dir: () => "/runtime",
        build_filenamev: (parts) => parts.join("/"),
      },
      HttpClient: UnexpectedHttp,
      runSubprocess: () => assert.fail("No CLI or keyring"),
      _: (s) => s,
    });
    const reader = new api[name]({
      provider,
      authPath: "/ignored/auth.json",
      cliPath: "/ignored",
      stateDir: "",
    });
    const pending = reader.read({ force: true });
    reader.destroy();
    release();
    await assert.rejects(pending, /destroyed/);
    assert.deepEqual(paths, [`/runtime/gnome-provider-limits/${provider}-usage.json`]);
    await assert.rejects(reader.read(), /destroyed/);
  });
}
