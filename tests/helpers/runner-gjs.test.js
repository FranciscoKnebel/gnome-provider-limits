import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assert, assertEqual } from "./assert.js";

function checkRunner(runner, status, message) {
  const child = Gio.Subprocess.new(
    ["gjs", "-m", runner],
    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
  );
  const [, stdout, stderr] = child.communicate_utf8(null, null);
  const output = stdout + stderr;
  assertEqual(child.get_exit_status(), status, output);
  assert(output.includes(message), `Expected ${message} in ${output}`);
}

export function run() {
  const dir = GLib.dir_make_tmp("provider-limits-runner-XXXXXX");
  const runner = `${dir}/run-gjs-tests.mjs`;
  const valid = `${dir}/helpers/valid.test.js`;
  const invalid = `${dir}/helpers/invalid.test.js`;
  const suites = ["helpers", "ui", "readers", "server", "qr"];
  try {
    const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    const [, source] = GLib.file_get_contents(`${here}/../run-gjs-tests.mjs`);
    GLib.file_set_contents(runner, source);
    for (const suite of suites) GLib.mkdir_with_parents(`${dir}/${suite}`, 0o700);
    GLib.file_set_contents(
      valid,
      'export const run = () => [{name: "ok", passed: true}, {name: "no display", skipped: true}];',
    );
    checkRunner(runner, 0, "1 passed, 0 failed, 1 skipped");

    GLib.file_set_contents(invalid, "export const other = true;");
    checkRunner(runner, 1, "FAIL: helpers/invalid.test.js");

    GLib.unlink(invalid);
    GLib.rmdir(`${dir}/qr`);
    checkRunner(runner, 1, `${dir}/qr`);
    return [
      { name: "missing suites and missing run exports fail alongside passing tests", passed: true },
    ];
  } finally {
    for (const file of [runner, valid, invalid]) GLib.unlink(file);
    for (const suite of suites) GLib.rmdir(`${dir}/${suite}`);
    GLib.rmdir(dir);
  }
}
