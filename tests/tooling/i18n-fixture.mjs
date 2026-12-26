import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function catalogFixture(t, prefix = "provider-i18n-") {
  const cwd = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = join(cwd, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  mkdirSync(join(cwd, "scripts"));
  for (const file of [
    "check-i18n.mjs",
    "android-strings.py",
    "prepare-languages.mjs",
    "compile-mo.mjs",
    "po.mjs",
  ]) {
    copyFileSync(new URL("../../scripts/" + file, import.meta.url), join(cwd, "scripts", file));
  }
  const run = (...args) => spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  write("src/po/LINGUAS", "en\n");
  write("android/app/src/main/res/values/strings.xml", "<resources/>");
  return {
    cwd,
    write,
    check: (...args) => run("scripts/check-i18n.mjs", ...args),
    prepare: () => run("scripts/prepare-languages.mjs"),
  };
}
