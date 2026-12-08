import path from "node:path";

import GithubSlugger from "github-slugger";
import MarkdownIt from "markdown-it";

const parser = new MarkdownIt();

export function inspectMarkdown(markdown) {
  const destinations = [];
  const headings = new Set();
  const slugger = new GithubSlugger();
  const tokens = parser.parse(markdown, {});
  for (const [index, token] of tokens.entries()) {
    if (token.type === "heading_open") {
      const text = tokens[index + 1].children.map((child) => child.content).join("");
      headings.add(slugger.slug(text));
    }
    if (token.type !== "inline") continue;
    for (const child of token.children) {
      if (child.type === "link_open") destinations.push(child.attrGet("href"));
      if (child.type === "image") destinations.push(child.attrGet("src"));
    }
  }
  return { destinations, headings };
}

export function parseLink(raw) {
  if (/^https?:\/\//.test(raw)) return { type: "remote", url: raw };
  if (/^[a-z][a-z\d+.-]*:/i.test(raw)) return null;
  const [target, fragment] = raw.split("#", 2);
  const anchor = fragment === undefined ? undefined : decodeURIComponent(fragment);
  if (target === "") return { type: "anchor", anchor };
  const [pathname] = target.split("?", 1);
  return { type: "local", path: decodeURIComponent(pathname), anchor };
}

export function resolveLocal(file, target, root) {
  return target.startsWith("/")
    ? path.join(root, target.slice(1))
    : path.resolve(path.dirname(file), target);
}
