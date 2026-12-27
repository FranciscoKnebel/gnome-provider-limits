import Gio from "gi://Gio";
import GLib from "gi://GLib";

import {
  collectorProfile,
  removeProfile,
  saveProfile,
} from "../../dist/helpers/collector-profile.js";
import { CursorReader } from "../../dist/readers/cursor.js";
import { GrokReader } from "../../dist/readers/grok.js";
import { assert, assertEqual, assertThrows } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const root = GLib.filename_from_uri(
  GLib.Uri.resolve_relative(import.meta.url, "../../", GLib.UriFlags.NONE),
)[0];
const source = root + "src";

async function eventually(predicate) {
  for (let i = 0; i < 80; i++) {
    if (await predicate()) return;
    await new Promise((resolve) =>
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
      }),
    );
  }
  throw new Error("Timed out waiting for collector");
}

async function checkSystemd(dir) {
  const id = GLib.uuid_string_random();
  const sdk = dir + "/node_modules/@cursor/sdk";
  GLib.mkdir_with_parents(sdk, 0o700);
  GLib.file_set_contents(sdk + "/package.json", '{"type":"module","exports":"./index.js"}');
  GLib.file_set_contents(
    sdk + "/index.js",
    `
    import {writeFileSync} from "node:fs";
    export class Agent {
      static async getUsage(id, opts) {
        if(id !== 'example-agent'||opts.apiKey !== 'synthetic-only'||process.env.PROVIDER_LIMITS_SDK_KEY) throw Error();
        writeFileSync("worker.pid", String(process.ppid));
        return {usage:{totalTokens:1234},cost:{chargedCents:50}};
      }
    }
  `,
  );
  const config = {
    provider: "cursor",
    project: dir,
    node: GLib.find_program_in_path("node"),
    PROVIDER_LIMITS_AGENT_ID: "example-agent",
    PROVIDER_LIMITS_SDK_KEY: "synthetic-only",
  };
  const uuid = await saveProfile(id, "sdk", config, new Gio.Cancellable());
  const { path } = collectorProfile(id, "sdk", uuid);
  const reader = new CursorReader(
    monitorFor("cursor", { id, usageMode: "sdk", collector: uuid }),
    source,
  );
  try {
    const info = Gio.File.new_for_path(path).query_info(
      "unix::mode",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    assertEqual(info.get_attribute_uint32("unix::mode") & 0o777, 0o600);
    assert(!new TextDecoder().decode(GLib.file_get_contents(path)[1]).includes("synthetic-only"));
    await eventually(async () =>
      (await reader.read()).fields.some((f) => f.name === "total_tokens" && f.value === 1234),
    );
    const pid = new TextDecoder().decode(GLib.file_get_contents(dir + "/worker.pid")[1]);
    const alive = () => GLib.file_test("/proc/" + pid, GLib.FileTest.IS_DIR);
    assert(alive());
    reader.destroy();
    await eventually(() => !alive());
  } finally {
    reader.destroy();
    removeProfile(id, "sdk", uuid);
    GLib.unlink(dir + "/worker.pid");
    GLib.unlink(sdk + "/package.json");
    GLib.unlink(sdk + "/index.js");
    GLib.rmdir(sdk);
    GLib.rmdir(dir + "/node_modules/@cursor");
    GLib.rmdir(dir + "/node_modules");
  }
  assert(!GLib.file_test(path, GLib.FileTest.EXISTS));
}

export async function run() {
  const results = [];
  const test = async (name, body) => {
    const dir = GLib.dir_make_tmp("provider-managed-XXXXXX");
    try {
      await body(dir);
      results.push({ name, passed: true });
    } catch (e) {
      results.push({ name, passed: false, error: String(e) + " " + e.stack });
    } finally {
      GLib.rmdir(dir);
    }
  };
  for (const [provider, Reader] of [
    ["grok", GrokReader],
    ["cursor", CursorReader],
  ]) {
    await test(
      provider + " imports directly without reading or replacing an external collector file",
      async (dir) => {
        const file = dir + "/example file $.csv";
        const output = dir + "/" + provider + "-export.json";
        const previous = JSON.stringify({
          provider,
          source: "export",
          totalTokens: 99,
          recordedAt: Date.now(),
        });
        GLib.file_set_contents(output, previous);
        const monitor = monitorFor(provider, {
          stateDir: dir,
          usageMode: "export",
          collector: file,
        });
        const reader = new Reader(monitor, source);
        let second;
        try {
          const missing = await reader.read();
          assertEqual(missing.status, "unavailable");
          assert(missing.lastError.includes("export"));
          reader.destroy();
          GLib.file_set_contents(
            file,
            GLib.file_get_contents(root + "tests/fixtures/telemetry/usage.csv")[1],
          );
          second = new Reader(monitor, source);
          const result = await second.read();
          assertEqual(result.status, "ok");
          assertEqual(result.fields.find((f) => f.name === "total_tokens").value, 3000);
          assertEqual(new TextDecoder().decode(GLib.file_get_contents(output)[1]), previous);
        } finally {
          reader.destroy();
          second?.destroy();
          GLib.unlink(output);
          GLib.unlink(file);
        }
      },
    );
  }
  await test("A rejected configuration cannot read another profile or fall back to an external collector", async (dir) => {
    const path = dir + "/cursor-sdk.json";
    GLib.file_set_contents(
      path,
      JSON.stringify({
        provider: "cursor",
        source: "sdk",
        totalTokens: 400,
        recordedAt: Date.now(),
      }),
    );
    const reader = new CursorReader(
      monitorFor("cursor", { usageMode: "sdk", stateDir: dir, collector: "../invalid" }),
      source,
    );
    try {
      assertThrows(() => collectorProfile("../foreign", "sdk", GLib.uuid_string_random()));
      for (let i = 0; i < 2; i++) {
        const result = await reader.read({ force: true });
        assertEqual(result.status, "unavailable");
        assert(result.lastError.includes("stopped"));
        assert(!JSON.stringify(result).includes("invalid"));
      }
    } finally {
      reader.destroy();
      GLib.unlink(path);
    }
  });
  await test("Reader teardown closes the pipe, including during startup", async (dir) => {
    const helper = dir + "/provider-telemetry.py";
    GLib.file_set_contents(
      helper,
      `
import os,sys
from pathlib import Path
assert 'PROVIDER_LIMITS_ADMIN_KEY' not in os.environ
assert sys.argv[1:4] == ['--managed', 'grok', 'export']
assert not os.read(0,1)
Path(__file__).with_name('done').touch()
`,
    );
    const monitor = monitorFor("grok", { usageMode: "export", collector: dir + "/usage.csv" });
    const reader = new GrokReader(monitor, dir);
    const pending = reader.read().catch(() => null);
    reader.destroy();
    try {
      await pending;
      await eventually(() => GLib.file_test(dir + "/done", GLib.FileTest.EXISTS));
    } finally {
      GLib.unlink(dir + "/done");
      GLib.unlink(helper);
    }
  });
  await test("Only fixed rejection codes become Panel diagnostics", async (dir) => {
    const helper = dir + "/provider-telemetry.py";
    for (const code of [429, 401, 403]) {
      GLib.file_set_contents(
        helper,
        "import sys\nprint('private', file=sys.stderr)\nprint(" + code + ",flush=True)\n",
      );
      const reader = new GrokReader(
        monitorFor("grok", { usageMode: "export", collector: dir + "/file.csv" }),
        dir,
      );
      try {
        const result = await reader.read();
        assertEqual(result.status, "unavailable");
        assert(result.lastError.includes(code === 429 ? "Wait" : "access denied"));
        assert(!result.lastError.includes("private"));
      } finally {
        reader.destroy();
        GLib.unlink(helper);
      }
    }
  });
  if (GLib.getenv("PROVIDER_LIMITS_TEST_SYSTEMD") === "1")
    await test("systemd user credentials and transient service with an offline SDK", checkSystemd);
  return results;
}
