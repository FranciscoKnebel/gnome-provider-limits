import { readFileSync } from "node:fs";
import path from "node:path";

import { unknownCommands } from "./doc-commands.mjs";
import { markdownFiles, relativeMarkdownFile, root } from "./markdown-files.mjs";

const scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts;
const files = markdownFiles();
const failures = [];
for (const file of files) {
  const markdown = readFileSync(file, "utf8");
  for (const name of unknownCommands(markdown, scripts)) {
    failures.push(`${relativeMarkdownFile(file)}: npm run ${name} is not a package.json script`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`ERROR: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`All documented npm commands exist (${files.length} files checked).`);
}
