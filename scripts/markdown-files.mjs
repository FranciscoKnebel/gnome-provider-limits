import { existsSync, lstatSync, readdirSync } from "node:fs";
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
  const add = (full, entry) => {
    if (entry.endsWith(".md") && !lstatSync(full).isSymbolicLink()) files.push(full);
  };
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (ignoredEntries.has(entry)) continue;
      const full = path.join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(full);
      else add(full, entry);
    }
  };
  if (recursive) walk(base);
  else for (const entry of readdirSync(base)) add(path.join(base, entry), entry);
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
