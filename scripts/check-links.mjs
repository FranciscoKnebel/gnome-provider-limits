import { existsSync, readFileSync, statSync } from "node:fs";

import { inspectMarkdown, parseLink, resolveLocal } from "./link-checks.mjs";
import { markdownFiles, relativeMarkdownFile, root } from "./markdown-files.mjs";
import { checkRemote } from "./remote-link-checks.mjs";

const files = markdownFiles();
const broken = [];
const warnings = [];
const remote = new Set();
let linkCount = 0;

for (const file of files) {
  const { destinations, headings } = inspectMarkdown(readFileSync(file, "utf8"));
  const relativeFile = relativeMarkdownFile(file);
  for (const destination of destinations) {
    let link;
    try {
      link = parseLink(destination);
    } catch {
      broken.push(`${relativeFile}: invalid URL encoding in ${destination}`);
      continue;
    }
    if (!link) continue;
    linkCount++;
    if (link.type === "remote") {
      remote.add(link.url);
      continue;
    }
    if (link.type === "anchor") {
      if (link.anchor && !headings.has(link.anchor)) {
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
    if (link.anchor && target.endsWith(".md") && statSync(target).isFile()) {
      const { headings: targetHeadings } = inspectMarkdown(readFileSync(target, "utf8"));
      if (!targetHeadings.has(link.anchor)) {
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
    if (result.state === "broken") broken.push(`remote ${result.reason}: ${url}`);
    else if (result.state === "warning") warnings.push(`unverified (${result.reason}): ${url}`);
  }
} else if (remote.size > 0) {
  console.log(`Skipped ${remote.size} remote links (set LINK_CHECK_REMOTE=1 to verify).`);
}

if (!files.some((file) => relativeMarkdownFile(file).startsWith("docs/"))) {
  console.log("The private docs submodule is unavailable. Initialized checkouts also check docs/.");
}
console.log(`Checked ${linkCount} links in ${files.length} Markdown files.`);
for (const warning of warnings) console.log(`  warning: ${warning}`);
if (broken.length > 0) {
  for (const issue of broken) console.error(`ERROR: ${issue}`);
  process.exitCode = 1;
} else {
  console.log("No broken Markdown links found.");
}
