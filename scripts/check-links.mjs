import { existsSync, readFileSync } from "node:fs";

import { headingSlugs, linkPattern, parseLink, resolveLocal } from "./link-checks.mjs";
import { markdownFiles, relativeMarkdownFile, root } from "./markdown-files.mjs";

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
  const relativeFile = relativeMarkdownFile(file);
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

if (process.env.LINK_CHECK_REMOTE === "1") {
  const results = await Promise.all(
    [...remote].map(async (url) => ({ url, result: await checkRemote(url) })),
  );
  for (const { url, result } of results) {
    if (result.broken) broken.push(`remote ${result.code}: ${url}`);
    else if (result.skipped) warnings.push(`unverified (${result.code ?? result.reason}): ${url}`);
  }
} else if (remote.size > 0) {
  console.log(`Skipped ${remote.size} remote links (set LINK_CHECK_REMOTE=1 to verify).`);
}

console.log(`Checked ${linkCount} links in ${files.length} Markdown files.`);
for (const warning of warnings) console.log(`  warning: ${warning}`);
if (broken.length > 0) {
  for (const issue of broken) console.error(`ERROR: ${issue}`);
  process.exitCode = 1;
} else {
  console.log("No broken Markdown links found.");
}
