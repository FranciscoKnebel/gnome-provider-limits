import path from "node:path";

export const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function parseLink(raw) {
  if (/^https?:\/\//.test(raw)) return { type: "remote", url: raw };
  if (/^(mailto:|tel:|data:)/.test(raw)) return null;
  if (raw.startsWith("#")) return { type: "anchor", anchor: raw.slice(1) };
  const [pathPart, anchor] = raw.split("#");
  const [filePart] = pathPart.split("?");
  return { type: "local", path: filePart, anchor };
}

export function slug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_[\]()<>{}|]/g, "")
    .replace(/[^a-z0-9 _-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

export function headingSlugs(markdown) {
  const found = new Set();
  for (const match of markdown.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    found.add(slug(match[1].replace(/\s+#+\s*$/, "")));
  }
  return found;
}

export function resolveLocal(file, target, root) {
  return target.startsWith("/")
    ? path.join(root, target.slice(1))
    : path.resolve(path.dirname(file), target);
}
