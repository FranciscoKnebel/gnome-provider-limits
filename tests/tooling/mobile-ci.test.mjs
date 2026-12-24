import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

function sandbox(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), "mobile-ci-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const stub = (name, body) =>
    writeFileSync(path.join(cwd, name), "#!/bin/bash\n" + body + "\n", { mode: 0o700 });
  const run = (name, env) => {
    const script = readFileSync(new URL("../../scripts/" + name, import.meta.url), "utf8");
    return spawnSync(
      "bash",
      [
        "--noprofile",
        "--norc",
        "-c",
        'export PATH="$PWD:/usr/bin:/bin"\n' +
          script.replace("source /etc/os-release", "ID=ubuntu VERSION_CODENAME=resolute"),
        "test",
        "gettext",
      ],
      {
        cwd,
        encoding: "utf8",
        env: { PATH: cwd + ":" + process.env.PATH, ...env },
      },
    );
  };
  return { stub, run };
}

test("only transient Gradle dependency failures receive bounded retries", (t) => {
  const { stub, run } = sandbox(t);
  stub("sleep", "exit 0");
  stub(
    "gradlew",
    'echo "attempt: $1"\necho "Received status code $STATUS from server" >&2\nexit 1',
  );
  for (const [code, attempts] of [
    ["429", 3],
    ["503", 3],
    ["403", 1],
  ]) {
    const result = run("ci-gradle.sh", { STATUS: code });
    assert.equal(result.status, 1);
    assert.equal(result.stdout.match(/attempt: gettext/g)?.length, attempts);
  }
  stub("gradlew", "exit 0");
  assert.equal(run("ci-gradle.sh", {}).status, 0);
});

test("Ubuntu provisioning isolates missing indexes and failed runner sources", (t) => {
  const { stub, run } = sandbox(t);
  stub("apt-cache", 'if [[ $INDEX == yes ]]; then echo "Package: gettext"; fi');
  stub(
    "sudo",
    `echo "$@"
for arg in "$@"; do
  case "$arg" in Dir::Etc::sourcelist=*) cat "\${arg#*=}" || exit 1;; esac
done
if [[ $* == *install* ]]; then exit "$RESULT"; fi
if [[ $* == *sourcelist* ]]; then exit "\${ARCHIVE_STATUS:-0}"; fi
exit "\${RUNNER_STATUS:-0}"`,
  );
  const normal = run("ci-install-ubuntu.sh", { INDEX: "yes", RESULT: "0" });
  assert.equal(normal.status, 0, normal.stderr + normal.stdout);
  assert.doesNotMatch(normal.stdout, /sourcelist/);
  const missing = run("ci-install-ubuntu.sh", { INDEX: "no", RESULT: "100" });
  assert.equal(missing.status, 100);
  assert.match(missing.stdout, /signed-by=.*ubuntu-archive-keyring.gpg/);
  assert.match(missing.stdout, /resolute-security main universe/);
  assert.match(missing.stdout, /install -y gettext/);

  const blocked = { INDEX: "yes", RUNNER_STATUS: "100", RESULT: "0" };
  const recovered = run("ci-install-ubuntu.sh", blocked);
  assert.equal(recovered.status, 0, recovered.stderr);
  const commands = recovered.stdout.split("\n").filter((line) => line.startsWith("apt-get "));
  assert.equal(commands.length, 3);
  assert.match(commands[0], /update --error-on=any$/);
  assert.match(commands[1], /sourceparts=- update --error-on=any$/);
  assert.match(commands[2], /sourceparts=- install -y gettext$/);
  const list = commands[1].match(/sourcelist=(\S+)/)[1];
  assert.ok(commands[2].includes("sourcelist=" + list));
  assert.equal(existsSync(list), false);

  const failed = run("ci-install-ubuntu.sh", { ...blocked, ARCHIVE_STATUS: "100" });
  assert.equal(failed.status, 100);
  assert.doesNotMatch(failed.stdout, /install -y/);
  assert.equal(existsSync(failed.stdout.match(/sourcelist=(\S+)/)[1]), false);
});
