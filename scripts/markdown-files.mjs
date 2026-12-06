import { existsSync, lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

const ignoredEntries = new Set([
  ".git",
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

export function markdownFiles() {
  return [
    ...collect(root, false),
    ...collect(path.join(root, ".github"), true),
    ...collect(path.join(root, "pages"), true),
    ...collect(path.join(root, "docs"), true),
  ];
}

export function relativeMarkdownFile(file) {
  return path.relative(root, file);
}
