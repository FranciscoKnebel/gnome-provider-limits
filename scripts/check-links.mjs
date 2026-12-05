import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { headingSlugs, linkPattern, parseLink, resolveLocal } from "./link-checks.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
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

function markdownFiles() {
  return [
    ...collect(root, false),
    ...collect(path.join(root, ".github"), true),
    ...collect(path.join(root, "pages"), true),
    ...collect(path.join(root, "docs"), true),
  ];
}

async function checkRemote(url) {
  for (const method of ["HEAD", "GET"]) {
    try {
      const response = await fetch(url, {
        method,
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 404 || response.status === 410) {
        return { broken: true, code: response.status };
      }
      if (response.ok || response.status < 400) return { broken: false };
      if (method === "HEAD" && (response.status === 405 || response.status === 501)) continue;
      return { skipped: true, code: response.status };
    } catch (error) {
      return { skipped: true, reason: error.name };
    }
  }
  return { skipped: true };
}

const files = markdownFiles();
const broken = [];
const warnings = [];
const remote = new Set();
let linkCount = 0;

for (const file of files) {
  const markdown = readFileSync(file, "utf8");
  const slugs = headingSlugs(markdown);
  const relativeFile = path.relative(root, file);
  for (const match of markdown.matchAll(linkPattern)) {
    const link = parseLink(match[1]);
    if (!link) continue;
    linkCount++;
    if (link.type === "remote") {
      remote.add(link.url);
      continue;
    }
    if (link.type === "anchor") {
      if (link.anchor && !slugs.has(link.anchor)) {
        broken.push(`${relativeFile}: missing heading for #${link.anchor}`);
      }
      continue;
    }
    if (!link.path) continue;
    const target = resolveLocal(file, link.path, root);
    if (!existsSync(target)) {
      broken.push(`${relativeFile}: missing local link ${link.path}`);
      continue;
    }
    if (link.anchor && target.endsWith(".md")) {
      const targetSlugs = headingSlugs(readFileSync(target, "utf8"));
      if (!targetSlugs.has(link.anchor)) {
        broken.push(`${relativeFile}: missing heading ${link.anchor} in ${link.path}`);
      }
    }
  }
}

if (process.env.LINK_CHECK_REMOTE !== "0") {
  const results = await Promise.all(
    [...remote].map(async (url) => ({ url, result: await checkRemote(url) })),
  );
  for (const { url, result } of results) {
    if (result.broken) broken.push(`remote ${result.code}: ${url}`);
    else if (result.skipped) warnings.push(`unverified (${result.code ?? result.reason}): ${url}`);
  }
}

console.log(`Checked ${linkCount} links in ${files.length} Markdown files.`);
for (const warning of warnings) console.log(`  warning: ${warning}`);
if (broken.length > 0) {
  for (const issue of broken) console.error(`ERROR: ${issue}`);
  process.exitCode = 1;
} else {
  console.log("No broken Markdown links found.");
}
