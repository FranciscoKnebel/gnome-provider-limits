import GLib from "gi://GLib";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const { FieldStatus } = await import("../../dist/readers/base.js");
const { CodexReader } = await import("../../dist/readers/codex.js");
const { CODEX_FIELDS } = await import("../../dist/readers/fields.js");
const { deriveDisplayModel } = await import("../../dist/ui/displayModel.js");

export async function run() {
  const name = "Codex displays a weekly-only response in the configured weekly fields";
  const dir = GLib.dir_make_tmp("limits-codex-XXXXXX");
  const cli = dir + "/mock codex";
  const marker = dir + "/called";
  const monitor = monitorFor("codex", {
    cliPath: cli,
    stateDir: dir,
    authPath: dir + "/ignored.json",
    statusFields: ["used_percent_secondary", "reset_at_secondary"],
    panelFields: ["used_percent_primary", "window_minutes_primary", "window_minutes_secondary"],
  });
  const reader = new CodexReader(monitor);
  try {
    GLib.file_set_contents(
      cli,
      `#!/usr/bin/env python3
import json, os, sys
assert sys.argv[1:] == ["app-server","--listen","stdio://"]
assert os.environ["CODEX_HOME"] == os.path.dirname(sys.argv[0])
init = json.loads(input())
assert init["method"] == "initialize"
assert init["params"]["clientInfo"]["name"] == "gnome_provider_limits"
print(json.dumps({"id":init["id"],"result":{}}),flush=True)
assert json.loads(input())["method"] == "initialized"
read = json.loads(input())
assert read["method"] == "account/rateLimits/read"
print(json.dumps({"method":"notice","params":{}}),flush=True)
marker=os.path.join(os.environ["CODEX_HOME"],"called")
if os.path.exists(marker):
    print(json.dumps({"id":read["id"],"error":{"message":"private details"}}),flush=True)
else:
    open(marker,"w").close()
    window={"usedPercent":25,"resetsAt":4070908800,"windowDurationMins":10080}
    print(json.dumps({"id":read["id"],"result":{"rateLimits":{"primary":window,"secondary":None}}}),flush=True)
assert not sys.stdin.read()
`,
    );
    const { runSubprocess } = await import("../../dist/helpers/subprocess.js");
    await runSubprocess(["chmod", "700", cli]);
    const { parseCodexLimits } = await import("../../dist/readers/codexParser.js");
    const short = reader._parsePayload(
      parseCodexLimits({
        rateLimits: {
          primary: { usedPercent: 25, windowDurationMins: 15, resetsAt: 1730947200 },
          secondary: null,
        },
      }),
      ["app-server"],
    );
    assertEqual(short.status, "ok");
    assertEqual(short.fields.find((f) => f.name === "window_minutes_primary").value, 15);
    assertEqual(
      short.fields.find((f) => f.name === "used_percent_secondary").status,
      FieldStatus.NOT_APPLICABLE,
    );
    const result = await reader.read();
    const fields = new Map(result.fields.map((field) => [field.name, field]));
    assertEqual(fields.get("used_percent_secondary")?.value, 25);
    assertEqual(fields.get("remaining_percent_secondary")?.value, 75);
    assertEqual(fields.get("reset_at_secondary")?.value, 4070908800000);
    assertEqual(fields.get("window_minutes_secondary")?.value, 10080);
    for (const field of [
      "used_percent_primary",
      "remaining_percent_primary",
      "reset_at_primary",
      "window_minutes_primary",
    ]) {
      assertEqual(fields.get(field)?.status, FieldStatus.NOT_APPLICABLE, field);
    }
    const model = deriveDisplayModel(monitor.id, "codex", result, {
      ...monitor,
      fieldDefs: CODEX_FIELDS,
      locale: "en",
      t: (text) => text,
    });
    assertEqual(model?.statusViews[0]?.hasValue, true);
    assertEqual(model?.statusViews[1]?.hasValue, true);
    assertEqual(model?.facts.diagnostic.kind, null);
    assertEqual((await reader.read()).lastUpdated, result.lastUpdated);
    const failure = await reader.read({ force: true });
    assertEqual(failure.status, "error");
    assertEqual(failure.lastError.includes("private details"), false);
    assertEqual(failure.fields.length, 0);
    return [{ name, passed: true }];
  } catch (error) {
    return [{ name, passed: false, error: String(error) }];
  } finally {
    reader.destroy();
    GLib.unlink(marker);
    GLib.unlink(cli);
    GLib.rmdir(dir);
  }
}
