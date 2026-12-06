import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { unknownCommands } from "./doc-commands.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function documentationFiles() {
  const files = [];
  const add = (dir, recursive) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(".") && entry !== ".github") continue;
      const full = path.join(dir, entry);
      if (lstatSync(full).isSymbolicLink()) continue;
      const stat = lstatSync(full);
      if (stat.isDirectory() && recursive) add(full, true);
      else if (entry.endsWith(".md")) files.push(full);
    }
  };
  add(root, false);
  add(path.join(root, ".github"), true);
  add(path.join(root, "pages"), true);
  return files;
}

const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
const failures = [];
for (const file of documentationFiles()) {
  const markdown = readFileSync(file, "utf8");
  for (const name of unknownCommands(markdown, scripts)) {
    failures.push(`${path.relative(root, file)}: npm run ${name} is not a package.json script`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`ERROR: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`All documented npm commands exist (${documentationFiles().length} files checked).`);
}
