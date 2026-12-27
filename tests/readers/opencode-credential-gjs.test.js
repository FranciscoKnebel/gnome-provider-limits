import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const { OpenCodeReader } = await import("../../dist/readers/opencode.js");
const { TokenError, RateLimitError } = await import("../../dist/helpers/http.js");

export async function run() {
  const name = "OpenCode Go uses one explicit API key on the documented endpoint only";
  const pause = { until: 0, status: 0 };
  const reader = new OpenCodeReader(monitorFor("opencode"), pause);
  const peer = new OpenCodeReader(monitorFor("opencode", { id: "peer" }), pause);
  const custom = new OpenCodeReader(monitorFor("opencode", { stateDir: "/different-account" }));
  const cancellable = new Gio.Cancellable();
  let requests = 0;
  const http = {
    async getJson(url, options) {
      requests++;
      assertEqual(url, "https://opencode.ai/inference/go/v1/usage");
      assertEqual(options.headers.Authorization, "Bearer synthetic-go-key");
      assertEqual(options.noRedirect, true);
      assertEqual(options.retries, 0);
      if (requests === 2) throw new RateLimitError("HTTP 429", undefined, 900);
      if (requests > 2) throw new TokenError("HTTP 403", 403);
      return {
        usage: { rolling: { status: "ok", percent: 12, resetsAt: "2026-11-24T05:49:21.000Z" } },
      };
    },
  };
  reader._getHttp = peer._getHttp = custom._getHttp = () => http;
  try {
    GLib.unsetenv("PROVIDER_LIMITS_GO_API_KEY");
    GLib.setenv("OPENCODE_API_KEY", "unrelated", true);
    assertEqual(await reader._readUsage(cancellable), null);
    GLib.setenv("PROVIDER_LIMITS_GO_API_KEY", "synthetic-go-key", true);
    assertEqual(await custom._readUsage(cancellable), null);
    assertEqual(requests, 0);
    const { runSubprocess } = await import("../../dist/helpers/subprocess.js");
    await runSubprocess([
      "python3",
      "-c",
      "import os; assert 'PROVIDER_LIMITS_GO_API_KEY' not in os.environ",
    ]);
    reader._readDiskTelemetry = async () => null;
    const usage = await reader.read();
    assertEqual(usage.fields[0].value, 12);
    await reader.read();
    assertEqual(requests, 1);
    peer._readDiskTelemetry = async () => null;
    for (const [code, expected] of [
      [429, 2],
      [403, 3],
    ]) {
      const before = GLib.get_monotonic_time();
      pause.until = 0;
      let release;
      reader._readDiskTelemetry = () =>
        new Promise((resolve) => {
          release = resolve;
        });
      const pending = reader.read({ force: true });
      await new Promise((resolve) =>
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
          resolve();
          return GLib.SOURCE_REMOVE;
        }),
      );
      try {
        assertEqual(pause.status, code);
        assertEqual(pause.until >= before + 900_000_000, true);
        if (code === 403) assertEqual(pause.until, Infinity);
        reader._readDiskTelemetry = async () => null;
        for (const current of [reader, peer]) {
          const result = await current.read({ force: true });
          assertEqual(result.lastError.includes("HTTP " + code), true);
          assertEqual(requests, expected);
        }
      } finally {
        release(null);
        await pending;
      }
    }
    return [{ name, passed: true }];
  } catch (error) {
    return [{ name, passed: false, error: String(error) }];
  } finally {
    GLib.unsetenv("PROVIDER_LIMITS_GO_API_KEY");
    GLib.unsetenv("OPENCODE_API_KEY");
    reader.destroy();
    custom.destroy();
    peer.destroy();
  }
}
