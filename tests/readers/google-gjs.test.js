import GLib from "gi://GLib";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

export async function run() {
  const { GoogleReader } = await import("../../dist/readers/google.js");
  const fixtureUri = GLib.Uri.resolve_relative(
    import.meta.url,
    "../fixtures/google-agy-usage.json",
    GLib.UriFlags.NONE,
  );
  const [fixture] = GLib.filename_from_uri(fixtureUri);
  const dir = GLib.Dir.make_tmp("provider-limits-agy-XXXXXX");
  const executable = `${dir}/test agy`;
  const outcome = {
    name: "GoogleReader runs agy and reads quota without opening legacy credentials",
    passed: false,
  };
  const reader = new GoogleReader(
    monitorFor("google", { cliPath: executable, authPath: `${dir}/old-auth.json` }),
  );
  try {
    GLib.file_set_contents(
      executable,
      `#!/bin/sh
[ "$#" -eq 2 ] && [ "$1" = usage ] && [ "$2" = --json ] || exit 9
[ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] || exit 8
cat ${GLib.shell_quote(fixture)}
`,
    );
    if (GLib.spawn_command_line_sync(`chmod +x ${GLib.shell_quote(executable)}`)[3] !== 0) {
      throw new Error("Could not make test executable");
    }
    const result = await reader.read();
    const field = (name) => result.fields.find((item) => item.name === name);
    assertEqual(result.status, "partial");
    assertEqual(field("used_percent_session").value, 100);
    assertEqual(field("remaining_percent_session").value, 0);
    assertEqual(field("reset_at_3p_session").status, "not_applicable");
    assertEqual(field("used_percent_3p_weekly").status, "unavailable");
    assertEqual(field("plan_type").status, "not_applicable");
    assertEqual(field("usage_source").value, "agy usage");
    assertEqual(field("limit_reached").value, true);
    outcome.passed = true;
  } catch (error) {
    outcome.error = String(error);
  } finally {
    reader.destroy();
    GLib.unlink(executable);
    GLib.rmdir(dir);
  }
  return [outcome];
}
