import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

export async function run() {
  const { GoogleQuotaSources, GoogleReader } = await import("../../dist/readers/google.js");
  const { GOOGLE_FIELDS } = await import("../../dist/readers/fields.js");
  const { runSubprocess } = await import("../../dist/helpers/subprocess.js");
  const fixtureUri = GLib.Uri.resolve_relative(
    import.meta.url,
    "../fixtures/google-agy-usage.json",
    GLib.UriFlags.NONE,
  );
  const [fixture] = GLib.filename_from_uri(fixtureUri);
  const dir = GLib.Dir.make_tmp("provider-limits-agy-XXXXXX");
  const installDir = `${dir}/install`;
  const childDir = `${installDir}/child`;
  const executable = `${installDir}/test agy`;
  const count = `${dir}/calls`;
  const alias = `${dir}/alias`;
  const symlinkDir = `${dir}/linked`;
  const outcome = {
    name: "GoogleReader shares agy quota reads across executable aliases",
    passed: false,
  };
  const sources = new GoogleQuotaSources();
  const reader = new GoogleReader(
    monitorFor("google", { cliPath: executable, authPath: `${dir}/old-auth.json` }),
    sources,
  );
  const aliasReader = new GoogleReader(
    monitorFor("google", { id: "alias", cliPath: alias }),
    sources,
  );
  const parentReader = new GoogleReader(
    monitorFor("google", { id: "parent", cliPath: `${symlinkDir}/../test agy` }),
    sources,
  );
  try {
    Gio.File.new_for_path(childDir).make_directory_with_parents(null);
    GLib.file_set_contents(
      executable,
      `#!/bin/sh
[ "$#" -eq 4 ] && [ "$1" = --log-file ] && [ "$2" = /dev/null ] || exit 7
[ "$3" = usage ] && [ "$4" = --json ] || exit 9
[ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] || exit 8
printf x >> ${GLib.shell_quote(count)}
cat ${GLib.shell_quote(fixture)}
`,
    );
    if (GLib.spawn_command_line_sync(`chmod +x ${GLib.shell_quote(executable)}`)[3] !== 0) {
      throw new Error("Could not make test executable");
    }
    Gio.File.new_for_path(alias).make_symbolic_link(executable, null);
    Gio.File.new_for_path(symlinkDir).make_symbolic_link(childDir, null);
    const options = { force: true, refreshCycle: {} };
    const [result, directResult, aliasResult] = await Promise.all([
      parentReader.read(options),
      reader.read(options),
      aliasReader.read(options),
    ]);
    assertDeepEqual(directResult, result);
    assertDeepEqual(aliasResult, result);
    const [, calls] = GLib.file_get_contents(count);
    assertEqual(new TextDecoder().decode(calls), "x");
    const field = (name) => result.fields.find((item) => item.name === name);
    assertEqual(result.status, "partial");
    assertEqual(
      result.fields
        .map(({ name }) => name)
        .toSorted()
        .join(","),
      GOOGLE_FIELDS.map(({ name }) => name)
        .toSorted()
        .join(","),
    );
    assertEqual(field("used_percent_session").value, 100);
    assertEqual(field("remaining_percent_session").value, 0);
    assertEqual(field("reset_at_3p_session").status, "not_applicable");
    assertEqual(field("used_percent_3p_weekly").status, "unavailable");
    assertEqual(field("plan_type").status, "not_applicable");
    assertEqual(field("usage_source").value, "agy usage");
    assertEqual(field("limit_reached").value, true);
    await runSubprocess([
      "python3",
      "-c",
      `import os, sys
path = sys.argv[1]
before = os.stat(path)
with open(path, "r+b") as executable:
    contents = executable.read().replace(b"printf x", b"printf y")
    executable.seek(0)
    executable.write(contents)
os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
after = os.stat(path)
assert before.st_ino == after.st_ino
assert before.st_mtime_ns == after.st_mtime_ns
`,
      executable,
    ]);
    assertEqual((await reader.read()).status, "partial");
    const [, refreshedCalls] = GLib.file_get_contents(count);
    assertEqual(new TextDecoder().decode(refreshedCalls), "xy");
    outcome.passed = true;
  } catch (error) {
    outcome.error = String(error);
  } finally {
    parentReader.destroy();
    aliasReader.destroy();
    reader.destroy();
    sources.clear();
    GLib.unlink(symlinkDir);
    GLib.unlink(alias);
    GLib.unlink(executable);
    GLib.unlink(count);
    GLib.rmdir(childDir);
    GLib.rmdir(installDir);
    GLib.rmdir(dir);
  }
  return [outcome];
}
