import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

const ignoredEntries = new Set([
  ".git",
  ".gradle",
  ".kotlin",
  "build",
  ".jekyll-cache",
  ".node-harness",
  ".worktrees",
  "coverage",
  "dist",
  "dist-test",
  "node_modules",
  "vendor",
  "_site",
]);

function collect(base, recursive) {
  if (!existsSync(base)) return [];
  const files = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (ignoredEntries.has(entry.name)) continue;
    const full = path.join(base, entry.name);
    if (recursive && entry.isDirectory()) files.push(...collect(full, true));
    if (entry.isFile() && entry.name.endsWith(".md")) files.push(full);
  }
  return files;
}

export function markdownFiles(base = root) {
  return [
    ...collect(base, false),
    ...collect(path.join(base, "api"), true),
    ...collect(path.join(base, "android"), true),
    ...collect(path.join(base, ".github"), true),
    ...collect(path.join(base, "pages"), true),
    ...collect(path.join(base, "docs"), true),
  ];
}

export function relativeMarkdownFile(file) {
  return path.relative(root, file);
}
