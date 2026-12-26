import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { projectFixture } from "./project-fixture.mjs";

export function catalogFixture(t, prefix = "provider-i18n-") {
  const { cwd, write } = projectFixture(t, prefix);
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
